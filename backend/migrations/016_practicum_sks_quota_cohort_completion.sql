-- =============================================================================
-- Migration 016: SKS per Pertemuan, Kuota Min/Max Fleksibel, Rule Angkatan (NIM),
--                Auto-Lock Server WIB, SKS Aktual per Asisten, & Konfirmasi Selesai
-- =============================================================================
-- Berdasarkan wawancara sumber primer Aslab LSD (Bang Farhan & Habib, 7 Des 2026):
--   1. Kuota asisten ditentukan dosen per pertemuan: turunkan `min_asisten` ke 1–50
--      dan tambah `max_asisten` (opsional, >= min_asisten, maks. 50).
--   2. Honorarium dihitung per SKS bilangan bulat (1–6 SKS per pertemuan):
--      `honorarium_configs.tarif_per_pertemuan` -> `tarif_per_sks`.
--      Setiap asisten yang hadir mendapat SKS pertemuan penuh, namun Koordinator
--      dapat menurunkan `class_assistants.sks_aktual` (1..classes.sks) jika
--      asisten datang terlambat / hanya mengisi sebagian SKS.
--   3. Rule angkatan otomatis dari 2 digit awal NIM vs semester praktikum
--      (`Ganjil/Genap YYYY/YYYY`):
--        semesterMahasiswa = (tahunAwal - tahunMasuk) * 2 + (Ganjil ? 1 : 2)
--      Diblokir keras jika `semesterMahasiswa <= classes.semester_matkul`.
--      Akun non-10-digit (NIP/legacy) dilewati agar tetap dapat mengajar.
--   4. Hybrid + Auto-Lock + Konfirmasi Koor:
--      - Pendaftaran/pembatalan mandiri asisten (`select_teaching_schedule` &
--        `cancel_teaching_schedule`) otomatis terkunci oleh jam server WIB
--        begitu `now(Asia/Jakarta) >= tanggal + jam_mulai` atau `is_completed = true`.
--      - Koordinator tetap dapat mengelola realisasi/backup & SKS aktual sebelum
--        menandai pertemuan `is_completed = true` (dapat dibuka lagi sebelum `Disahkan`).
--      - Kepala Lab hanya dapat mengesahkan semester (`approve_semester_schedules`)
--        jika seluruh pertemuan sudah `is_completed = true` & memenuhi `min_asisten`.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Schema updates (zero data loss)
-- ---------------------------------------------------------------------------
ALTER TABLE public.classes
  DROP CONSTRAINT IF EXISTS classes_min_asisten_check;

ALTER TABLE public.classes
  ADD CONSTRAINT classes_min_asisten_check
  CHECK (min_asisten >= 1 AND min_asisten <= 50);

ALTER TABLE public.classes
  ALTER COLUMN min_asisten SET DEFAULT 1;

ALTER TABLE public.classes
  ADD COLUMN IF NOT EXISTS max_asisten smallint NULL,
  ADD COLUMN IF NOT EXISTS sks smallint NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS semester_matkul smallint NULL,
  ADD COLUMN IF NOT EXISTS is_completed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS completed_by_user_id uuid NULL REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE public.classes
  DROP CONSTRAINT IF EXISTS classes_max_asisten_check,
  DROP CONSTRAINT IF EXISTS classes_quota_range_chk,
  DROP CONSTRAINT IF EXISTS classes_sks_check,
  DROP CONSTRAINT IF EXISTS classes_semester_matkul_check;

ALTER TABLE public.classes
  ADD CONSTRAINT classes_max_asisten_check
    CHECK (max_asisten IS NULL OR (max_asisten >= 1 AND max_asisten <= 50)),
  ADD CONSTRAINT classes_quota_range_chk
    CHECK (max_asisten IS NULL OR max_asisten >= min_asisten),
  ADD CONSTRAINT classes_sks_check
    CHECK (sks >= 1 AND sks <= 6),
  ADD CONSTRAINT classes_semester_matkul_check
    CHECK (semester_matkul IS NULL OR (semester_matkul >= 1 AND semester_matkul <= 8));

CREATE INDEX IF NOT EXISTS classes_completed_by_idx
  ON public.classes (completed_by_user_id)
  WHERE completed_by_user_id IS NOT NULL;

-- Backfill arsip semester yang sudah Disahkan agar berstatus selesai (utuh 100%)
UPDATE public.classes c
SET is_completed = true,
    completed_at = COALESCE(c.completed_at, pg_catalog.now())
FROM public.semester_approvals sa
WHERE sa.semester_id = c.semester_id
  AND sa.status = 'Disahkan'
  AND c.is_completed = false;

-- SKS aktual per asisten (NULL = ikut penuh classes.sks; isi 1..classes.sks jika telat/parsial)
ALTER TABLE public.class_assistants
  ADD COLUMN IF NOT EXISTS sks_aktual smallint NULL;

ALTER TABLE public.class_assistants
  DROP CONSTRAINT IF EXISTS class_assistants_sks_aktual_check;

ALTER TABLE public.class_assistants
  ADD CONSTRAINT class_assistants_sks_aktual_check
  CHECK (sks_aktual IS NULL OR (sks_aktual >= 1 AND sks_aktual <= 6));

-- Honorarium: tarif per SKS
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'honorarium_configs' AND column_name = 'tarif_per_pertemuan'
  ) THEN
    ALTER TABLE public.honorarium_configs RENAME COLUMN tarif_per_pertemuan TO tarif_per_sks;
  END IF;
END $$;

ALTER TABLE public.honorarium_configs
  DROP CONSTRAINT IF EXISTS honorarium_configs_tarif_per_jam_check,
  DROP CONSTRAINT IF EXISTS honorarium_configs_tarif_per_pertemuan_check,
  DROP CONSTRAINT IF EXISTS honorarium_configs_tarif_per_sks_check;

ALTER TABLE public.honorarium_configs
  ADD CONSTRAINT honorarium_configs_tarif_per_sks_check
  CHECK (tarif_per_sks >= 1 AND tarif_per_sks <= 10000000);

-- ---------------------------------------------------------------------------
-- 2. Deterministic helpers (cohort semester & WIB server clock start check)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.compute_student_semester(
  p_nim text,
  p_semester_nama text
)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
DECLARE
  v_nim         text := btrim(COALESCE(p_nim, ''));
  v_sem         text := lower(btrim(COALESCE(p_semester_nama, '')));
  v_match       text[];
  v_yy          integer;
  v_tahun_masuk integer;
  v_tahun_awal  integer;
  v_offset      integer;
BEGIN
  IF v_nim !~ '^[0-9]{10}$' THEN
    RETURN NULL;
  END IF;

  v_match := regexp_match(
    v_sem,
    '^(ganjil|genap)[[:space:]]+([0-9]{4})([[:space:]]*/[[:space:]]*[0-9]{4})?$'
  );
  IF v_match IS NULL THEN
    RETURN NULL;
  END IF;

  v_yy := substring(v_nim FROM 1 FOR 2)::integer;
  v_tahun_masuk := CASE WHEN v_yy >= 90 THEN 1900 + v_yy ELSE 2000 + v_yy END;
  v_tahun_awal := v_match[2]::integer;
  v_offset := CASE WHEN v_match[1] = 'ganjil' THEN 1 ELSE 2 END;

  RETURN (v_tahun_awal - v_tahun_masuk) * 2 + v_offset;
END;
$function$;

CREATE OR REPLACE FUNCTION public.is_class_started_wib(
  p_tanggal date,
  p_jam_mulai text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path TO ''
AS $function$
DECLARE
  v_now_wib   timestamp without time zone;
  v_start_wib timestamp without time zone;
BEGIN
  IF p_tanggal IS NULL OR p_jam_mulai IS NULL OR p_jam_mulai !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RETURN false;
  END IF;
  v_now_wib := pg_catalog.now() AT TIME ZONE 'Asia/Jakarta';
  v_start_wib := p_tanggal + p_jam_mulai::time;
  RETURN v_now_wib >= v_start_wib;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3. Update save_semester_atomic (cegah rename semester yg melanggar rule angkatan)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_semester_atomic(
  p_id uuid,
  p_nama text,
  p_tanggal_mulai date,
  p_tanggal_selesai date,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_clean_nama  text := btrim(COALESCE(p_nama, ''));
  v_prev        public.semesters%ROWTYPE;
  v_unfinished  text;
  v_violation   record;
  v_id          uuid;
  v_actor_name  text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_name, '')), 80), ''), 'Koordinator Lab');
  v_actor_role  text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_role, '')), 24), ''), 'koordinator');
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(7741003);

  IF char_length(v_clean_nama) < 1 OR char_length(v_clean_nama) > 60 THEN
    RAISE EXCEPTION 'Nama semester wajib diisi (maks. 60 karakter).' USING ERRCODE = 'P0001';
  END IF;

  IF p_tanggal_mulai IS NOT NULL AND p_tanggal_selesai IS NOT NULL AND p_tanggal_mulai > p_tanggal_selesai THEN
    RAISE EXCEPTION 'Tanggal selesai harus sama atau setelah tanggal mulai.' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.semesters
    WHERE lower(btrim(nama)) = lower(v_clean_nama) AND (p_id IS NULL OR id <> p_id)
  ) THEN
    RAISE EXCEPTION 'Nama semester sudah ada.' USING ERRCODE = '23505';
  END IF;

  IF p_id IS NOT NULL THEN
    SELECT * INTO v_prev FROM public.semesters WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Semester tidak ditemukan.' USING ERRCODE = 'P0002';
    END IF;

    PERFORM 1 FROM public.semester_approvals WHERE semester_id = p_id FOR SHARE;
    IF EXISTS (
      SELECT 1 FROM public.semester_approvals
      WHERE semester_id = p_id AND status = 'Disahkan'
    ) THEN
      RAISE EXCEPTION 'Semester yang sudah disahkan Kepala Lab terkunci dan tidak dapat diubah.'
        USING ERRCODE = 'P0001';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('semester_sched:' || p_id::text, 0)
    );

    SELECT
      u.nama AS as_nama,
      c.mata_kuliah,
      c.kelas,
      c.semester_matkul,
      public.compute_student_semester(u.nim_nip, v_clean_nama) AS stu_sem
    INTO v_violation
    FROM public.classes c
    JOIN public.class_assistants ca ON ca.class_id = c.id
    JOIN public.users u ON u.id = ca.user_id
    WHERE c.semester_id = p_id
      AND c.semester_matkul IS NOT NULL
      AND public.compute_student_semester(u.nim_nip, v_clean_nama) IS NOT NULL
      AND public.compute_student_semester(u.nim_nip, v_clean_nama) <= c.semester_matkul
    LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION '%',
        'Perubahan nama semester bentrok aturan angkatan: ' || v_violation.as_nama
        || ' menjadi semester ' || v_violation.stu_sem::text
        || ' di ' || v_violation.mata_kuliah || ' Kelas ' || v_violation.kelas
        || ' (matkul semester ' || v_violation.semester_matkul::text || ').'
        USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.semesters
    SET nama = v_clean_nama,
        tanggal_mulai = p_tanggal_mulai,
        tanggal_selesai = p_tanggal_selesai
    WHERE id = p_id;

    INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
    VALUES (
      p_actor_id, v_actor_name, v_actor_role, 'Edit Semester',
      left(v_prev.nama, 200),
      left(v_clean_nama, 200)
    );

    RETURN p_id;
  END IF;

  SELECT s.nama INTO v_unfinished
  FROM public.semesters s
  LEFT JOIN public.semester_approvals sa ON sa.semester_id = s.id
  WHERE COALESCE(sa.status, 'Menunggu Pengesahan') <> 'Disahkan'
  ORDER BY s.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'Semester % masih berjalan dan belum disahkan Kepala Lab. Sahkan atau hapus semester tersebut sebelum membuat semester baru.',
      v_unfinished
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.semesters (nama, tanggal_mulai, tanggal_selesai)
  VALUES (v_clean_nama, p_tanggal_mulai, p_tanggal_selesai)
  RETURNING id INTO v_id;

  INSERT INTO public.semester_approvals (semester_id) VALUES (v_id) ON CONFLICT DO NOTHING;
  INSERT INTO public.honorarium_configs (semester_id) VALUES (v_id) ON CONFLICT DO NOTHING;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id, v_actor_name, v_actor_role, 'Tambah Semester',
    '—',
    left(v_clean_nama, 200)
  );

  RETURN v_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 4. Update save_class_atomic (17 argumen: +p_max_asisten, +p_sks, +p_semester_matkul)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.save_class_atomic(uuid, uuid, text, text, text, date, text, text, text, text, smallint, uuid, text, text);
DROP FUNCTION IF EXISTS public.save_class_atomic(uuid, uuid, text, text, text, date, text, text, text, text, smallint, smallint, smallint, smallint, uuid, text, text);

CREATE FUNCTION public.save_class_atomic(
  p_id uuid,
  p_semester_id uuid,
  p_kode_mk text,
  p_mata_kuliah text,
  p_kelas text,
  p_tanggal date,
  p_hari text,
  p_jam_mulai text,
  p_jam_selesai text,
  p_lokasi text,
  p_min_asisten smallint,
  p_max_asisten smallint,
  p_sks smallint,
  p_semester_matkul smallint,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_existing       public.classes%ROWTYPE;
  v_semester       public.semesters%ROWTYPE;
  v_semester_id    uuid;
  v_id             uuid;
  v_conflict       record;
  v_assigned_cnt   integer := 0;
  v_clean_mk       text := btrim(COALESCE(p_mata_kuliah, ''));
  v_clean_kelas    text := btrim(COALESCE(p_kelas, ''));
  v_effective_hari text;
  v_slot_label     text;
BEGIN
  IF p_min_asisten IS NULL OR p_min_asisten < 1 OR p_min_asisten > 50 THEN
    RAISE EXCEPTION 'Minimal asisten harus bilangan bulat antara 1 hingga 50 orang.'
      USING ERRCODE = 'P0001';
  END IF;
  IF p_max_asisten IS NOT NULL AND (p_max_asisten < p_min_asisten OR p_max_asisten > 50) THEN
    RAISE EXCEPTION 'Maksimal asisten harus sama atau lebih besar dari minimal asisten (maks. 50 orang).'
      USING ERRCODE = 'P0001';
  END IF;
  IF p_sks IS NULL OR p_sks < 1 OR p_sks > 6 THEN
    RAISE EXCEPTION 'Bobot SKS pertemuan harus bilangan bulat antara 1 hingga 6.'
      USING ERRCODE = 'P0001';
  END IF;
  IF p_semester_matkul IS NOT NULL AND (p_semester_matkul < 1 OR p_semester_matkul > 8) THEN
    RAISE EXCEPTION 'Semester mata kuliah harus antara 1 hingga 8.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_tanggal IS NOT NULL THEN
    v_effective_hari := (
      ARRAY['Minggu','Senin','Selasa','Rabu','Kamis','Jumat','Sabtu']
    )[EXTRACT(DOW FROM p_tanggal)::integer + 1];
  ELSE
    v_effective_hari := p_hari;
  END IF;

  IF p_id IS NOT NULL THEN
    SELECT semester_id INTO v_semester_id FROM public.classes WHERE id = p_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
    END IF;
  ELSE
    v_semester_id := p_semester_id;
    IF v_semester_id IS NULL THEN
      RAISE EXCEPTION 'Buat semester praktikum terlebih dahulu sebelum menambah jadwal.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  SELECT * INTO v_semester FROM public.semesters WHERE id = v_semester_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Buat semester praktikum terlebih dahulu sebelum menambah jadwal.'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.semester_approvals (semester_id) VALUES (v_semester_id) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM public.semester_approvals WHERE semester_id = v_semester_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.semester_approvals
    WHERE semester_id = v_semester_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Jadwal semester ini sudah disahkan Kepala Lab dan terkunci.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_id IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('semester_sched:' || v_semester_id::text, 0)
    );

    SELECT * INTO v_existing FROM public.classes WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
    END IF;

    IF v_existing.is_completed THEN
      RAISE EXCEPTION 'Buka status Selesai terlebih dahulu untuk mengubah jadwal praktikum ini.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF p_tanggal IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.classes
      WHERE semester_id = v_semester_id
        AND lower(btrim(mata_kuliah)) = lower(v_clean_mk)
        AND lower(btrim(kelas)) = lower(v_clean_kelas)
        AND tanggal = p_tanggal
        AND jam_mulai = p_jam_mulai
        AND jam_selesai = p_jam_selesai
        AND (p_id IS NULL OR id <> p_id)
    ) THEN
      RAISE EXCEPTION 'Jadwal % Kelas % pada % (%–%) sudah terdaftar.',
        v_clean_mk, v_clean_kelas, to_char(p_tanggal, 'YYYY-MM-DD'), p_jam_mulai, p_jam_selesai
        USING ERRCODE = '23505';
    END IF;
  ELSE
    IF EXISTS (
      SELECT 1 FROM public.classes
      WHERE semester_id = v_semester_id
        AND tanggal IS NULL
        AND lower(btrim(mata_kuliah)) = lower(v_clean_mk)
        AND lower(btrim(kelas)) = lower(v_clean_kelas)
        AND hari = v_effective_hari
        AND jam_mulai = p_jam_mulai
        AND jam_selesai = p_jam_selesai
        AND (p_id IS NULL OR id <> p_id)
    ) THEN
      RAISE EXCEPTION 'Jadwal praktikum tersebut sudah terdaftar pada semester ini.'
        USING ERRCODE = '23505';
    END IF;
  END IF;

  v_slot_label := v_clean_mk || ' ' || v_clean_kelas || ' · ' || p_sks::text || ' SKS'
    || CASE WHEN p_semester_matkul IS NOT NULL THEN ' · Smt ' || p_semester_matkul::text ELSE '' END
    || CASE WHEN p_tanggal IS NOT NULL THEN ' (' || to_char(p_tanggal, 'YYYY-MM-DD') || ')' ELSE '' END;

  IF p_id IS NOT NULL THEN
    SELECT COUNT(*)::integer INTO v_assigned_cnt
    FROM public.class_assistants
    WHERE class_id = p_id;

    IF p_max_asisten IS NOT NULL AND v_assigned_cnt > p_max_asisten THEN
      RAISE EXCEPTION '%',
        'Kuota maksimal (' || p_max_asisten::text || ' orang) lebih kecil dari asisten yang sudah terdaftar ('
        || v_assigned_cnt::text || ' orang).'
        USING ERRCODE = 'P0001';
    END IF;

    IF p_semester_matkul IS NOT NULL THEN
      SELECT
        u.nama AS as_nama,
        public.compute_student_semester(u.nim_nip, v_semester.nama) AS stu_sem
      INTO v_conflict
      FROM public.class_assistants ca
      JOIN public.users u ON u.id = ca.user_id
      WHERE ca.class_id = p_id
        AND public.compute_student_semester(u.nim_nip, v_semester.nama) IS NOT NULL
        AND public.compute_student_semester(u.nim_nip, v_semester.nama) <= p_semester_matkul
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION '%',
          'Asisten ' || v_conflict.as_nama || ' (semester ' || v_conflict.stu_sem::text
          || ') tidak boleh mengajar matkul semester ' || p_semester_matkul::text
          || '. Keluarkan asisten tersebut terlebih dahulu.'
          USING ERRCODE = 'P0001';
      END IF;
    END IF;

    IF v_existing.tanggal IS DISTINCT FROM p_tanggal
      OR v_existing.hari <> v_effective_hari
      OR v_existing.jam_mulai <> p_jam_mulai
      OR v_existing.jam_selesai <> p_jam_selesai
    THEN
      SELECT u.nama AS as_nama, c2.mata_kuliah AS mk_nama, c2.kelas AS mk_kelas
      INTO v_conflict
      FROM public.class_assistants ca1
      JOIN public.users u ON u.id = ca1.user_id
      JOIN public.class_assistants ca2 ON ca2.user_id = ca1.user_id AND ca2.class_id <> p_id
      JOIN public.classes c2 ON c2.id = ca2.class_id AND c2.semester_id = v_semester_id
      WHERE ca1.class_id = p_id
        AND (
          (p_tanggal IS NOT NULL AND c2.tanggal IS NOT NULL AND c2.tanggal = p_tanggal)
          OR ((p_tanggal IS NULL OR c2.tanggal IS NULL) AND c2.hari = v_effective_hari)
        )
        AND c2.jam_mulai < p_jam_selesai
        AND p_jam_mulai < c2.jam_selesai
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION 'Perubahan jadwal bentrok dengan sesi mengajar % (% %).',
          v_conflict.as_nama, v_conflict.mk_nama, v_conflict.mk_kelas USING ERRCODE = 'P0001';
      END IF;

      SELECT u.nama AS as_nama, sched.mata_kuliah AS mk_nama
      INTO v_conflict
      FROM public.class_assistants ca
      JOIN public.users u ON u.id = ca.user_id
      JOIN LATERAL (
        SELECT us.mata_kuliah, us.hari, us.jam_mulai, us.jam_selesai
        FROM public.user_schedules us
        WHERE us.user_id = ca.user_id
        UNION ALL
        SELECT ss.mata_kuliah, ss.hari, ss.jam_mulai, ss.jam_selesai
        FROM public.student_schedules ss
        WHERE ss.application_id = (
          SELECT a2.id FROM public.applications a2
          WHERE a2.user_id = ca.user_id
          ORDER BY a2.created_at DESC
          LIMIT 1
        )
        AND NOT EXISTS (SELECT 1 FROM public.user_schedules us2 WHERE us2.user_id = ca.user_id)
      ) sched ON true
      WHERE ca.class_id = p_id
        AND sched.hari = v_effective_hari
        AND sched.jam_mulai < p_jam_selesai
        AND p_jam_mulai < sched.jam_selesai
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION 'Perubahan jadwal bentrok dengan jadwal kuliah % (%).',
          v_conflict.as_nama, v_conflict.mk_nama USING ERRCODE = 'P0001';
      END IF;
    END IF;

    UPDATE public.classes
    SET kode_mk = p_kode_mk,
        mata_kuliah = v_clean_mk,
        kelas = v_clean_kelas,
        tanggal = p_tanggal,
        hari = v_effective_hari,
        jam_mulai = p_jam_mulai,
        jam_selesai = p_jam_selesai,
        lokasi = p_lokasi,
        min_asisten = p_min_asisten,
        max_asisten = p_max_asisten,
        sks = p_sks,
        semester_matkul = p_semester_matkul
    WHERE id = p_id;

    -- Pastikan tidak ada sks_aktual asisten yang melebihi SKS pertemuan baru
    IF p_sks < v_existing.sks THEN
      UPDATE public.class_assistants
      SET sks_aktual = NULL
      WHERE class_id = p_id AND sks_aktual IS NOT NULL AND sks_aktual >= p_sks;
    ELSIF p_sks > v_existing.sks THEN
      -- Pertahankan override parsial jika memang berbeda dari SKS baru
      UPDATE public.class_assistants
      SET sks_aktual = NULL
      WHERE class_id = p_id AND sks_aktual = p_sks;
    END IF;

    INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
    VALUES (
      p_actor_id, p_actor_name, p_actor_role, 'Edit Jadwal Praktikum',
      left(
        v_existing.mata_kuliah || ' ' || v_existing.kelas || ' · ' || v_existing.sks::text || ' SKS'
        || CASE WHEN v_existing.tanggal IS NOT NULL THEN ' (' || to_char(v_existing.tanggal, 'YYYY-MM-DD') || ')' ELSE '' END,
        200
      ),
      left(v_slot_label, 200)
    );

    RETURN p_id;
  END IF;

  INSERT INTO public.classes (
    semester_id, kode_mk, mata_kuliah, kelas, tanggal, hari,
    jam_mulai, jam_selesai, lokasi, min_asisten, max_asisten, sks, semester_matkul
  )
  VALUES (
    v_semester_id, p_kode_mk, v_clean_mk, v_clean_kelas, p_tanggal, v_effective_hari,
    p_jam_mulai, p_jam_selesai, p_lokasi, p_min_asisten, p_max_asisten, p_sks, p_semester_matkul
  )
  RETURNING id INTO v_id;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id, p_actor_name, p_actor_role, 'Tambah Jadwal Praktikum',
    '—',
    left(v_slot_label, 200)
  );

  RETURN v_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 5. Update select_teaching_schedule (auto-lock WIB, is_completed, max_asisten, angkatan)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.select_teaching_schedule(
  p_class_id uuid,
  p_user_id uuid,
  p_override_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_semester_id    uuid;
  v_semester       public.semesters%ROWTYPE;
  v_cls            public.classes%ROWTYPE;
  v_user           public.users%ROWTYPE;
  v_eligible       boolean := false;
  v_stu_sem        integer;
  v_assigned_cnt   integer := 0;
  v_conflict       record;
  v_has_live_sched boolean := false;
  v_conflict_list  text;
  v_confirm_flag   text := left(btrim(COALESCE(p_override_reason, '')), 200);
  v_cls_label      text;
BEGIN
  SELECT semester_id INTO v_semester_id FROM public.classes WHERE id = p_class_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_semester FROM public.semesters WHERE id = v_semester_id FOR SHARE;
  PERFORM 1 FROM public.semester_approvals WHERE semester_id = v_semester_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.semester_approvals
    WHERE semester_id = v_semester_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Jadwal semester ini sudah disahkan Kepala Lab dan terkunci.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Lock order konsisten: semester_sched (shared) -> class:<id> -> user:semester
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('semester_sched:' || v_semester_id::text, 0)
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('class:' || p_class_id::text, 0)
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text || ':' || v_semester_id::text, 0)
  );

  SELECT * INTO v_cls FROM public.classes WHERE id = p_class_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  IF v_cls.is_completed THEN
    RAISE EXCEPTION 'Pertemuan ini sudah dikonfirmasi selesai dan terkunci.'
      USING ERRCODE = 'P0001';
  END IF;

  IF public.is_class_started_wib(v_cls.tanggal, v_cls.jam_mulai) THEN
    RAISE EXCEPTION 'Waktu praktikum sudah dimulai. Pendaftaran mandiri ditutup; hubungi Koordinator Lab untuk penyesuaian.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = p_user_id AND status = 'Aktif' FOR SHARE;
  IF NOT FOUND OR v_user.role NOT IN ('mahasiswa', 'koordinator') THEN
    RAISE EXCEPTION 'Akses ditolak untuk peran Anda.' USING ERRCODE = '42501';
  END IF;

  IF v_user.role = 'koordinator' OR v_user.is_direct_aslab = true THEN
    v_eligible := true;
  ELSE
    PERFORM 1
    FROM public.applications a
    WHERE a.user_id = p_user_id
      AND a.status_berkas = 'Terverifikasi'
      AND a.diumumkan = true
      AND a.status_kelulusan = 'Lulus'
    LIMIT 1
    FOR SHARE;
    v_eligible := FOUND;
  END IF;

  IF NOT v_eligible THEN
    RAISE EXCEPTION 'Hanya asisten lab aktif yang dinyatakan Lulus yang berhak memilih jadwal.'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.class_assistants
    WHERE class_id = p_class_id AND user_id = p_user_id
  ) THEN
    RAISE EXCEPTION '% Kelas % sudah dipilih.', v_cls.mata_kuliah, v_cls.kelas
      USING ERRCODE = '23505';
  END IF;

  -- Rule angkatan otomatis dari 2 digit awal NIM vs semester praktikum
  IF v_cls.semester_matkul IS NOT NULL THEN
    v_stu_sem := public.compute_student_semester(v_user.nim_nip, v_semester.nama);
    IF v_stu_sem IS NOT NULL AND v_stu_sem <= v_cls.semester_matkul THEN
      RAISE EXCEPTION '%',
        'Matkul semester ' || v_cls.semester_matkul::text
        || ' tidak dapat diambil oleh asisten semester ' || v_stu_sem::text
        || ' (wajib lebih senior).'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Kuota maksimal asisten (anti race-condition karena lock class:<id>)
  IF v_cls.max_asisten IS NOT NULL THEN
    SELECT COUNT(*)::integer INTO v_assigned_cnt
    FROM public.class_assistants
    WHERE class_id = p_class_id;
    IF v_assigned_cnt >= v_cls.max_asisten THEN
      RAISE EXCEPTION '%',
        'Kuota maksimal asisten (' || v_cls.max_asisten::text || ' orang) untuk pertemuan ini sudah penuh.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  SELECT c2.mata_kuliah, c2.kelas, c2.tanggal
  INTO v_conflict
  FROM public.class_assistants ca
  JOIN public.classes c2 ON c2.id = ca.class_id
  WHERE ca.user_id = p_user_id
    AND c2.semester_id = v_cls.semester_id
    AND c2.id <> p_class_id
    AND (
      (v_cls.tanggal IS NOT NULL AND c2.tanggal IS NOT NULL AND c2.tanggal = v_cls.tanggal)
      OR ((v_cls.tanggal IS NULL OR c2.tanggal IS NULL) AND c2.hari = v_cls.hari)
    )
    AND c2.jam_mulai < v_cls.jam_selesai
    AND v_cls.jam_mulai < c2.jam_selesai
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION '%',
      'Bentrok jadwal mengajar ' || v_conflict.mata_kuliah || ' Kelas ' || v_conflict.kelas
      || CASE WHEN v_conflict.tanggal IS NOT NULL THEN ' (' || to_char(v_conflict.tanggal, 'YYYY-MM-DD') || ').' ELSE '.' END
      USING ERRCODE = 'P0001';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.user_schedules us WHERE us.user_id = p_user_id
  ) INTO v_has_live_sched;

  IF v_has_live_sched THEN
    SELECT string_agg(
      '"' || us.mata_kuliah || '" (' || v_cls.hari || ' ' || us.jam_mulai || '–' || us.jam_selesai || ')',
      ', '
      ORDER BY us.jam_mulai
    )
    INTO v_conflict_list
    FROM public.user_schedules us
    WHERE us.user_id = p_user_id
      AND us.hari = v_cls.hari
      AND us.jam_mulai < v_cls.jam_selesai
      AND v_cls.jam_mulai < us.jam_selesai;
  ELSE
    SELECT string_agg(
      '"' || ss.mata_kuliah || '" (' || v_cls.hari || ' ' || ss.jam_mulai || '–' || ss.jam_selesai || ')',
      ', '
      ORDER BY ss.jam_mulai
    )
    INTO v_conflict_list
    FROM public.student_schedules ss
    WHERE ss.application_id = (
      SELECT a2.id FROM public.applications a2
      WHERE a2.user_id = p_user_id
      ORDER BY a2.created_at DESC
      LIMIT 1
    )
      AND ss.hari = v_cls.hari
      AND ss.jam_mulai < v_cls.jam_selesai
      AND v_cls.jam_mulai < ss.jam_selesai;
  END IF;

  v_cls_label := v_cls.mata_kuliah || ' Kelas ' || v_cls.kelas
    || CASE WHEN v_cls.tanggal IS NOT NULL THEN ' · ' || to_char(v_cls.tanggal, 'YYYY-MM-DD') ELSE '' END;

  IF v_conflict_list IS NOT NULL THEN
    IF v_confirm_flag = '' THEN
      RAISE EXCEPTION '[OVERRIDE_REQUIRED]Bentrok kuliah: %. Konfirmasi jika tetap ingin mengambil jadwal ini.',
        v_conflict_list
        USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.class_assistants (class_id, user_id, conflict_reason)
    VALUES (p_class_id, p_user_id, '');

    INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
    VALUES (
      p_user_id, v_user.nama, v_user.role, 'Pilih Jadwal',
      left('Bentrok kuliah: ' || v_conflict_list, 200),
      left(v_cls_label || ' (dikonfirmasi)', 200)
    );

    RETURN p_class_id;
  END IF;

  INSERT INTO public.class_assistants (class_id, user_id, conflict_reason)
  VALUES (p_class_id, p_user_id, '');

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_user_id, v_user.nama, v_user.role, 'Pilih Jadwal',
    '—',
    left(v_cls_label, 200)
  );

  RETURN p_class_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 6. NEW RPC: cancel_teaching_schedule (auto-lock WIB + is_completed + Disahkan)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_teaching_schedule(
  p_class_id uuid,
  p_user_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_semester_id uuid;
  v_cls         public.classes%ROWTYPE;
  v_user        public.users%ROWTYPE;
BEGIN
  SELECT semester_id INTO v_semester_id FROM public.classes WHERE id = p_class_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1 FROM public.semesters WHERE id = v_semester_id FOR SHARE;
  PERFORM 1 FROM public.semester_approvals WHERE semester_id = v_semester_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.semester_approvals
    WHERE semester_id = v_semester_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Jadwal semester ini sudah disahkan dan tidak dapat diubah.'
      USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('semester_sched:' || v_semester_id::text, 0)
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('class:' || p_class_id::text, 0)
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text || ':' || v_semester_id::text, 0)
  );

  SELECT * INTO v_cls FROM public.classes WHERE id = p_class_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  IF v_cls.is_completed THEN
    RAISE EXCEPTION 'Pertemuan ini sudah dikonfirmasi selesai dan tidak dapat dibatalkan sendiri.'
      USING ERRCODE = 'P0001';
  END IF;

  IF public.is_class_started_wib(v_cls.tanggal, v_cls.jam_mulai) THEN
    RAISE EXCEPTION 'Waktu praktikum sudah dimulai. Pembatalan mandiri ditutup; hubungi Koordinator Lab jika butuh backup.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = p_user_id FOR SHARE;

  DELETE FROM public.class_assistants
  WHERE class_id = p_class_id AND user_id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Anda tidak terdaftar di jadwal tersebut.' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_user_id,
    COALESCE(v_user.nama, 'Asisten'),
    COALESCE(v_user.role, 'mahasiswa'),
    'Batal Jadwal',
    left(
      v_cls.mata_kuliah || ' Kelas ' || v_cls.kelas
      || CASE WHEN v_cls.tanggal IS NOT NULL THEN ' (' || to_char(v_cls.tanggal, 'YYYY-MM-DD') || ')' ELSE '' END,
      200
    ),
    'Dibatalkan'
  );

  RETURN p_class_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 7. Update assign_class_assistant & remove_class_assistant (Koordinator)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_class_assistant(
  p_class_id uuid,
  p_user_id uuid,
  p_confirm_conflict boolean,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_semester_id    uuid;
  v_semester       public.semesters%ROWTYPE;
  v_cls            public.classes%ROWTYPE;
  v_user           public.users%ROWTYPE;
  v_eligible       boolean := false;
  v_stu_sem        integer;
  v_assigned_cnt   integer := 0;
  v_conflict       record;
  v_has_live_sched boolean := false;
  v_conflict_list  text;
  v_is_self        boolean := (p_actor_id IS NOT DISTINCT FROM p_user_id);
  v_actor_name     text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_name, '')), 80), ''), 'Koordinator Lab');
  v_actor_role     text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_role, '')), 24), ''), 'koordinator');
  v_when_label     text;
BEGIN
  SELECT semester_id INTO v_semester_id FROM public.classes WHERE id = p_class_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_semester FROM public.semesters WHERE id = v_semester_id FOR SHARE;
  PERFORM 1 FROM public.semester_approvals WHERE semester_id = v_semester_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.semester_approvals
    WHERE semester_id = v_semester_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Jadwal semester ini sudah disahkan Kepala Lab dan terkunci.'
      USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('semester_sched:' || v_semester_id::text, 0)
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('class:' || p_class_id::text, 0)
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text || ':' || v_semester_id::text, 0)
  );

  SELECT * INTO v_cls FROM public.classes WHERE id = p_class_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  IF v_cls.is_completed THEN
    RAISE EXCEPTION 'Buka status Selesai terlebih dahulu untuk mengubah daftar asisten.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = p_user_id AND status = 'Aktif' FOR SHARE;
  IF NOT FOUND OR v_user.role NOT IN ('mahasiswa', 'koordinator') THEN
    RAISE EXCEPTION 'Akun yang dipilih bukan asisten lab aktif.' USING ERRCODE = 'P0001';
  END IF;

  IF v_user.role = 'koordinator' OR v_user.is_direct_aslab = true THEN
    v_eligible := true;
  ELSE
    PERFORM 1
    FROM public.applications a
    WHERE a.user_id = p_user_id
      AND a.status_berkas = 'Terverifikasi'
      AND a.diumumkan = true
      AND a.status_kelulusan = 'Lulus'
    LIMIT 1
    FOR SHARE;
    v_eligible := FOUND;
  END IF;

  IF NOT v_eligible THEN
    RAISE EXCEPTION '% belum berstatus asisten lab aktif (Lulus).', v_user.nama
      USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.class_assistants
    WHERE class_id = p_class_id AND user_id = p_user_id
  ) THEN
    RAISE EXCEPTION '% sudah terdaftar di % Kelas %.', v_user.nama, v_cls.mata_kuliah, v_cls.kelas
      USING ERRCODE = '23505';
  END IF;

  IF v_cls.semester_matkul IS NOT NULL THEN
    v_stu_sem := public.compute_student_semester(v_user.nim_nip, v_semester.nama);
    IF v_stu_sem IS NOT NULL AND v_stu_sem <= v_cls.semester_matkul THEN
      RAISE EXCEPTION '%',
        v_user.nama || ' (semester ' || v_stu_sem::text
        || ') tidak boleh mengajar matkul semester ' || v_cls.semester_matkul::text
        || ' (wajib lebih senior).'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF v_cls.max_asisten IS NOT NULL THEN
    SELECT COUNT(*)::integer INTO v_assigned_cnt
    FROM public.class_assistants
    WHERE class_id = p_class_id;
    IF v_assigned_cnt >= v_cls.max_asisten THEN
      RAISE EXCEPTION '%',
        'Kuota maksimal asisten (' || v_cls.max_asisten::text
        || ' orang) sudah penuh. Naikkan batas maksimal di Edit Jadwal jika perlu menambah backup parsial.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  SELECT c2.mata_kuliah, c2.kelas, c2.tanggal
  INTO v_conflict
  FROM public.class_assistants ca
  JOIN public.classes c2 ON c2.id = ca.class_id
  WHERE ca.user_id = p_user_id
    AND c2.semester_id = v_cls.semester_id
    AND c2.id <> p_class_id
    AND (
      (v_cls.tanggal IS NOT NULL AND c2.tanggal IS NOT NULL AND c2.tanggal = v_cls.tanggal)
      OR ((v_cls.tanggal IS NULL OR c2.tanggal IS NULL) AND c2.hari = v_cls.hari)
    )
    AND c2.jam_mulai < v_cls.jam_selesai
    AND v_cls.jam_mulai < c2.jam_selesai
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION '% bentrok jadwal mengajar % Kelas %.',
      v_user.nama, v_conflict.mata_kuliah, v_conflict.kelas
      USING ERRCODE = 'P0001';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.user_schedules us WHERE us.user_id = p_user_id
  ) INTO v_has_live_sched;

  IF v_has_live_sched THEN
    SELECT string_agg(
      '"' || us.mata_kuliah || '" (' || v_cls.hari || ' ' || us.jam_mulai || '–' || us.jam_selesai || ')',
      ', '
      ORDER BY us.jam_mulai
    )
    INTO v_conflict_list
    FROM public.user_schedules us
    WHERE us.user_id = p_user_id
      AND us.hari = v_cls.hari
      AND us.jam_mulai < v_cls.jam_selesai
      AND v_cls.jam_mulai < us.jam_selesai;
  ELSE
    SELECT string_agg(
      '"' || ss.mata_kuliah || '" (' || v_cls.hari || ' ' || ss.jam_mulai || '–' || ss.jam_selesai || ')',
      ', '
      ORDER BY ss.jam_mulai
    )
    INTO v_conflict_list
    FROM public.student_schedules ss
    WHERE ss.application_id = (
      SELECT a2.id FROM public.applications a2
      WHERE a2.user_id = p_user_id
      ORDER BY a2.created_at DESC
      LIMIT 1
    )
      AND ss.hari = v_cls.hari
      AND ss.jam_mulai < v_cls.jam_selesai
      AND v_cls.jam_mulai < ss.jam_selesai;
  END IF;

  IF v_conflict_list IS NOT NULL AND NOT COALESCE(p_confirm_conflict, false) THEN
    RAISE EXCEPTION '[OVERRIDE_REQUIRED]Bentrok kuliah %: %. Konfirmasi jika tetap ingin menugaskan.',
      v_user.nama, v_conflict_list
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.class_assistants (class_id, user_id, conflict_reason)
  VALUES (p_class_id, p_user_id, '');

  v_when_label := v_cls.hari
    || CASE WHEN v_cls.tanggal IS NOT NULL THEN ' ' || to_char(v_cls.tanggal, 'YYYY-MM-DD') ELSE '' END
    || ', ' || replace(v_cls.jam_mulai, ':', '.') || '–' || replace(v_cls.jam_selesai, ':', '.') || ' WIB';

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id,
    v_actor_name,
    v_actor_role,
    CASE WHEN v_is_self THEN 'Pilih Jadwal' ELSE 'Tugaskan Asisten' END,
    CASE WHEN v_conflict_list IS NOT NULL THEN left('Bentrok kuliah: ' || v_conflict_list, 200) ELSE '—' END,
    left(
      CASE WHEN v_is_self THEN '' ELSE v_user.nama || ' → ' END
      || v_cls.mata_kuliah || ' Kelas ' || v_cls.kelas
      || CASE WHEN v_cls.tanggal IS NOT NULL THEN ' (' || to_char(v_cls.tanggal, 'YYYY-MM-DD') || ')' ELSE '' END
      || CASE WHEN v_conflict_list IS NOT NULL THEN ' (dikonfirmasi)' ELSE '' END,
      200
    )
  );

  IF NOT v_is_self THEN
    INSERT INTO public.notifications (target_user_id, target_role, title, message)
    VALUES (
      p_user_id,
      NULL,
      'Penugasan Praktikum',
      left(
        'Anda ditambahkan ke ' || v_cls.mata_kuliah || ' Kelas ' || v_cls.kelas
        || ' (' || v_when_label || ').',
        200
      )
    );
  END IF;

  RETURN p_class_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.remove_class_assistant(
  p_class_id uuid,
  p_user_id uuid,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_semester_id uuid;
  v_cls         public.classes%ROWTYPE;
  v_target_name text;
  v_is_self     boolean := (p_actor_id IS NOT DISTINCT FROM p_user_id);
  v_actor_name  text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_name, '')), 80), ''), 'Koordinator Lab');
  v_actor_role  text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_role, '')), 24), ''), 'koordinator');
  v_when_label  text;
BEGIN
  SELECT semester_id INTO v_semester_id FROM public.classes WHERE id = p_class_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1 FROM public.semesters WHERE id = v_semester_id FOR SHARE;
  PERFORM 1 FROM public.semester_approvals WHERE semester_id = v_semester_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.semester_approvals
    WHERE semester_id = v_semester_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Jadwal semester ini sudah disahkan Kepala Lab dan terkunci.'
      USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('semester_sched:' || v_semester_id::text, 0)
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('class:' || p_class_id::text, 0)
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text || ':' || v_semester_id::text, 0)
  );

  SELECT * INTO v_cls FROM public.classes WHERE id = p_class_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  IF v_cls.is_completed THEN
    RAISE EXCEPTION 'Buka status Selesai terlebih dahulu untuk mengeluarkan asisten.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT nama INTO v_target_name FROM public.users WHERE id = p_user_id;
  v_target_name := COALESCE(v_target_name, 'Asisten');

  DELETE FROM public.class_assistants
  WHERE class_id = p_class_id AND user_id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION '% tidak terdaftar di jadwal tersebut.', v_target_name
      USING ERRCODE = 'P0002';
  END IF;

  v_when_label := v_cls.hari
    || CASE WHEN v_cls.tanggal IS NOT NULL THEN ' ' || to_char(v_cls.tanggal, 'YYYY-MM-DD') ELSE '' END
    || ', ' || replace(v_cls.jam_mulai, ':', '.') || '–' || replace(v_cls.jam_selesai, ':', '.') || ' WIB';

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id,
    v_actor_name,
    v_actor_role,
    CASE WHEN v_is_self THEN 'Batal Jadwal' ELSE 'Keluarkan Asisten' END,
    left(
      CASE WHEN v_is_self THEN v_cls.mata_kuliah || ' Kelas ' || v_cls.kelas
           ELSE v_target_name || ' · ' || v_cls.mata_kuliah || ' Kelas ' || v_cls.kelas
      END
      || CASE WHEN v_cls.tanggal IS NOT NULL THEN ' (' || to_char(v_cls.tanggal, 'YYYY-MM-DD') || ')' ELSE '' END,
      200
    ),
    CASE WHEN v_is_self THEN 'Dibatalkan' ELSE 'Dikeluarkan' END
  );

  IF NOT v_is_self THEN
    INSERT INTO public.notifications (target_user_id, target_role, title, message)
    VALUES (
      p_user_id,
      NULL,
      'Perubahan Jadwal Mengajar',
      left(
        'Anda dikeluarkan dari ' || v_cls.mata_kuliah || ' Kelas ' || v_cls.kelas
        || ' (' || v_when_label || ') oleh Koordinator Lab.',
        200
      )
    );
  END IF;

  RETURN p_class_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 8. NEW RPC: update_class_assistant_sks (override SKS aktual asisten yg telat/parsial)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_class_assistant_sks(
  p_class_id uuid,
  p_user_id uuid,
  p_sks_aktual smallint,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_semester_id  uuid;
  v_cls          public.classes%ROWTYPE;
  v_prev_sks     smallint;
  v_effective    smallint;
  v_stored       smallint;
  v_target_name  text;
  v_actor_name   text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_name, '')), 80), ''), 'Koordinator Lab');
  v_actor_role   text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_role, '')), 24), ''), 'koordinator');
BEGIN
  SELECT semester_id INTO v_semester_id FROM public.classes WHERE id = p_class_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1 FROM public.semesters WHERE id = v_semester_id FOR SHARE;
  PERFORM 1 FROM public.semester_approvals WHERE semester_id = v_semester_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.semester_approvals
    WHERE semester_id = v_semester_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Jadwal semester ini sudah disahkan Kepala Lab dan terkunci.'
      USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('semester_sched:' || v_semester_id::text, 0)
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('class:' || p_class_id::text, 0)
  );

  SELECT * INTO v_cls FROM public.classes WHERE id = p_class_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  IF v_cls.is_completed THEN
    RAISE EXCEPTION 'Buka status Selesai terlebih dahulu untuk mengubah SKS asisten.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_sks_aktual IS NOT NULL AND (p_sks_aktual < 1 OR p_sks_aktual > v_cls.sks) THEN
    RAISE EXCEPTION '%',
      'SKS aktual asisten harus bilangan bulat antara 1 hingga ' || v_cls.sks::text || ' SKS.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT ca.sks_aktual INTO v_prev_sks
  FROM public.class_assistants ca
  WHERE ca.class_id = p_class_id AND ca.user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Asisten tidak terdaftar pada pertemuan tersebut.' USING ERRCODE = 'P0002';
  END IF;

  v_effective := COALESCE(p_sks_aktual, v_cls.sks);
  v_stored := CASE WHEN v_effective = v_cls.sks THEN NULL ELSE v_effective END;

  IF v_prev_sks IS NOT DISTINCT FROM v_stored THEN
    RETURN p_class_id;
  END IF;

  UPDATE public.class_assistants
  SET sks_aktual = v_stored
  WHERE class_id = p_class_id AND user_id = p_user_id;

  SELECT nama INTO v_target_name FROM public.users WHERE id = p_user_id;
  v_target_name := COALESCE(v_target_name, 'Asisten');

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id,
    v_actor_name,
    v_actor_role,
    'Ubah SKS Asisten',
    left(
      v_target_name || ' · ' || v_cls.mata_kuliah || ' ' || v_cls.kelas
      || ': ' || COALESCE(v_prev_sks, v_cls.sks)::text || ' SKS',
      200
    ),
    left(v_effective::text || ' SKS (dari ' || v_cls.sks::text || ' SKS)', 200)
  );

  RETURN p_class_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 9. NEW RPC: set_class_completed (konfirmasi selesai oleh Koordinator)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_class_completed(
  p_class_id uuid,
  p_completed boolean,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_semester_id  uuid;
  v_cls          public.classes%ROWTYPE;
  v_assigned_cnt integer := 0;
  v_next         boolean := COALESCE(p_completed, true);
  v_actor_name   text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_name, '')), 80), ''), 'Koordinator Lab');
  v_actor_role   text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_role, '')), 24), ''), 'koordinator');
  v_label        text;
BEGIN
  SELECT semester_id INTO v_semester_id FROM public.classes WHERE id = p_class_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1 FROM public.semesters WHERE id = v_semester_id FOR SHARE;
  PERFORM 1 FROM public.semester_approvals WHERE semester_id = v_semester_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.semester_approvals
    WHERE semester_id = v_semester_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Jadwal semester ini sudah disahkan Kepala Lab dan terkunci.'
      USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('semester_sched:' || v_semester_id::text, 0)
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('class:' || p_class_id::text, 0)
  );

  SELECT * INTO v_cls FROM public.classes WHERE id = p_class_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  IF v_cls.is_completed = v_next THEN
    RETURN p_class_id;
  END IF;

  IF v_next THEN
    SELECT COUNT(*)::integer INTO v_assigned_cnt
    FROM public.class_assistants
    WHERE class_id = p_class_id;

    IF v_assigned_cnt < v_cls.min_asisten THEN
      RAISE EXCEPTION '%',
        'Belum memenuhi kuota minimal asisten (' || v_assigned_cnt::text
        || ' / min. ' || v_cls.min_asisten::text || ' orang).'
        USING ERRCODE = 'P0001';
    END IF;
    IF v_cls.max_asisten IS NOT NULL AND v_assigned_cnt > v_cls.max_asisten THEN
      RAISE EXCEPTION '%',
        'Jumlah asisten (' || v_assigned_cnt::text
        || ') melebihi batas maksimal (' || v_cls.max_asisten::text || ' orang).'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  UPDATE public.classes
  SET is_completed = v_next,
      completed_at = CASE WHEN v_next THEN pg_catalog.now() ELSE NULL END,
      completed_by_user_id = CASE WHEN v_next THEN p_actor_id ELSE NULL END
  WHERE id = p_class_id;

  v_label := v_cls.mata_kuliah || ' Kelas ' || v_cls.kelas
    || CASE WHEN v_cls.tanggal IS NOT NULL THEN ' (' || to_char(v_cls.tanggal, 'YYYY-MM-DD') || ')' ELSE '' END;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id,
    v_actor_name,
    v_actor_role,
    CASE WHEN v_next THEN 'Konfirmasi Selesai' ELSE 'Buka Status Selesai' END,
    left(v_label, 200),
    CASE WHEN v_next THEN 'Selesai (' || v_assigned_cnt::text || ' asisten)' ELSE 'Dibuka kembali' END
  );

  RETURN p_class_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 10. Update approve_semester_schedules (wajib semua sesi Selesai & >= min_asisten)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_semester_schedules(
  p_semester_id uuid,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text,
  p_tanggal text
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_semester    public.semesters%ROWTYPE;
  v_prev_status text;
  v_total_cls   integer;
  v_under_min   integer;
  v_uncompleted integer;
BEGIN
  SELECT * INTO v_semester FROM public.semesters WHERE id = p_semester_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Belum ada semester praktikum.' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.semester_approvals (semester_id) VALUES (p_semester_id) ON CONFLICT DO NOTHING;

  SELECT status INTO v_prev_status
  FROM public.semester_approvals
  WHERE semester_id = p_semester_id
  FOR UPDATE;

  IF v_prev_status = 'Disahkan' THEN
    RAISE EXCEPTION 'Daftar asisten semester ini sudah disahkan sebelumnya.' USING ERRCODE = 'P0001';
  END IF;

  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE as_cnt < c.min_asisten)::integer,
    COUNT(*) FILTER (WHERE NOT c.is_completed)::integer
  INTO v_total_cls, v_under_min, v_uncompleted
  FROM public.classes c
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::integer AS as_cnt
    FROM public.class_assistants ca
    WHERE ca.class_id = c.id
  ) counts ON true
  WHERE c.semester_id = p_semester_id;

  IF v_total_cls = 0 THEN
    RAISE EXCEPTION 'Belum ada jadwal praktikum pada semester ini.' USING ERRCODE = 'P0001';
  END IF;

  IF v_under_min > 0 THEN
    RAISE EXCEPTION '% pertemuan belum memenuhi kuota minimal asisten.', v_under_min
      USING ERRCODE = 'P0001';
  END IF;

  IF v_uncompleted > 0 THEN
    RAISE EXCEPTION '% pertemuan belum dikonfirmasi Selesai oleh Koordinator Lab.', v_uncompleted
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.semester_approvals
  SET status = 'Disahkan',
      tanggal = p_tanggal,
      catatan_revisi = '',
      disahkan_oleh = p_actor_name,
      disahkan_oleh_user_id = p_actor_id
  WHERE semester_id = p_semester_id;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id, p_actor_name, p_actor_role, 'Pengesahan Daftar',
    left(v_semester.nama || ': ' || v_prev_status, 200),
    'Disahkan'
  );

  INSERT INTO public.notifications (target_user_id, target_role, title, message)
  VALUES
    (
      NULL, 'mahasiswa', 'Jadwal Disahkan',
      left('Daftar penempatan asisten ' || v_semester.nama || ' resmi disahkan Kepala Lab.', 200)
    ),
    (
      NULL, 'koordinator', 'Jadwal Disahkan',
      left('Kepala Lab mengesahkan jadwal praktikum ' || v_semester.nama || '.', 200)
    );

  RETURN jsonb_build_object(
    'status', 'Disahkan',
    'tanggal', p_tanggal,
    'catatanRevisi', '',
    'disahkanOleh', p_actor_name
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 11. Privileges: service_role-only EXECUTE (zero anon/authenticated/PUBLIC exposure)
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.compute_student_semester(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.compute_student_semester(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.is_class_started_wib(date, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_class_started_wib(date, text) TO service_role;

REVOKE ALL ON FUNCTION public.save_semester_atomic(uuid, text, date, date, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_semester_atomic(uuid, text, date, date, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.save_class_atomic(uuid, uuid, text, text, text, date, text, text, text, text, smallint, smallint, smallint, smallint, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_class_atomic(uuid, uuid, text, text, text, date, text, text, text, text, smallint, smallint, smallint, smallint, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.select_teaching_schedule(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.select_teaching_schedule(uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.cancel_teaching_schedule(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_teaching_schedule(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.assign_class_assistant(uuid, uuid, boolean, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_class_assistant(uuid, uuid, boolean, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.remove_class_assistant(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_class_assistant(uuid, uuid, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.update_class_assistant_sks(uuid, uuid, smallint, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_class_assistant_sks(uuid, uuid, smallint, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.set_class_completed(uuid, boolean, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_class_completed(uuid, boolean, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.approve_semester_schedules(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_semester_schedules(uuid, uuid, text, text, text) TO service_role;
