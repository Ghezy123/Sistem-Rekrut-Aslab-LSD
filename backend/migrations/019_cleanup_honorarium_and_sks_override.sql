-- ============================================================================
-- Migration 019: Cleanup Honorarium & Per-Assistant SKS Override
-- - Memperbarui save_semester_atomic & save_class_atomic agar tidak lagi
--   menyentuh honorarium_configs maupun class_assistants.sks_aktual
-- - Menghapus RPC legacy: update_class_assistant_sks, approve_semester_schedules,
--   revise_semester_schedules, clear_semester_revision
-- - Menghapus kolom class_assistants.sks_aktual dan tabel public.honorarium_configs
-- ============================================================================

-- 1. Update save_semester_atomic (hapus insert ke honorarium_configs)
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

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id, v_actor_name, v_actor_role, 'Tambah Semester',
    '—',
    left(v_clean_nama, 200)
  );

  RETURN v_id;
END;
$function$;

-- 2. Update save_class_atomic (hapus referensi class_assistants.sks_aktual)
CREATE OR REPLACE FUNCTION public.save_class_atomic(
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

-- 3. Drop dead RPC functions
DROP FUNCTION IF EXISTS public.update_class_assistant_sks(uuid, uuid, smallint, uuid, text, text);
DROP FUNCTION IF EXISTS public.approve_semester_schedules(uuid, uuid, text, text, text);
DROP FUNCTION IF EXISTS public.revise_semester_schedules(uuid, text, uuid, text, text);
DROP FUNCTION IF EXISTS public.clear_semester_revision(uuid, uuid, text, text);

-- 4. Drop legacy sks_aktual column & honorarium_configs table
ALTER TABLE public.class_assistants
  DROP COLUMN IF EXISTS sks_aktual;

DROP TABLE IF EXISTS public.honorarium_configs CASCADE;
