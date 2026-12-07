-- ============================================================================
-- Migration 010: Real-time WIB auto-close for expired recruitment periods
-- - Periods with status = 'Dibuka' and tanggal_tutup < today (Asia/Jakarta)
--   are automatically closed without needing an external cron job.
-- - Extending tanggal_tutup >= today (WIB) re-allows / re-opens the period.
-- - Hard-guards register_public_applicant & submit_reapply_application at DB
--   transaction level (preserving all migration 006 anti-cheat & aslab logic).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.close_expired_periods()
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_today_wib date := (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_rec       record;
  v_closed    integer := 0;
BEGIN
  FOR v_rec IN
    UPDATE public.periods
    SET status = 'Ditutup'
    WHERE status = 'Dibuka'
      AND tanggal_tutup < v_today_wib
    RETURNING id, nama, tanggal_tutup
  LOOP
    v_closed := v_closed + 1;
    INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
    VALUES (
      NULL, 'Sistem', 'system', 'Tutup Otomatis Periode',
      left(v_rec.nama || ' (Dibuka)', 200),
      left('Ditutup (lewat ' || to_char(v_rec.tanggal_tutup, 'YYYY-MM-DD') || ' WIB)', 200)
    );
  END LOOP;

  RETURN v_closed;
END;
$$;

-- Update save_period_atomic: sync expired periods + reject opening past tanggal_tutup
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
  v_today_wib   date := (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_prev        public.periods%ROWTYPE;
  v_id          uuid;
  v_reset_ext   boolean := false;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(7741001);

  -- Auto-close any other expired open period first
  PERFORM public.close_expired_periods();

  IF p_status = 'Dibuka' AND p_tanggal_tutup < v_today_wib THEN
    RAISE EXCEPTION 'Tanggal tutup sudah lewat. Perpanjang tanggal tutup minimal sampai hari ini (% WIB) untuk membuka periode.',
      to_char(v_today_wib, 'YYYY-MM-DD')
      USING ERRCODE = 'P0001';
  END IF;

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

    PERFORM 1 FROM public.period_approvals WHERE periode_id = p_id FOR SHARE;
    IF EXISTS (
      SELECT 1 FROM public.period_approvals
      WHERE periode_id = p_id AND status = 'Disahkan'
    ) THEN
      RAISE EXCEPTION 'Periode yang sudah disahkan Kepala Lab terkunci dan tidak dapat diubah.'
        USING ERRCODE = 'P0001';
    END IF;

    IF p_status = 'Dibuka' THEN
      UPDATE public.periods SET status = 'Ditutup'
      WHERE status = 'Dibuka' AND id <> p_id;
    END IF;

    v_reset_ext := (
      v_prev.extended_count > 0
      AND v_prev.tanggal_tutup_awal IS NOT NULL
      AND p_tanggal_tutup <= v_prev.tanggal_tutup_awal
    );

    UPDATE public.periods
    SET nama = p_nama,
        label = p_label,
        tanggal_mulai = p_tanggal_mulai,
        tanggal_tutup = p_tanggal_tutup,
        status = p_status,
        tanggal_tutup_awal = CASE WHEN v_reset_ext THEN NULL ELSE v_prev.tanggal_tutup_awal END,
        extended_count = CASE WHEN v_reset_ext THEN 0 ELSE v_prev.extended_count END,
        catatan_perpanjangan = CASE WHEN v_reset_ext THEN '' ELSE v_prev.catatan_perpanjangan END
    WHERE id = p_id;

    INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
    VALUES (
      p_actor_id, p_actor_name, p_actor_role, 'Edit Periode',
      left(v_prev.nama || ' (' || v_prev.status || ' · s.d. ' || to_char(v_prev.tanggal_tutup, 'YYYY-MM-DD') || ')', 200),
      left(p_nama || ' (' || p_status || ' · s.d. ' || to_char(p_tanggal_tutup, 'YYYY-MM-DD') || ')', 200)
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
    left(p_nama || ' (' || p_status || ' · s.d. ' || to_char(p_tanggal_tutup, 'YYYY-MM-DD') || ')', 200)
  );

  RETURN v_id;
END;
$$;

-- Update register_public_applicant (preserves all migration 006 initial_schedules & user_schedules logic)
CREATE OR REPLACE FUNCTION public.register_public_applicant(
  p_nim                    text,
  p_nama                   text,
  p_email                  text,
  p_password_salt          text,
  p_password_hash          text,
  p_periode_id             uuid,
  p_schedules              jsonb,
  p_cv_storage_path        text,
  p_cv_file_name           text,
  p_cv_file_size           integer,
  p_cv_size_label          text,
  p_transkrip_storage_path text,
  p_transkrip_file_name    text,
  p_transkrip_file_size    integer,
  p_transkrip_size_label   text,
  p_tanggal_daftar         text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_today_wib  date := (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_period     public.periods%ROWTYPE;
  v_user_id    uuid;
  v_app_id     uuid;
  v_clean_mail text := lower(p_email);
BEGIN
  SELECT * INTO v_period
  FROM public.periods
  WHERE id = p_periode_id
  FOR SHARE;

  IF NOT FOUND OR v_period.status <> 'Dibuka' OR v_period.tanggal_tutup < v_today_wib THEN
    RAISE EXCEPTION 'Periode pendaftaran sedang ditutup.' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.period_approvals
    WHERE periode_id = p_periode_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Periode pendaftaran sedang ditutup.' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.users
    WHERE lower(nim_nip) = lower(p_nim) OR lower(email) = v_clean_mail
  ) THEN
    RAISE EXCEPTION 'NIM atau email sudah terdaftar. Jika sudah memiliki akun, silakan masuk.'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.users (
    nim_nip, nama, email, role, status, is_direct_aslab,
    password_salt, password_hash, pending_period_id, tanggal_daftar
  )
  VALUES (
    p_nim, p_nama, v_clean_mail, 'mahasiswa', 'Pending', false,
    p_password_salt, p_password_hash, v_period.id, p_tanggal_daftar
  )
  RETURNING id INTO v_user_id;

  INSERT INTO public.applications (
    user_id, periode_id, status_berkas, catatan_berkas, initial_schedules,
    cv_storage_path, cv_file_name, cv_file_size, cv_size_label,
    transkrip_storage_path, transkrip_file_name, transkrip_file_size, transkrip_size_label,
    tanggal_daftar
  )
  VALUES (
    v_user_id, v_period.id, 'Menunggu Verifikasi', '', COALESCE(p_schedules, '[]'::jsonb),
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

  INSERT INTO public.user_schedules (user_id, mata_kuliah, hari, jam_mulai, jam_selesai)
  SELECT
    v_user_id,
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

-- Update submit_reapply_application (preserves all migration 006 initial_schedules & is_user_aslab logic)
CREATE OR REPLACE FUNCTION public.submit_reapply_application(
  p_user_id                uuid,
  p_actor_name             text,
  p_periode_id             uuid,
  p_schedules              jsonb,
  p_cv_storage_path        text,
  p_cv_file_name           text,
  p_cv_file_size           integer,
  p_cv_size_label          text,
  p_transkrip_storage_path text,
  p_transkrip_file_name    text,
  p_transkrip_file_size    integer,
  p_transkrip_size_label   text,
  p_tanggal_daftar         text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_today_wib date := (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_period    public.periods%ROWTYPE;
  v_app_id    uuid;
BEGIN
  SELECT * INTO v_period
  FROM public.periods
  WHERE id = p_periode_id
  FOR SHARE;

  IF NOT FOUND OR v_period.status <> 'Dibuka' OR v_period.tanggal_tutup < v_today_wib THEN
    RAISE EXCEPTION 'Periode pendaftaran sedang ditutup.' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.period_approvals
    WHERE periode_id = p_periode_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Periode pendaftaran sedang ditutup.' USING ERRCODE = 'P0001';
  END IF;

  IF public.is_user_aslab(p_user_id) THEN
    RAISE EXCEPTION 'Anda sudah berstatus Aslab aktif dan otomatis dapat memilih jadwal mengajar tanpa mendaftar ulang.'
      USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.applications
    WHERE user_id = p_user_id AND periode_id = p_periode_id
  ) THEN
    RAISE EXCEPTION 'Anda sudah mendaftar pada periode ini.' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.applications (
    user_id, periode_id, status_berkas, catatan_berkas, initial_schedules,
    cv_storage_path, cv_file_name, cv_file_size, cv_size_label,
    transkrip_storage_path, transkrip_file_name, transkrip_file_size, transkrip_size_label,
    tanggal_daftar
  )
  VALUES (
    p_user_id, v_period.id, 'Menunggu Verifikasi', '', COALESCE(p_schedules, '[]'::jsonb),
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

REVOKE ALL ON FUNCTION public.close_expired_periods() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_expired_periods() TO service_role;

REVOKE ALL ON FUNCTION public.save_period_atomic(uuid, text, text, date, date, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_period_atomic(uuid, text, text, date, date, text, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.register_public_applicant(text, text, text, text, text, uuid, jsonb, text, text, integer, text, text, text, integer, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_public_applicant(text, text, text, text, text, uuid, jsonb, text, text, integer, text, text, text, integer, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.submit_reapply_application(uuid, text, uuid, jsonb, text, text, integer, text, text, text, integer, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_reapply_application(uuid, text, uuid, jsonb, text, text, integer, text, text, text, integer, text, text) TO service_role;
