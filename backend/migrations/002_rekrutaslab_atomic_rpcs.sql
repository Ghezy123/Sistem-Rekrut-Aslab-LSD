-- ============================================================================
-- Migration 002: Atomic PostgreSQL RPC Functions (Race-Free Transactions)
-- ============================================================================
-- All functions use SECURITY INVOKER + SET search_path = '' and are restricted
-- strictly to `service_role` (called only from the Edge Function REST API).
-- ============================================================================

-- 1. Persistent rate limiter (atomic sliding/fixed window)
CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_key            text,
  p_limit          integer,
  p_window_seconds integer
)
RETURNS TABLE(allowed boolean, retry_after_seconds integer)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_now      timestamptz := pg_catalog.now();
  v_reset_at timestamptz := v_now + pg_catalog.make_interval(secs => p_window_seconds);
  v_count    integer;
  v_cur_rst  timestamptz;
BEGIN
  INSERT INTO public.rate_limits (rate_key, hit_count, window_reset_at)
  VALUES (p_key, 1, v_reset_at)
  ON CONFLICT (rate_key) DO UPDATE
  SET hit_count = CASE
        WHEN public.rate_limits.window_reset_at <= v_now THEN 1
        ELSE public.rate_limits.hit_count + 1
      END,
      window_reset_at = CASE
        WHEN public.rate_limits.window_reset_at <= v_now THEN v_reset_at
        ELSE public.rate_limits.window_reset_at
      END
  RETURNING hit_count, window_reset_at INTO v_count, v_cur_rst;

  IF v_count > p_limit THEN
    RETURN QUERY SELECT
      false,
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_cur_rst - v_now)))::integer);
  ELSE
    RETURN QUERY SELECT true, 0;
  END IF;
END;
$$;

-- 2. Atomic public registration (Opsi B: hardcoded role='mahasiswa', status='Pending')
CREATE OR REPLACE FUNCTION public.register_public_applicant(
  p_nim                   text,
  p_nama                  text,
  p_email                 text,
  p_password_salt         text,
  p_password_hash         text,
  p_periode_id            uuid,
  p_schedules             jsonb,
  p_cv_storage_path       text,
  p_cv_file_name          text,
  p_cv_file_size          integer,
  p_cv_size_label         text,
  p_transkrip_storage_path text,
  p_transkrip_file_name   text,
  p_transkrip_file_size   integer,
  p_transkrip_size_label  text,
  p_tanggal_daftar        text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_period     public.periods%ROWTYPE;
  v_user_id    uuid;
  v_app_id     uuid;
  v_clean_mail text := lower(p_email);
BEGIN
  SELECT * INTO v_period
  FROM public.periods
  WHERE id = p_periode_id
  FOR SHARE;

  IF NOT FOUND OR v_period.status <> 'Dibuka' THEN
    RAISE EXCEPTION 'Periode pendaftaran sedang ditutup.' USING ERRCODE = 'P0001';
  END IF;

  -- Lock period approval check (defense in depth)
  IF EXISTS (
    SELECT 1 FROM public.period_approvals
    WHERE periode_id = p_periode_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Periode pendaftaran sedang ditutup.' USING ERRCODE = 'P0001';
  END IF;

  -- Neutral duplicate message (anti-enumeration)
  IF EXISTS (
    SELECT 1 FROM public.users
    WHERE lower(nim_nip) = lower(p_nim) OR lower(email) = v_clean_mail
  ) THEN
    RAISE EXCEPTION 'NIM atau email sudah terdaftar. Jika sudah memiliki akun, silakan masuk.'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.users (
    nim_nip, nama, email, role, status,
    password_salt, password_hash, pending_period_id, tanggal_daftar
  )
  VALUES (
    p_nim, p_nama, v_clean_mail, 'mahasiswa', 'Pending',
    p_password_salt, p_password_hash, v_period.id, p_tanggal_daftar
  )
  RETURNING id INTO v_user_id;

  INSERT INTO public.applications (
    user_id, periode_id, status_berkas, catatan_berkas,
    cv_storage_path, cv_file_name, cv_file_size, cv_size_label,
    transkrip_storage_path, transkrip_file_name, transkrip_file_size, transkrip_size_label,
    tanggal_daftar
  )
  VALUES (
    v_user_id, v_period.id, 'Menunggu Verifikasi', '',
    p_cv_storage_path, p_cv_file_name, p_cv_file_size, p_cv_size_label,
    p_transkrip_storage_path, p_transkrip_file_name, p_transkrip_file_size, p_transkrip_size_label,
    p_tanggal_daftar
  )
  RETURNING id INTO v_app_id;

  INSERT INTO public.student_schedules (application_id, mata_kuliah, hari, jam_mulai, jam_selesai)
  SELECT
    v_app_id,
    s->>'mataKuliah',
    s->>'hari',
    s->>'jamMulai',
    s->>'jamSelesai'
  FROM jsonb_array_elements(p_schedules) AS s;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    v_user_id,
    p_nama,
    'mahasiswa',
    'Pendaftaran Publik',
    '—',
    left(p_nama || ' (' || p_nim || ') · Pending', 200)
  );

  INSERT INTO public.notifications (target_user_id, target_role, title, message)
  VALUES (
    NULL,
    'admin',
    'Pendaftar Baru (Pending)',
    left(p_nama || ' (' || p_nim || ') menunggu aktivasi akun.', 200)
  );

  RETURN jsonb_build_object(
    'userId', v_user_id,
    'applicationId', v_app_id,
    'nim', p_nim,
    'nama', p_nama,
    'email', v_clean_mail,
    'periodeNama', v_period.nama,
    'tanggalDaftar', p_tanggal_daftar,
    'status', 'Pending'
  );
END;
$$;

-- 3. Atomic re-application for active student on an open period
CREATE OR REPLACE FUNCTION public.submit_reapply_application(
  p_user_id               uuid,
  p_actor_name            text,
  p_periode_id            uuid,
  p_schedules             jsonb,
  p_cv_storage_path       text,
  p_cv_file_name          text,
  p_cv_file_size          integer,
  p_cv_size_label         text,
  p_transkrip_storage_path text,
  p_transkrip_file_name   text,
  p_transkrip_file_size   integer,
  p_transkrip_size_label  text,
  p_tanggal_daftar        text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_period public.periods%ROWTYPE;
  v_app_id uuid;
BEGIN
  SELECT * INTO v_period
  FROM public.periods
  WHERE id = p_periode_id
  FOR SHARE;

  IF NOT FOUND OR v_period.status <> 'Dibuka' THEN
    RAISE EXCEPTION 'Periode pendaftaran sedang ditutup.' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.period_approvals
    WHERE periode_id = p_periode_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Periode pendaftaran sedang ditutup.' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.applications
    WHERE user_id = p_user_id AND periode_id = p_periode_id
  ) THEN
    RAISE EXCEPTION 'Anda sudah mendaftar pada periode ini.' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.applications (
    user_id, periode_id, status_berkas, catatan_berkas,
    cv_storage_path, cv_file_name, cv_file_size, cv_size_label,
    transkrip_storage_path, transkrip_file_name, transkrip_file_size, transkrip_size_label,
    tanggal_daftar
  )
  VALUES (
    p_user_id, v_period.id, 'Menunggu Verifikasi', '',
    p_cv_storage_path, p_cv_file_name, p_cv_file_size, p_cv_size_label,
    p_transkrip_storage_path, p_transkrip_file_name, p_transkrip_file_size, p_transkrip_size_label,
    p_tanggal_daftar
  )
  RETURNING id INTO v_app_id;

  INSERT INTO public.student_schedules (application_id, mata_kuliah, hari, jam_mulai, jam_selesai)
  SELECT
    v_app_id,
    s->>'mataKuliah',
    s->>'hari',
    s->>'jamMulai',
    s->>'jamSelesai'
  FROM jsonb_array_elements(p_schedules) AS s;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_user_id,
    p_actor_name,
    'mahasiswa',
    'Kirim Pendaftaran',
    '—',
    left(p_actor_name || ' (' || v_period.nama || ')', 200)
  );

  INSERT INTO public.notifications (target_user_id, target_role, title, message)
  VALUES (
    NULL,
    'koordinator',
    'Pendaftar Baru',
    left(p_actor_name || ' mengirim berkas pendaftaran (' || v_period.nama || ').', 200)
  );

  RETURN v_app_id;
END;
$$;

-- 4. Atomic create/update period (respects single open period & Disahkan lock)
CREATE OR REPLACE FUNCTION public.save_period_atomic(
  p_id            uuid,
  p_nama          text,
  p_label         text,
  p_tanggal_mulai date,
  p_tanggal_tutup date,
  p_status        text,
  p_actor_id      uuid,
  p_actor_name    text,
  p_actor_role    text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_prev public.periods%ROWTYPE;
  v_id   uuid;
BEGIN
  -- Serialize period open/close transitions globally
  PERFORM pg_catalog.pg_advisory_xact_lock(7741001);

  IF EXISTS (
    SELECT 1 FROM public.periods
    WHERE lower(nama) = lower(p_nama) AND (p_id IS NULL OR id <> p_id)
  ) THEN
    RAISE EXCEPTION 'Nama periode sudah ada.' USING ERRCODE = '23505';
  END IF;

  IF p_id IS NOT NULL THEN
    SELECT * INTO v_prev FROM public.periods WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Periode tidak ditemukan.' USING ERRCODE = 'P0002';
    END IF;

    IF p_status = 'Dibuka' AND EXISTS (
      SELECT 1 FROM public.period_approvals
      WHERE periode_id = p_id AND status = 'Disahkan'
    ) THEN
      RAISE EXCEPTION 'Periode yang sudah disahkan Kepala Lab tidak dapat dibuka kembali.'
        USING ERRCODE = 'P0001';
    END IF;

    IF p_status = 'Dibuka' THEN
      UPDATE public.periods SET status = 'Ditutup'
      WHERE status = 'Dibuka' AND id <> p_id;
    END IF;

    UPDATE public.periods
    SET nama = p_nama,
        label = p_label,
        tanggal_mulai = p_tanggal_mulai,
        tanggal_tutup = p_tanggal_tutup,
        status = p_status
    WHERE id = p_id;

    INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
    VALUES (
      p_actor_id, p_actor_name, p_actor_role, 'Edit Periode',
      left(v_prev.nama || ' (' || v_prev.status || ')', 200),
      left(p_nama || ' (' || p_status || ')', 200)
    );

    RETURN p_id;
  END IF;

  IF p_status = 'Dibuka' THEN
    UPDATE public.periods SET status = 'Ditutup' WHERE status = 'Dibuka';
  END IF;

  INSERT INTO public.periods (nama, label, tanggal_mulai, tanggal_tutup, status)
  VALUES (p_nama, p_label, p_tanggal_mulai, p_tanggal_tutup, p_status)
  RETURNING id INTO v_id;

  INSERT INTO public.period_approvals (periode_id) VALUES (v_id) ON CONFLICT DO NOTHING;
  INSERT INTO public.honorarium_configs (periode_id) VALUES (v_id) ON CONFLICT DO NOTHING;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id, p_actor_name, p_actor_role, 'Tambah Periode',
    '—',
    left(p_nama || ' (' || p_status || ')', 200)
  );

  RETURN v_id;
END;
$$;

-- 5. Atomic extend period deadline
CREATE OR REPLACE FUNCTION public.extend_period_atomic(
  p_id            uuid,
  p_tanggal_tutup date,
  p_buka_kembali  boolean,
  p_alasan        text,
  p_actor_id      uuid,
  p_actor_name    text,
  p_actor_role    text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_prev        public.periods%ROWTYPE;
  v_should_open boolean;
  v_new_val     text;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(7741001);

  SELECT * INTO v_prev FROM public.periods WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Periode tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.period_approvals
    WHERE periode_id = p_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Periode yang sudah disahkan Kepala Lab tidak dapat diperpanjang.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_tanggal_tutup <= v_prev.tanggal_tutup THEN
    RAISE EXCEPTION 'Tanggal baru harus setelah %.', to_char(v_prev.tanggal_tutup, 'YYYY-MM-DD')
      USING ERRCODE = 'P0001';
  END IF;

  v_should_open := (v_prev.status = 'Dibuka') OR COALESCE(p_buka_kembali, false);
  IF v_should_open THEN
    UPDATE public.periods SET status = 'Ditutup'
    WHERE status = 'Dibuka' AND id <> p_id;
  END IF;

  UPDATE public.periods
  SET tanggal_tutup = p_tanggal_tutup,
      tanggal_tutup_awal = COALESCE(v_prev.tanggal_tutup_awal, v_prev.tanggal_tutup),
      extended_count = v_prev.extended_count + 1,
      catatan_perpanjangan = COALESCE(p_alasan, ''),
      status = CASE WHEN v_should_open THEN 'Dibuka' ELSE v_prev.status END
  WHERE id = p_id;

  v_new_val := to_char(p_tanggal_tutup, 'YYYY-MM-DD')
    || CASE WHEN COALESCE(p_alasan, '') <> '' THEN ' (' || p_alasan || ')' ELSE '' END;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id, p_actor_name, p_actor_role, 'Perpanjang Periode',
    left(v_prev.nama || ': ' || to_char(v_prev.tanggal_tutup, 'YYYY-MM-DD'), 200),
    left(v_new_val, 200)
  );

  RETURN p_id;
END;
$$;

-- 6. Atomic save class (checks Disahkan lock, duplicate, & conflict re-validation)
CREATE OR REPLACE FUNCTION public.save_class_atomic(
  p_id          uuid,
  p_periode_id  uuid,
  p_kode_mk     text,
  p_mata_kuliah text,
  p_kelas       text,
  p_hari        text,
  p_jam_mulai   text,
  p_jam_selesai text,
  p_lokasi      text,
  p_min_asisten smallint,
  p_actor_id    uuid,
  p_actor_name  text,
  p_actor_role  text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_existing    public.classes%ROWTYPE;
  v_period_id   uuid;
  v_id          uuid;
  v_conflict    record;
BEGIN
  IF p_id IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.classes WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Kelas tidak ditemukan.' USING ERRCODE = 'P0002';
    END IF;
    v_period_id := v_existing.periode_id;
  ELSE
    v_period_id := p_periode_id;
    IF v_period_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.periods WHERE id = v_period_id) THEN
      RAISE EXCEPTION 'Buat periode rekrutmen terlebih dahulu sebelum menambah kelas.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Lock period approval state against concurrent approval
  PERFORM 1 FROM public.period_approvals WHERE periode_id = v_period_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.period_approvals
    WHERE periode_id = v_period_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Jadwal periode ini sudah disahkan Kepala Lab dan terkunci.'
      USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.classes
    WHERE periode_id = v_period_id
      AND lower(mata_kuliah) = lower(p_mata_kuliah)
      AND lower(kelas) = lower(p_kelas)
      AND (p_id IS NULL OR id <> p_id)
  ) THEN
    RAISE EXCEPTION 'Mata kuliah dan kelas tersebut sudah terdaftar pada periode ini.'
      USING ERRCODE = '23505';
  END IF;

  IF p_id IS NOT NULL THEN
    -- Prevent introducing hidden schedule conflicts for already-assigned assistants
    IF v_existing.hari <> p_hari OR v_existing.jam_mulai <> p_jam_mulai OR v_existing.jam_selesai <> p_jam_selesai THEN
      SELECT u.nama AS as_nama, ss.mata_kuliah AS mk_nama
      INTO v_conflict
      FROM public.class_assistants ca
      JOIN public.users u ON u.id = ca.user_id
      JOIN public.applications a ON a.user_id = ca.user_id AND a.periode_id = v_period_id
      JOIN public.student_schedules ss ON ss.application_id = a.id
      WHERE ca.class_id = p_id
        AND ss.hari = p_hari
        AND ss.jam_mulai < p_jam_selesai
        AND p_jam_mulai < ss.jam_selesai
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION 'Perubahan jam bentrok dengan jadwal kuliah % (%).',
          v_conflict.as_nama, v_conflict.mk_nama USING ERRCODE = 'P0001';
      END IF;

      SELECT u.nama AS as_nama, c2.mata_kuliah AS mk_nama, c2.kelas AS mk_kelas
      INTO v_conflict
      FROM public.class_assistants ca1
      JOIN public.users u ON u.id = ca1.user_id
      JOIN public.class_assistants ca2 ON ca2.user_id = ca1.user_id AND ca2.class_id <> p_id
      JOIN public.classes c2 ON c2.id = ca2.class_id AND c2.periode_id = v_period_id
      WHERE ca1.class_id = p_id
        AND c2.hari = p_hari
        AND c2.jam_mulai < p_jam_selesai
        AND p_jam_mulai < c2.jam_selesai
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION 'Perubahan jam bentrok dengan kelas mengajar % (% %).',
          v_conflict.as_nama, v_conflict.mk_nama, v_conflict.mk_kelas USING ERRCODE = 'P0001';
      END IF;
    END IF;

    UPDATE public.classes
    SET kode_mk = p_kode_mk,
        mata_kuliah = p_mata_kuliah,
        kelas = p_kelas,
        hari = p_hari,
        jam_mulai = p_jam_mulai,
        jam_selesai = p_jam_selesai,
        lokasi = p_lokasi,
        min_asisten = p_min_asisten
    WHERE id = p_id;

    INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
    VALUES (
      p_actor_id, p_actor_name, p_actor_role, 'Edit Kelas',
      left(v_existing.mata_kuliah || ' ' || v_existing.kelas, 200),
      left(p_mata_kuliah || ' ' || p_kelas, 200)
    );

    RETURN p_id;
  END IF;

  INSERT INTO public.classes (
    periode_id, kode_mk, mata_kuliah, kelas, hari, jam_mulai, jam_selesai, lokasi, min_asisten
  )
  VALUES (
    v_period_id, p_kode_mk, p_mata_kuliah, p_kelas, p_hari, p_jam_mulai, p_jam_selesai, p_lokasi, p_min_asisten
  )
  RETURNING id INTO v_id;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id, p_actor_name, p_actor_role, 'Tambah Kelas',
    '—',
    left(p_mata_kuliah || ' ' || p_kelas, 200)
  );

  RETURN v_id;
END;
$$;

-- 7. Atomic schedule selection for Lulus assistant (eliminates NFR-09 race conditions)
CREATE OR REPLACE FUNCTION public.select_teaching_schedule(
  p_class_id uuid,
  p_user_id  uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_cls       public.classes%ROWTYPE;
  v_user      public.users%ROWTYPE;
  v_app       public.applications%ROWTYPE;
  v_conflict  record;
BEGIN
  SELECT * INTO v_cls FROM public.classes WHERE id = p_class_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kelas tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  -- Serialize all schedule picks for this student within this period
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text || ':' || v_cls.periode_id::text, 0)
  );

  -- Lock period approval state so approval cannot race past conflict/pick
  PERFORM 1 FROM public.period_approvals WHERE periode_id = v_cls.periode_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.period_approvals
    WHERE periode_id = v_cls.periode_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Jadwal periode ini sudah disahkan Kepala Lab dan terkunci.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = p_user_id AND status = 'Aktif';
  IF NOT FOUND OR v_user.role <> 'mahasiswa' THEN
    RAISE EXCEPTION 'Akses ditolak untuk peran Anda.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_app
  FROM public.applications
  WHERE user_id = p_user_id AND periode_id = v_cls.periode_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_app.diumumkan OR v_app.status_kelulusan <> 'Lulus' THEN
    RAISE EXCEPTION 'Hanya asisten yang dinyatakan Lulus pada periode ini yang berhak memilih jadwal.'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.class_assistants
    WHERE class_id = p_class_id AND user_id = p_user_id
  ) THEN
    RAISE EXCEPTION '% Kelas % sudah dipilih.', v_cls.mata_kuliah, v_cls.kelas
      USING ERRCODE = '23505';
  END IF;

  -- Conflict check vs student lecture schedule
  SELECT ss.mata_kuliah, ss.jam_mulai, ss.jam_selesai
  INTO v_conflict
  FROM public.student_schedules ss
  WHERE ss.application_id = v_app.id
    AND ss.hari = v_cls.hari
    AND ss.jam_mulai < v_cls.jam_selesai
    AND v_cls.jam_mulai < ss.jam_selesai
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'Bentrok kuliah "%" (% %–%).',
      v_conflict.mata_kuliah, v_cls.hari, v_conflict.jam_mulai, v_conflict.jam_selesai
      USING ERRCODE = 'P0001';
  END IF;

  -- Conflict check vs other teaching schedules in the same period
  SELECT c2.mata_kuliah, c2.kelas
  INTO v_conflict
  FROM public.class_assistants ca
  JOIN public.classes c2 ON c2.id = ca.class_id
  WHERE ca.user_id = p_user_id
    AND c2.periode_id = v_cls.periode_id
    AND c2.id <> p_class_id
    AND c2.hari = v_cls.hari
    AND c2.jam_mulai < v_cls.jam_selesai
    AND v_cls.jam_mulai < c2.jam_selesai
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'Bentrok jadwal mengajar % Kelas %.',
      v_conflict.mata_kuliah, v_conflict.kelas
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.class_assistants (class_id, user_id)
  VALUES (p_class_id, p_user_id);

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_user_id, v_user.nama, v_user.role, 'Pilih Jadwal',
    '—',
    left(v_cls.mata_kuliah || ' Kelas ' || v_cls.kelas, 200)
  );

  RETURN p_class_id;
END;
$$;

-- 7b. Trigger helper: block deleting assistant assignment once period is Disahkan
CREATE OR REPLACE FUNCTION public.guard_approved_class_assistant()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_period_id uuid;
BEGIN
  SELECT periode_id INTO v_period_id FROM public.classes WHERE id = OLD.class_id FOR SHARE;
  IF v_period_id IS NOT NULL THEN
    PERFORM 1 FROM public.period_approvals WHERE periode_id = v_period_id FOR SHARE;
    IF EXISTS (
      SELECT 1 FROM public.period_approvals
      WHERE periode_id = v_period_id AND status = 'Disahkan'
    ) THEN
      RAISE EXCEPTION 'Jadwal periode ini sudah disahkan dan tidak dapat diubah.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN OLD;
END;
$$;

-- 8. Atomic announce results (notifies only new or changed status)
CREATE OR REPLACE FUNCTION public.announce_period_results(
  p_periode_id uuid,
  p_actor_id   uuid,
  p_actor_name text,
  p_actor_role text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_period_name    text;
  v_ready_count    integer := 0;
  v_notified_count integer := 0;
  v_rec            record;
BEGIN
  SELECT nama INTO v_period_name FROM public.periods WHERE id = p_periode_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Belum ada periode rekrutmen.' USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1 FROM public.period_approvals WHERE periode_id = p_periode_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.period_approvals
    WHERE periode_id = p_periode_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Periode ini sudah disahkan dan terkunci.' USING ERRCODE = 'P0001';
  END IF;

  FOR v_rec IN
    SELECT a.id, a.user_id, a.status_kelulusan, a.diumumkan, a.last_announced_status, a.upgrading
    FROM public.applications a
    JOIN public.users u ON u.id = a.user_id
    WHERE a.periode_id = p_periode_id
      AND u.status = 'Aktif'
      AND a.status_berkas = 'Terverifikasi'
      AND a.status_kelulusan IN ('Lulus', 'Tidak Lulus')
    FOR UPDATE OF a
  LOOP
    v_ready_count := v_ready_count + 1;

    IF (NOT v_rec.diumumkan) OR (v_rec.last_announced_status <> v_rec.status_kelulusan) THEN
      v_notified_count := v_notified_count + 1;
      INSERT INTO public.notifications (target_user_id, target_role, title, message)
      VALUES (
        v_rec.user_id,
        NULL,
        'Pengumuman Kelulusan',
        left('Hasil seleksi (' || v_period_name || '): ' || v_rec.status_kelulusan || '.', 200)
      );
    END IF;

    UPDATE public.applications
    SET diumumkan = true,
        last_announced_status = v_rec.status_kelulusan,
        upgrading = CASE
          WHEN v_rec.upgrading IS NOT NULL THEN
            jsonb_set(
              v_rec.upgrading,
              '{status}',
              to_jsonb(CASE WHEN v_rec.status_kelulusan = 'Lulus' THEN 'Lolos' ELSE 'Tidak Lolos' END)
            )
          ELSE NULL
        END
    WHERE id = v_rec.id;
  END LOOP;

  IF v_ready_count = 0 THEN
    RAISE EXCEPTION 'Belum ada peserta terverifikasi yang memiliki status Lulus/Tidak Lulus.'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id, p_actor_name, p_actor_role, 'Umumkan Hasil',
    left(v_period_name, 200),
    left(v_ready_count::text || ' peserta (' || v_notified_count::text || ' notifikasi baru)', 200)
  );

  RETURN jsonb_build_object(
    'announcedCount', v_ready_count,
    'notifiedCount', v_notified_count
  );
END;
$$;

-- 9. Atomic final schedule approval (BR-01 quota >= min_asisten + auto-close period)
CREATE OR REPLACE FUNCTION public.approve_period_schedules(
  p_periode_id uuid,
  p_actor_id   uuid,
  p_actor_name text,
  p_actor_role text,
  p_tanggal    text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_period      public.periods%ROWTYPE;
  v_prev_status text;
  v_total_cls   integer;
  v_under_min   integer;
BEGIN
  SELECT * INTO v_period FROM public.periods WHERE id = p_periode_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Belum ada periode rekrutmen.' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.period_approvals (periode_id) VALUES (p_periode_id) ON CONFLICT DO NOTHING;

  SELECT status INTO v_prev_status
  FROM public.period_approvals
  WHERE periode_id = p_periode_id
  FOR UPDATE;

  IF v_prev_status = 'Disahkan' THEN
    RAISE EXCEPTION 'Daftar asisten periode ini sudah disahkan sebelumnya.' USING ERRCODE = 'P0001';
  END IF;

  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE as_cnt < c.min_asisten)::integer
  INTO v_total_cls, v_under_min
  FROM public.classes c
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::integer AS as_cnt
    FROM public.class_assistants ca
    WHERE ca.class_id = c.id
  ) counts ON true
  WHERE c.periode_id = p_periode_id;

  IF v_total_cls = 0 THEN
    RAISE EXCEPTION 'Belum ada jadwal praktikum pada periode ini.' USING ERRCODE = 'P0001';
  END IF;

  IF v_under_min > 0 THEN
    RAISE EXCEPTION '% kelas belum memenuhi kuota minimal asisten.', v_under_min
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.period_approvals
  SET status = 'Disahkan',
      tanggal = p_tanggal,
      catatan_revisi = '',
      disahkan_oleh = p_actor_name,
      disahkan_oleh_user_id = p_actor_id
  WHERE periode_id = p_periode_id;

  -- Auto-close registration period once final assistant roster is officially approved
  UPDATE public.periods
  SET status = 'Ditutup'
  WHERE id = p_periode_id AND status = 'Dibuka';

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id, p_actor_name, p_actor_role, 'Pengesahan Daftar',
    left(v_period.nama || ': ' || v_prev_status, 200),
    'Disahkan'
  );

  INSERT INTO public.notifications (target_user_id, target_role, title, message)
  VALUES
    (
      NULL, 'mahasiswa', 'Jadwal Disahkan',
      left('Daftar penempatan asisten ' || v_period.nama || ' resmi disahkan Kepala Lab.', 200)
    ),
    (
      NULL, 'koordinator', 'Jadwal Disahkan',
      left('Kepala Lab mengesahkan jadwal praktikum ' || v_period.nama || '.', 200)
    );

  RETURN jsonb_build_object(
    'status', 'Disahkan',
    'tanggal', p_tanggal,
    'catatanRevisi', '',
    'disahkanOleh', p_actor_name
  );
END;
$$;

-- 10. Per-user mark-all-notifications-read
CREATE OR REPLACE FUNCTION public.mark_all_notifications_read(
  p_user_id uuid,
  p_role    text
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.notification_reads (notification_id, user_id)
  SELECT n.id, p_user_id
  FROM public.notifications n
  WHERE n.target_user_id = p_user_id OR n.target_role = p_role
  ON CONFLICT (notification_id, user_id) DO NOTHING;
END;
$$;

-- Revoke PUBLIC/anon/authenticated execution on ALL custom RPCs (service_role only)
REVOKE ALL ON FUNCTION public.check_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.register_public_applicant(text, text, text, text, text, uuid, jsonb, text, text, integer, text, text, text, integer, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.submit_reapply_application(uuid, text, uuid, jsonb, text, text, integer, text, text, text, integer, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_period_atomic(uuid, text, text, date, date, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.extend_period_atomic(uuid, date, boolean, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_class_atomic(uuid, uuid, text, text, text, text, text, text, text, smallint, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.select_teaching_schedule(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_approved_class_assistant() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.announce_period_results(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.approve_period_schedules(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_all_notifications_read(uuid, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.register_public_applicant(text, text, text, text, text, uuid, jsonb, text, text, integer, text, text, text, integer, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.submit_reapply_application(uuid, text, uuid, jsonb, text, text, integer, text, text, text, integer, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_period_atomic(uuid, text, text, date, date, text, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.extend_period_atomic(uuid, date, boolean, text, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_class_atomic(uuid, uuid, text, text, text, text, text, text, text, smallint, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.select_teaching_schedule(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.guard_approved_class_assistant() TO service_role;
GRANT EXECUTE ON FUNCTION public.announce_period_results(uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.approve_period_schedules(uuid, uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_all_notifications_read(uuid, text) TO service_role;
