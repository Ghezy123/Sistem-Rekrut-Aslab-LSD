-- =============================================================================
-- Migration 015: Jadwal Praktikum Satuan / Sekali Pakai (Bertanggal)
-- =============================================================================
-- Latar belakang:
--   Di Lab LSD, jadwal praktikum bukan jadwal mingguan tetap sejak awal semester,
--   melainkan sesi satuan / sekali pakai yang dibuat Koordinator setelah dosen
--   menginformasikan pelaksanaan praktikum. Satu mata kuliah & kelas yang sama
--   (mis. PWEB Kelas A) dapat memiliki beberapa sesi di tanggal/jam berbeda
--   dalam satu semester (mis. 3x untuk matkul A, 2x untuk matkul B).
--
-- Perubahan (zero data loss):
--   1. Tambah kolom `tanggal date NULL` pada `public.classes` (NULL dipertahankan
--      untuk arsip lama yang sudah Disahkan; wajib untuk jadwal baru di API/UI).
--   2. Perluas `classes_hari_check` agar mendukung 'Minggu'.
--   3. Ganti unique index `classes_period_mk_kelas_uidx` (yang sebelumnya memblokir
--      duplikat matkul+kelas dalam 1 semester) menjadi `classes_semester_session_uidx`
--      pada (semester_id, lower(btrim(mata_kuliah)), lower(btrim(kelas)), tanggal,
--      jam_mulai, jam_selesai) WHERE tanggal IS NOT NULL.
--   4. Perbarui RPC `save_class_atomic`, `select_teaching_schedule`,
--      `assign_class_assistant`, dan `remove_class_assistant` agar:
--        - `hari` otomatis sinkron dari `tanggal` jika `tanggal IS NOT NULL`.
--        - Bentrok mengajar vs mengajar hanya terjadi pada `tanggal` yang sama
--          (fallback ke `hari` hanya jika salah satu adalah data arsip tanpa tanggal).
--        - Bentrok mengajar vs KRS kuliah tetap dicek per `hari` (mingguan).
-- =============================================================================

ALTER TABLE public.classes
  ADD COLUMN IF NOT EXISTS tanggal date NULL;

ALTER TABLE public.classes
  DROP CONSTRAINT IF EXISTS classes_hari_check;

ALTER TABLE public.classes
  ADD CONSTRAINT classes_hari_check
  CHECK (hari = ANY (ARRAY['Minggu'::text, 'Senin'::text, 'Selasa'::text, 'Rabu'::text, 'Kamis'::text, 'Jumat'::text, 'Sabtu'::text]));

DROP INDEX IF EXISTS public.classes_period_mk_kelas_uidx;

CREATE UNIQUE INDEX IF NOT EXISTS classes_semester_session_uidx
  ON public.classes (
    semester_id,
    lower(btrim(mata_kuliah)),
    lower(btrim(kelas)),
    tanggal,
    jam_mulai,
    jam_selesai
  )
  WHERE tanggal IS NOT NULL;

CREATE INDEX IF NOT EXISTS classes_semester_tanggal_idx
  ON public.classes (semester_id, tanggal, jam_mulai);

-- Honorarium per pertemuan (sesuai aturan Lab LSD: dihitung per sesi praktikum aktual)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'honorarium_configs' AND column_name = 'tarif_per_jam'
  ) THEN
    ALTER TABLE public.honorarium_configs RENAME COLUMN tarif_per_jam TO tarif_per_pertemuan;
  END IF;
END $$;

ALTER TABLE public.honorarium_configs
  ALTER COLUMN pertemuan_per_semester SET DEFAULT 1;

-- ---------------------------------------------------------------------------
-- Update RPC: save_class_atomic (tambah parameter p_tanggal date)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.save_class_atomic(uuid, uuid, text, text, text, text, text, text, text, smallint, uuid, text, text);
DROP FUNCTION IF EXISTS public.save_class_atomic(uuid, uuid, text, text, text, date, text, text, text, text, smallint, uuid, text, text);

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
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_existing      public.classes%ROWTYPE;
  v_semester_id   uuid;
  v_id            uuid;
  v_conflict      record;
  v_clean_mk      text := btrim(COALESCE(p_mata_kuliah, ''));
  v_clean_kelas   text := btrim(COALESCE(p_kelas, ''));
  v_effective_hari text;
  v_slot_label    text;
BEGIN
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

  PERFORM 1 FROM public.semesters WHERE id = v_semester_id FOR SHARE;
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

  v_slot_label := v_clean_mk || ' ' || v_clean_kelas
    || CASE WHEN p_tanggal IS NOT NULL THEN ' (' || to_char(p_tanggal, 'YYYY-MM-DD') || ')' ELSE '' END;

  IF p_id IS NOT NULL THEN
    IF v_existing.tanggal IS DISTINCT FROM p_tanggal
      OR v_existing.hari <> v_effective_hari
      OR v_existing.jam_mulai <> p_jam_mulai
      OR v_existing.jam_selesai <> p_jam_selesai
    THEN
      SELECT u.nama AS as_nama, c2.mata_kuliah AS mk_nama, c2.kelas AS mk_kelas, c2.tanggal AS mk_tgl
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
        min_asisten = p_min_asisten
    WHERE id = p_id;

    INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
    VALUES (
      p_actor_id, p_actor_name, p_actor_role, 'Edit Jadwal Praktikum',
      left(
        v_existing.mata_kuliah || ' ' || v_existing.kelas
        || CASE WHEN v_existing.tanggal IS NOT NULL THEN ' (' || to_char(v_existing.tanggal, 'YYYY-MM-DD') || ')' ELSE '' END,
        200
      ),
      left(v_slot_label, 200)
    );

    RETURN p_id;
  END IF;

  INSERT INTO public.classes (
    semester_id, kode_mk, mata_kuliah, kelas, tanggal, hari, jam_mulai, jam_selesai, lokasi, min_asisten
  )
  VALUES (
    v_semester_id, p_kode_mk, v_clean_mk, v_clean_kelas, p_tanggal, v_effective_hari, p_jam_mulai, p_jam_selesai, p_lokasi, p_min_asisten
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
-- Update RPC: select_teaching_schedule (cek bentrok mengajar per tanggal)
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
  v_cls            public.classes%ROWTYPE;
  v_user           public.users%ROWTYPE;
  v_eligible       boolean := false;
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
    pg_catalog.hashtextextended(p_user_id::text || ':' || v_semester_id::text, 0)
  );

  SELECT * INTO v_cls FROM public.classes WHERE id = p_class_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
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
-- Update RPC: assign_class_assistant (cek bentrok mengajar per tanggal)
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
  v_cls            public.classes%ROWTYPE;
  v_user           public.users%ROWTYPE;
  v_eligible       boolean := false;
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
    pg_catalog.hashtextextended(p_user_id::text || ':' || v_semester_id::text, 0)
  );

  SELECT * INTO v_cls FROM public.classes WHERE id = p_class_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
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
    pg_catalog.hashtextextended(p_user_id::text || ':' || v_semester_id::text, 0)
  );

  SELECT * INTO v_cls FROM public.classes WHERE id = p_class_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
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
-- Privileges: service_role-only EXECUTE
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.save_class_atomic(uuid, uuid, text, text, text, date, text, text, text, text, smallint, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_class_atomic(uuid, uuid, text, text, text, date, text, text, text, text, smallint, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.select_teaching_schedule(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.select_teaching_schedule(uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.assign_class_assistant(uuid, uuid, boolean, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_class_assistant(uuid, uuid, boolean, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.remove_class_assistant(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_class_assistant(uuid, uuid, uuid, text, text) TO service_role;
