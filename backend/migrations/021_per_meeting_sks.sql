-- ============================================================================
-- Migration 021: Bobot SKS per Pertemuan (Independen dari Master Mata Kuliah)
-- - save_course_atomic: edit Mata Kuliah tidak lagi menimpa `classes.sks`
-- - save_class_atomic: menggunakan `p_sks` (1..6) per pertemuan secara mandiri
-- ============================================================================

-- 1. Update save_course_atomic (tidak menimpa classes.sks saat edit matkul)
CREATE OR REPLACE FUNCTION public.save_course_atomic(
  p_id uuid,
  p_semester_id uuid,
  p_kode_mk text,
  p_mata_kuliah text,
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
  v_existing      public.courses%ROWTYPE;
  v_semester      public.semesters%ROWTYPE;
  v_semester_id   uuid;
  v_clean_kode    text := upper(btrim(COALESCE(p_kode_mk, '')));
  v_clean_mk      text := btrim(COALESCE(p_mata_kuliah, ''));
  v_sks           smallint := COALESCE(p_sks, 2);
  v_old_key       text;
  v_new_key       text;
  v_conflict      record;
  v_id            uuid;
BEGIN
  IF char_length(v_clean_kode) > 16 THEN
    RAISE EXCEPTION 'Kode mata kuliah maksimal 16 karakter.' USING ERRCODE = 'P0001';
  END IF;
  IF char_length(v_clean_mk) < 1 OR char_length(v_clean_mk) > 80 THEN
    RAISE EXCEPTION 'Nama mata kuliah wajib diisi (maks. 80 karakter).' USING ERRCODE = 'P0001';
  END IF;
  IF v_sks < 1 OR v_sks > 6 THEN
    RAISE EXCEPTION 'Bobot SKS harus bilangan bulat antara 1 hingga 6.' USING ERRCODE = 'P0001';
  END IF;
  IF p_semester_matkul IS NULL OR p_semester_matkul < 1 OR p_semester_matkul > 8 THEN
    RAISE EXCEPTION 'Semester mata kuliah harus antara 1 hingga 8.' USING ERRCODE = 'P0001';
  END IF;

  IF p_id IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.courses WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Mata kuliah tidak ditemukan.' USING ERRCODE = 'P0002';
    END IF;
    v_semester_id := v_existing.semester_id;
  ELSE
    v_semester_id := p_semester_id;
    IF v_semester_id IS NULL THEN
      RAISE EXCEPTION 'Buat semester praktikum terlebih dahulu sebelum menambah mata kuliah.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  SELECT * INTO v_semester FROM public.semesters WHERE id = v_semester_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Semester praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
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

  v_new_key := lower(regexp_replace(v_clean_kode, '\s+', ' ', 'g'))
    || '::' || lower(regexp_replace(v_clean_mk, '\s+', ' ', 'g'));

  IF EXISTS (
    SELECT 1 FROM public.courses
    WHERE semester_id = v_semester_id
      AND lower(regexp_replace(btrim(kode_mk), '\s+', ' ', 'g')) = lower(regexp_replace(v_clean_kode, '\s+', ' ', 'g'))
      AND lower(regexp_replace(btrim(mata_kuliah), '\s+', ' ', 'g')) = lower(regexp_replace(v_clean_mk, '\s+', ' ', 'g'))
      AND (p_id IS NULL OR id <> p_id)
  ) THEN
    RAISE EXCEPTION 'Mata kuliah % sudah terdaftar pada semester ini.',
      CASE WHEN v_clean_kode <> '' THEN v_clean_kode || ' · ' || v_clean_mk ELSE v_clean_mk END
      USING ERRCODE = '23505';
  END IF;

  IF p_id IS NOT NULL THEN
    v_old_key := lower(regexp_replace(btrim(v_existing.kode_mk), '\s+', ' ', 'g'))
      || '::' || lower(regexp_replace(btrim(v_existing.mata_kuliah), '\s+', ' ', 'g'));

    IF EXISTS (
      SELECT 1 FROM public.course_approvals
      WHERE semester_id = v_semester_id AND course_key = v_old_key AND status = 'Disetujui'
    ) THEN
      RAISE EXCEPTION 'Mata kuliah ini sudah disetujui Kepala Lab dan terkunci.'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT
      u.nama AS as_nama,
      c.kelas,
      public.compute_student_semester(u.nim_nip, v_semester.nama) AS stu_sem
    INTO v_conflict
    FROM public.classes c
    JOIN public.class_assistants ca ON ca.class_id = c.id
    JOIN public.users u ON u.id = ca.user_id
    WHERE c.course_id = p_id
      AND public.compute_student_semester(u.nim_nip, v_semester.nama) IS NOT NULL
      AND public.compute_student_semester(u.nim_nip, v_semester.nama) <= p_semester_matkul
    LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION 'Asisten % (semester %, Kelas %) tidak boleh mengajar matkul semester %. Keluarkan asisten tersebut terlebih dahulu.',
        v_conflict.as_nama, v_conflict.stu_sem, v_conflict.kelas, p_semester_matkul
        USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.courses
    SET kode_mk = v_clean_kode,
        mata_kuliah = v_clean_mk,
        semester_matkul = p_semester_matkul
    WHERE id = p_id;

    -- Cascade kode_mk, mata_kuliah, semester_matkul saja (sks tetap per pertemuan)
    UPDATE public.classes
    SET kode_mk = v_clean_kode,
        mata_kuliah = v_clean_mk,
        semester_matkul = p_semester_matkul
    WHERE course_id = p_id;

    IF v_old_key <> v_new_key THEN
      UPDATE public.course_documents
      SET course_key = v_new_key,
          kode_mk = v_clean_kode,
          mata_kuliah = v_clean_mk
      WHERE semester_id = v_semester_id AND course_key = v_old_key;

      UPDATE public.course_approvals
      SET course_key = v_new_key,
          kode_mk = v_clean_kode,
          mata_kuliah = v_clean_mk
      WHERE semester_id = v_semester_id AND course_key = v_old_key;
    END IF;

    INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
    VALUES (
      p_actor_id, p_actor_name, p_actor_role, 'Edit Mata Kuliah',
      left(
        CASE WHEN v_existing.kode_mk <> '' THEN v_existing.kode_mk || ' · ' ELSE '' END
        || v_existing.mata_kuliah || ' · Smt ' || v_existing.semester_matkul::text,
        200
      ),
      left(
        CASE WHEN v_clean_kode <> '' THEN v_clean_kode || ' · ' ELSE '' END
        || v_clean_mk || ' · Smt ' || p_semester_matkul::text,
        200
      )
    );

    RETURN p_id;
  END IF;

  INSERT INTO public.courses (semester_id, kode_mk, mata_kuliah, sks, semester_matkul)
  VALUES (v_semester_id, v_clean_kode, v_clean_mk, v_sks, p_semester_matkul)
  RETURNING id INTO v_id;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id, p_actor_name, p_actor_role, 'Tambah Mata Kuliah',
    '—',
    left(
      CASE WHEN v_clean_kode <> '' THEN v_clean_kode || ' · ' ELSE '' END
      || v_clean_mk || ' · Smt ' || p_semester_matkul::text,
      200
    )
  );

  RETURN v_id;
END;
$function$;

-- 2. Update save_class_atomic (gunakan p_sks per pertemuan, bukan v_course.sks)
CREATE OR REPLACE FUNCTION public.save_class_atomic(
  p_id uuid,
  p_semester_id uuid,
  p_course_id uuid,
  p_kode_mk text,
  p_mata_kuliah text,
  p_kelas text,
  p_pertemuan_ke smallint,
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
  v_course         public.courses%ROWTYPE;
  v_semester       public.semesters%ROWTYPE;
  v_semester_id    uuid;
  v_course_id      uuid;
  v_id             uuid;
  v_conflict       record;
  v_assigned_cnt   integer := 0;
  v_clean_kode     text := upper(btrim(COALESCE(p_kode_mk, '')));
  v_clean_mk       text := btrim(COALESCE(p_mata_kuliah, ''));
  v_clean_kelas    text := upper(btrim(COALESCE(p_kelas, '')));
  v_sks            smallint := COALESCE(p_sks, 2);
  v_smt_matkul     smallint := COALESCE(p_semester_matkul, 1);
  v_pertemuan_ke   smallint := COALESCE(p_pertemuan_ke, 1);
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
  IF v_sks < 1 OR v_sks > 6 THEN
    RAISE EXCEPTION 'Bobot SKS pertemuan harus bilangan bulat antara 1 hingga 6.'
      USING ERRCODE = 'P0001';
  END IF;
  IF v_pertemuan_ke < 1 OR v_pertemuan_ke > 32 THEN
    RAISE EXCEPTION 'Nomor pertemuan harus bilangan bulat antara 1 hingga 32.'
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
    SELECT * INTO v_existing FROM public.classes WHERE id = p_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Jadwal praktikum tidak ditemukan.' USING ERRCODE = 'P0002';
    END IF;
    v_semester_id := v_existing.semester_id;
    v_course_id := COALESCE(p_course_id, v_existing.course_id);
  ELSE
    v_course_id := p_course_id;
    IF v_course_id IS NOT NULL THEN
      SELECT * INTO v_course FROM public.courses WHERE id = v_course_id FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Mata kuliah tidak ditemukan.' USING ERRCODE = 'P0002';
      END IF;
      v_semester_id := v_course.semester_id;
    ELSE
      v_semester_id := p_semester_id;
      IF v_semester_id IS NULL THEN
        RAISE EXCEPTION 'Buat semester praktikum terlebih dahulu sebelum menambah jadwal.'
          USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;

  -- Tarik kode_mk, mata_kuliah, semester_matkul dari courses; SKS tetap mengikuti p_sks pertemuan
  IF v_course_id IS NOT NULL THEN
    SELECT * INTO v_course FROM public.courses WHERE id = v_course_id FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Mata kuliah tidak ditemukan.' USING ERRCODE = 'P0002';
    END IF;
    v_semester_id := v_course.semester_id;
    v_clean_kode := v_course.kode_mk;
    v_clean_mk := v_course.mata_kuliah;
    v_smt_matkul := v_course.semester_matkul;
  ELSE
    IF v_smt_matkul < 1 OR v_smt_matkul > 8 THEN
      RAISE EXCEPTION 'Semester mata kuliah harus antara 1 hingga 8.'
        USING ERRCODE = 'P0001';
    END IF;
    SELECT id INTO v_course_id
    FROM public.courses
    WHERE semester_id = v_semester_id
      AND lower(regexp_replace(btrim(kode_mk), '\s+', ' ', 'g')) = lower(regexp_replace(v_clean_kode, '\s+', ' ', 'g'))
      AND lower(regexp_replace(btrim(mata_kuliah), '\s+', ' ', 'g')) = lower(regexp_replace(v_clean_mk, '\s+', ' ', 'g'))
    LIMIT 1;
    IF v_course_id IS NULL THEN
      INSERT INTO public.courses (semester_id, kode_mk, mata_kuliah, sks, semester_matkul)
      VALUES (v_semester_id, v_clean_kode, v_clean_mk, v_sks, v_smt_matkul)
      RETURNING id INTO v_course_id;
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

  v_slot_label := v_clean_mk || ' ' || v_clean_kelas || ' · Pertemuan ' || v_pertemuan_ke::text
    || ' · ' || v_sks::text || ' SKS'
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

    IF v_smt_matkul IS NOT NULL THEN
      SELECT
        u.nama AS as_nama,
        public.compute_student_semester(u.nim_nip, v_semester.nama) AS stu_sem
      INTO v_conflict
      FROM public.class_assistants ca
      JOIN public.users u ON u.id = ca.user_id
      WHERE ca.class_id = p_id
        AND public.compute_student_semester(u.nim_nip, v_semester.nama) IS NOT NULL
        AND public.compute_student_semester(u.nim_nip, v_semester.nama) <= v_smt_matkul
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION '%',
          'Asisten ' || v_conflict.as_nama || ' (semester ' || v_conflict.stu_sem::text
          || ') tidak boleh mengajar matkul semester ' || v_smt_matkul::text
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
    SET course_id = v_course_id,
        kode_mk = v_clean_kode,
        mata_kuliah = v_clean_mk,
        kelas = v_clean_kelas,
        pertemuan_ke = v_pertemuan_ke,
        tanggal = p_tanggal,
        hari = v_effective_hari,
        jam_mulai = p_jam_mulai,
        jam_selesai = p_jam_selesai,
        lokasi = p_lokasi,
        min_asisten = p_min_asisten,
        max_asisten = p_max_asisten,
        sks = v_sks,
        semester_matkul = v_smt_matkul
    WHERE id = p_id;

    INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
    VALUES (
      p_actor_id, p_actor_name, p_actor_role, 'Edit Jadwal Praktikum',
      left(
        v_existing.mata_kuliah || ' ' || v_existing.kelas || ' · Pertemuan ' || COALESCE(v_existing.pertemuan_ke, 1)::text
        || ' · ' || v_existing.sks::text || ' SKS'
        || CASE WHEN v_existing.tanggal IS NOT NULL THEN ' (' || to_char(v_existing.tanggal, 'YYYY-MM-DD') || ')' ELSE '' END,
        200
      ),
      left(v_slot_label, 200)
    );

    RETURN p_id;
  END IF;

  INSERT INTO public.classes (
    semester_id, course_id, kode_mk, mata_kuliah, kelas, pertemuan_ke, tanggal, hari,
    jam_mulai, jam_selesai, lokasi, min_asisten, max_asisten, sks, semester_matkul
  )
  VALUES (
    v_semester_id, v_course_id, v_clean_kode, v_clean_mk, v_clean_kelas, v_pertemuan_ke, p_tanggal, v_effective_hari,
    p_jam_mulai, p_jam_selesai, p_lokasi, p_min_asisten, p_max_asisten, v_sks, v_smt_matkul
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
