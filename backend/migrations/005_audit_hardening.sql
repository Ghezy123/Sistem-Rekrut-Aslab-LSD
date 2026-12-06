-- ============================================================================
-- Migration 005: Deep Full-Stack Audit Security & Concurrency Hardening
-- ============================================================================
-- Fixes: C-01, C-02, C-03, H-06, H-07, H-08, H-09, H-10, H-11, M-01, M-03,
--        L-10, L-12, L-13 (zero DROP / DELETE statements; safe online apply).
-- ============================================================================

-- 1. M-01: Enforce DB invariant that announced apps must have Lulus / Tidak Lulus
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'applications_announced_status_chk'
      AND conrelid = 'public.applications'::regclass
  ) THEN
    ALTER TABLE public.applications
      ADD CONSTRAINT applications_announced_status_chk
      CHECK (NOT diumumkan OR status_kelulusan IN ('Lulus', 'Tidak Lulus'));
  END IF;
END;
$$;

-- 2. C-01: Immutability trigger on period_approvals once status = 'Disahkan'
CREATE OR REPLACE FUNCTION public.guard_approved_period_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF OLD.status = 'Disahkan' THEN
    RAISE EXCEPTION 'Jadwal yang sudah disahkan tidak dapat diubah atau dikembalikan untuk revisi.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE OR REPLACE TRIGGER trg_guard_approved_period_immutable
  BEFORE UPDATE OR DELETE ON public.period_approvals
  FOR EACH ROW EXECUTE FUNCTION public.guard_approved_period_immutable();

-- 3. H-11 & C-03: Block ANY update to public.applications once its period is Disahkan
CREATE OR REPLACE FUNCTION public.guard_approved_application_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM public.period_approvals WHERE periode_id = OLD.periode_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.period_approvals
    WHERE periode_id = OLD.periode_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Data seleksi terkunci setelah jadwal periode ini disahkan Kepala Lab.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_guard_approved_application_update
  BEFORE UPDATE ON public.applications
  FOR EACH ROW EXECUTE FUNCTION public.guard_approved_application_update();

-- 4. H-08: Last active admin lock trigger (eliminates concurrent demote/delete race)
CREATE OR REPLACE FUNCTION public.guard_last_active_admin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_removing_admin boolean := false;
BEGIN
  IF OLD.role = 'admin' AND OLD.status = 'Aktif' THEN
    IF TG_OP = 'DELETE' THEN
      v_removing_admin := true;
    ELSIF TG_OP = 'UPDATE' AND (NEW.role <> 'admin' OR NEW.status <> 'Aktif') THEN
      v_removing_admin := true;
    END IF;
  END IF;

  IF v_removing_admin THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(7741002);
    IF NOT EXISTS (
      SELECT 1 FROM public.users
      WHERE role = 'admin' AND status = 'Aktif' AND id <> OLD.id
    ) THEN
      RAISE EXCEPTION 'Minimal harus tersisa 1 akun Admin aktif.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE OR REPLACE TRIGGER trg_guard_last_active_admin
  BEFORE UPDATE OR DELETE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.guard_last_active_admin();

-- 5. C-01: Atomic revision RPC (lock order: periods -> period_approvals)
CREATE OR REPLACE FUNCTION public.revise_period_schedules(
  p_periode_id uuid,
  p_catatan    text,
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
  v_period      public.periods%ROWTYPE;
  v_prev_status text;
  v_cls_count   integer;
BEGIN
  SELECT * INTO v_period FROM public.periods WHERE id = p_periode_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Periode tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.period_approvals (periode_id) VALUES (p_periode_id) ON CONFLICT DO NOTHING;

  SELECT status INTO v_prev_status
  FROM public.period_approvals
  WHERE periode_id = p_periode_id
  FOR UPDATE;

  IF v_prev_status = 'Disahkan' THEN
    RAISE EXCEPTION 'Jadwal yang sudah disahkan tidak dapat dikembalikan untuk revisi.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COUNT(*)::integer INTO v_cls_count
  FROM public.classes
  WHERE periode_id = p_periode_id;

  IF v_cls_count = 0 THEN
    RAISE EXCEPTION 'Belum ada jadwal praktikum pada periode ini untuk direvisi.'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.period_approvals
  SET status = 'Perlu Revisi',
      tanggal = NULL,
      catatan_revisi = p_catatan,
      disahkan_oleh = NULL,
      disahkan_oleh_user_id = NULL
  WHERE periode_id = p_periode_id;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id, p_actor_name, p_actor_role, 'Revisi Daftar',
    left(v_period.nama || ': ' || v_prev_status, 200),
    left(p_catatan, 200)
  );

  INSERT INTO public.notifications (target_user_id, target_role, title, message)
  VALUES
    (NULL, 'mahasiswa', left('Revisi Jadwal (' || v_period.nama || ')', 80), left(p_catatan, 200)),
    (NULL, 'koordinator', left('Revisi Jadwal (' || v_period.nama || ')', 80), left(p_catatan, 200));

  RETURN jsonb_build_object(
    'status', 'Perlu Revisi',
    'tanggal', NULL,
    'catatanRevisi', p_catatan,
    'disahkanOleh', NULL
  );
END;
$$;

-- 6. C-02 & H-11: Atomic pending user approval RPC
CREATE OR REPLACE FUNCTION public.approve_pending_user_atomic(
  p_target_id  uuid,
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
  v_target      public.users%ROWTYPE;
  v_app_period  uuid;
  v_period_nama text;
BEGIN
  SELECT * INTO v_target FROM public.users WHERE id = p_target_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Akun pendaftar tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  IF v_target.status <> 'Pending' THEN
    RAISE EXCEPTION 'Akun ini sudah aktif.' USING ERRCODE = 'P0001';
  END IF;

  -- Check all applications owned by this pending user against concurrent approval
  FOR v_app_period, v_period_nama IN
    SELECT a.periode_id, p.nama
    FROM public.applications a
    JOIN public.periods p ON p.id = a.periode_id
    WHERE a.user_id = p_target_id
    ORDER BY a.periode_id
  LOOP
    PERFORM 1 FROM public.period_approvals WHERE periode_id = v_app_period FOR SHARE;
    IF EXISTS (
      SELECT 1 FROM public.period_approvals
      WHERE periode_id = v_app_period AND status = 'Disahkan'
    ) THEN
      RAISE EXCEPTION 'Periode lamaran akun ini sudah disahkan. Tolak pendaftar agar dapat mendaftar di periode berikutnya.'
        USING ERRCODE = 'P0001';
    END IF;
  END LOOP;

  UPDATE public.users
  SET status = 'Aktif',
      pending_period_id = NULL
  WHERE id = p_target_id;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id, p_actor_name, p_actor_role, 'Aktivasi Akun',
    left(v_target.nama || ': Pending', 200),
    'Aktif'
  );

  INSERT INTO public.notifications (target_user_id, target_role, title, message)
  VALUES (
    v_target.id, NULL, 'Akun Diaktifkan',
    'Akun Anda telah aktif. Pantau progres seleksi di menu Status Seleksi.'
  );

  IF v_app_period IS NOT NULL THEN
    INSERT INTO public.notifications (target_user_id, target_role, title, message)
    VALUES (
      NULL, 'koordinator', 'Pendaftar Baru',
      left(v_target.nama || ' siap diverifikasi berkasnya (' || COALESCE(v_period_nama, 'periode aktif') || ').', 200)
    );
  END IF;

  RETURN jsonb_build_object(
    'id', v_target.id,
    'nimNip', v_target.nim_nip,
    'nama', v_target.nama,
    'email', v_target.email,
    'role', v_target.role,
    'status', 'Aktif',
    'tanggalDaftar', v_target.tanggal_daftar
  );
END;
$$;

-- 7. M-03 & L-13: Harden save_period_atomic (block ANY edit on Disahkan period)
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
  v_prev        public.periods%ROWTYPE;
  v_id          uuid;
  v_reset_ext   boolean := false;
BEGIN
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

    v_reset_ext := (v_prev.extended_count > 0 AND v_prev.tanggal_tutup_awal IS NOT NULL AND p_tanggal_tutup <= v_prev.tanggal_tutup_awal);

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

-- 8. H-06 & H-07: Harden save_class_atomic (consistent lock order + period_sched lock)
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
    SELECT periode_id INTO v_period_id FROM public.classes WHERE id = p_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Kelas tidak ditemukan.' USING ERRCODE = 'P0002';
    END IF;
  ELSE
    v_period_id := p_periode_id;
    IF v_period_id IS NULL THEN
      RAISE EXCEPTION 'Buat periode rekrutmen terlebih dahulu sebelum menambah kelas.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Global lock order: periods -> period_approvals -> advisory -> classes
  PERFORM 1 FROM public.periods WHERE id = v_period_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Buat periode rekrutmen terlebih dahulu sebelum menambah kelas.'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.period_approvals (periode_id) VALUES (v_period_id) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM public.period_approvals WHERE periode_id = v_period_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.period_approvals
    WHERE periode_id = v_period_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Jadwal periode ini sudah disahkan Kepala Lab dan terkunci.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_id IS NOT NULL THEN
    -- Serialize against concurrent schedule picks & concurrent class time edits (H-06)
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('period_sched:' || v_period_id::text, 0)
    );

    SELECT * INTO v_existing FROM public.classes WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Kelas tidak ditemukan.' USING ERRCODE = 'P0002';
    END IF;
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

-- 9. H-06, H-07, H-09, L-10: Harden select_teaching_schedule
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
  v_period_id uuid;
  v_cls       public.classes%ROWTYPE;
  v_user      public.users%ROWTYPE;
  v_app       public.applications%ROWTYPE;
  v_conflict  record;
BEGIN
  SELECT periode_id INTO v_period_id FROM public.classes WHERE id = p_class_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kelas tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  -- Global lock order: periods -> period_approvals -> advisory -> classes -> users -> applications
  PERFORM 1 FROM public.periods WHERE id = v_period_id FOR SHARE;
  PERFORM 1 FROM public.period_approvals WHERE periode_id = v_period_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.period_approvals
    WHERE periode_id = v_period_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Jadwal periode ini sudah disahkan Kepala Lab dan terkunci.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Shared lock prevents write-skew vs save_class_atomic time edits while allowing parallel student picks
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('period_sched:' || v_period_id::text, 0)
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text || ':' || v_period_id::text, 0)
  );

  SELECT * INTO v_cls FROM public.classes WHERE id = p_class_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kelas tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = p_user_id AND status = 'Aktif' FOR SHARE;
  IF NOT FOUND OR v_user.role <> 'mahasiswa' THEN
    RAISE EXCEPTION 'Akses ditolak untuk peran Anda.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_app
  FROM public.applications
  WHERE user_id = p_user_id AND periode_id = v_cls.periode_id
  FOR SHARE;

  IF NOT FOUND
     OR v_app.status_berkas <> 'Terverifikasi'
     OR NOT v_app.diumumkan
     OR v_app.status_kelulusan <> 'Lulus'
  THEN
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

-- 10. H-07 & H-10: Harden announce_period_results (ORDER BY a.id + role='mahasiswa')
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
      AND u.role = 'mahasiswa'
      AND a.status_berkas = 'Terverifikasi'
      AND a.status_kelulusan IN ('Lulus', 'Tidak Lulus')
    ORDER BY a.id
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

-- 11. L-12: Notify Admin if Pending applicants remain when approving a period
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
  v_period        public.periods%ROWTYPE;
  v_prev_status   text;
  v_total_cls     integer;
  v_under_min     integer;
  v_pending_count integer;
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

  SELECT COUNT(*)::integer INTO v_pending_count
  FROM public.applications a
  JOIN public.users u ON u.id = a.user_id
  WHERE a.periode_id = p_periode_id AND u.status = 'Pending';

  IF v_pending_count > 0 THEN
    INSERT INTO public.notifications (target_user_id, target_role, title, message)
    VALUES (
      NULL, 'admin', 'Antrean Pending Tersisa',
      left(v_pending_count::text || ' pendaftar Pending pada ' || v_period.nama || ' perlu ditolak karena periode sudah disahkan.', 200)
    );
  END IF;

  RETURN jsonb_build_object(
    'status', 'Disahkan',
    'tanggal', p_tanggal,
    'catatanRevisi', '',
    'disahkanOleh', p_actor_name
  );
END;
$$;

-- Restrict execution strictly to service_role
REVOKE ALL ON FUNCTION public.guard_approved_period_immutable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_approved_application_update() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_last_active_admin() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.revise_period_schedules(uuid, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.approve_pending_user_atomic(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.guard_approved_period_immutable() TO service_role;
GRANT EXECUTE ON FUNCTION public.guard_approved_application_update() TO service_role;
GRANT EXECUTE ON FUNCTION public.guard_last_active_admin() TO service_role;
GRANT EXECUTE ON FUNCTION public.revise_period_schedules(uuid, text, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.approve_pending_user_atomic(uuid, uuid, text, text) TO service_role;
