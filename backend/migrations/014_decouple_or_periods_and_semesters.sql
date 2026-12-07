-- =============================================================================
-- Migration 014: Decouple Periode OR (periods) & Semester Praktikum (semesters)
-- =============================================================================
-- Latar belakang:
--   Open Recruitment (OR) umumnya berjalan 1x/tahun, sedangkan jadwal mengajar
--   praktikum berjalan 2x/tahun (Semester Ganjil & Genap). Sebelumnya keduanya
--   terikat pada satu tabel `periods`, sehingga pengesahan jadwal praktikum
--   oleh Kepala Lab ikut mengunci seluruh tab OR (Berkas, Wawancara, Upgrading,
--   Kriteria & Nilai SPK SAW).
--
-- Desain 3NF bersih (zero data loss):
--   1. `public.periods` tetap menjadi entitas Periode OR, ditambah kolom
--      `is_finalized` + `finalized_at` sebagai kunci permanen oleh Koordinator
--      (`Dibuka` -> `Ditutup` -> `Selesai`). Data existing tetap `is_finalized = false`
--      agar Koordinator langsung bisa mengelola/menguji OR & SPK SAW.
--   2. `public.semesters` dibuat baru sebagai entitas Semester Praktikum dan
--      di-backfill 1:1 dari `public.periods` memakai UUID yang sama persis.
--   3. Tiga tabel praktikum dipindahkan FK-nya ke `public.semesters`:
--        - `classes.periode_id` -> `classes.semester_id`
--        - `period_approvals` -> `semester_approvals` (`semester_id`)
--        - `honorarium_configs.periode_id` -> `honorarium_configs.semester_id`
--      Arsip pengesahan Kepala Lab (`Disahkan`) tetap utuh 100%.
--   4. Satu-satunya penghubung OR <-> Praktikum adalah status asisten aktif
--      pada `users` (`is_direct_aslab`, `role = 'koordinator'`, atau pernah
--      `Lulus` & `diumumkan = true` pada OR mana pun).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Periode OR: tambah status finalisasi permanen
-- ---------------------------------------------------------------------------
ALTER TABLE public.periods
  ADD COLUMN IF NOT EXISTS is_finalized boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS finalized_at timestamptz NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'periods_finalized_closed_chk'
      AND conrelid = 'public.periods'::regclass
  ) THEN
    ALTER TABLE public.periods
      ADD CONSTRAINT periods_finalized_closed_chk
      CHECK (NOT is_finalized OR status = 'Ditutup');
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Semester Praktikum: tabel baru + RLS default-deny + backfill 1:1
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.semesters (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nama            text NOT NULL CHECK (char_length(btrim(nama)) BETWEEN 1 AND 60),
  tanggal_mulai   date NULL,
  tanggal_selesai date NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT semesters_date_order_chk CHECK (
    tanggal_mulai IS NULL OR tanggal_selesai IS NULL OR tanggal_mulai <= tanggal_selesai
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_semesters_nama
  ON public.semesters (lower(btrim(nama)));

DROP TRIGGER IF EXISTS trg_semesters_updated_at ON public.semesters;
CREATE TRIGGER trg_semesters_updated_at
  BEFORE UPDATE ON public.semesters
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.semesters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.semesters FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.semesters TO service_role;

INSERT INTO public.semesters (id, nama, tanggal_mulai, tanggal_selesai, created_at)
SELECT id, nama, tanggal_mulai, tanggal_tutup, created_at
FROM public.periods
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 3. Pindahkan FK 3 tabel praktikum ke public.semesters (zero data loss)
-- ---------------------------------------------------------------------------
ALTER TABLE public.classes
  DROP CONSTRAINT IF EXISTS classes_periode_id_fkey;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'classes' AND column_name = 'periode_id'
  ) THEN
    ALTER TABLE public.classes RENAME COLUMN periode_id TO semester_id;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'classes_semester_id_fkey'
      AND conrelid = 'public.classes'::regclass
  ) THEN
    ALTER TABLE public.classes
      ADD CONSTRAINT classes_semester_id_fkey
      FOREIGN KEY (semester_id) REFERENCES public.semesters(id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'period_approvals'
  ) THEN
    ALTER TABLE public.period_approvals DROP CONSTRAINT IF EXISTS period_approvals_periode_id_fkey;
    ALTER TABLE public.period_approvals RENAME TO semester_approvals;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'semester_approvals' AND column_name = 'periode_id'
  ) THEN
    ALTER TABLE public.semester_approvals RENAME COLUMN periode_id TO semester_id;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'period_approvals_pkey'
      AND conrelid = 'public.semester_approvals'::regclass
  ) THEN
    ALTER TABLE public.semester_approvals RENAME CONSTRAINT period_approvals_pkey TO semester_approvals_pkey;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'semester_approvals_semester_id_fkey'
      AND conrelid = 'public.semester_approvals'::regclass
  ) THEN
    ALTER TABLE public.semester_approvals
      ADD CONSTRAINT semester_approvals_semester_id_fkey
      FOREIGN KEY (semester_id) REFERENCES public.semesters(id) ON DELETE CASCADE;
  END IF;
END $$;

ALTER TABLE public.semester_approvals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.semester_approvals FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.semester_approvals TO service_role;

ALTER TABLE public.honorarium_configs
  DROP CONSTRAINT IF EXISTS honorarium_configs_periode_id_fkey;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'honorarium_configs' AND column_name = 'periode_id'
  ) THEN
    ALTER TABLE public.honorarium_configs RENAME COLUMN periode_id TO semester_id;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'honorarium_configs_semester_id_fkey'
      AND conrelid = 'public.honorarium_configs'::regclass
  ) THEN
    ALTER TABLE public.honorarium_configs
      ADD CONSTRAINT honorarium_configs_semester_id_fkey
      FOREIGN KEY (semester_id) REFERENCES public.semesters(id) ON DELETE CASCADE;
  END IF;
END $$;

-- Pastikan setiap semester punya baris default approval & honorarium config
INSERT INTO public.semester_approvals (semester_id)
SELECT id FROM public.semesters
ON CONFLICT (semester_id) DO NOTHING;

INSERT INTO public.honorarium_configs (semester_id)
SELECT id FROM public.semesters
ON CONFLICT (semester_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 4. Guard triggers: OR dikunci oleh periods.is_finalized, Praktikum oleh semester_approvals
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_finalized_period_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  IF OLD.is_finalized THEN
    RAISE EXCEPTION 'Periode OR yang sudah selesai terkunci permanen dan tidak dapat diubah atau dihapus.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_finalized_period_immutable ON public.periods;
CREATE TRIGGER trg_guard_finalized_period_immutable
  BEFORE UPDATE OR DELETE ON public.periods
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_finalized_period_immutable();

CREATE OR REPLACE FUNCTION public.guard_approved_application_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  PERFORM 1 FROM public.periods WHERE id = OLD.periode_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.periods
    WHERE id = OLD.periode_id AND is_finalized = true
  ) THEN
    RAISE EXCEPTION 'Data seleksi terkunci karena periode OR ini sudah selesai.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.guard_approved_upgrading()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_pid uuid := COALESCE(NEW.periode_id, OLD.periode_id);
BEGIN
  PERFORM 1 FROM public.periods WHERE id = v_pid FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.periods
    WHERE id = v_pid AND is_finalized = true
  ) THEN
    RAISE EXCEPTION 'Jadwal upgrading terkunci karena periode OR ini sudah selesai.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;

CREATE OR REPLACE FUNCTION public.guard_approved_period_criteria()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_pid uuid := COALESCE(NEW.periode_id, OLD.periode_id);
BEGIN
  PERFORM 1 FROM public.periods WHERE id = v_pid FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.periods
    WHERE id = v_pid AND is_finalized = true
  ) THEN
    RAISE EXCEPTION 'Kriteria penilaian terkunci karena periode OR ini sudah selesai.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

CREATE OR REPLACE FUNCTION public.guard_approved_application_score()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_app_id uuid := COALESCE(NEW.application_id, OLD.application_id);
  v_pid    uuid;
BEGIN
  SELECT periode_id INTO v_pid FROM public.applications WHERE id = v_app_id;
  IF v_pid IS NOT NULL THEN
    PERFORM 1 FROM public.periods WHERE id = v_pid FOR SHARE;
    IF EXISTS (
      SELECT 1 FROM public.periods
      WHERE id = v_pid AND is_finalized = true
    ) THEN
      RAISE EXCEPTION 'Nilai peserta terkunci karena periode OR ini sudah selesai.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

CREATE OR REPLACE FUNCTION public.guard_approved_class()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  PERFORM 1 FROM public.semester_approvals WHERE semester_id = OLD.semester_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.semester_approvals
    WHERE semester_id = OLD.semester_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Kelas tidak dapat dihapus setelah jadwal semester ini disahkan.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN OLD;
END;
$function$;

CREATE OR REPLACE FUNCTION public.guard_approved_class_assistant()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_semester_id uuid;
BEGIN
  SELECT semester_id INTO v_semester_id FROM public.classes WHERE id = OLD.class_id FOR SHARE;
  IF v_semester_id IS NOT NULL THEN
    PERFORM 1 FROM public.semester_approvals WHERE semester_id = v_semester_id FOR SHARE;
    IF EXISTS (
      SELECT 1 FROM public.semester_approvals
      WHERE semester_id = v_semester_id AND status = 'Disahkan'
    ) THEN
      RAISE EXCEPTION 'Jadwal semester ini sudah disahkan dan tidak dapat diubah.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN OLD;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 5. RPC Periode OR (periods)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_period_atomic(
  p_id uuid,
  p_nama text,
  p_label text,
  p_tanggal_mulai date,
  p_tanggal_tutup date,
  p_status text,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_today_wib   date := (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_prev        public.periods%ROWTYPE;
  v_unfinished  text;
  v_id          uuid;
  v_reset_ext   boolean := false;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(7741001);

  PERFORM public.close_expired_periods();

  IF p_status = 'Dibuka' AND p_tanggal_tutup < v_today_wib THEN
    RAISE EXCEPTION 'Tanggal tutup sudah lewat. Perpanjang tanggal tutup minimal sampai hari ini (% WIB) untuk membuka periode OR.',
      to_char(v_today_wib, 'YYYY-MM-DD')
      USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.periods
    WHERE lower(btrim(nama)) = lower(btrim(p_nama)) AND (p_id IS NULL OR id <> p_id)
  ) THEN
    RAISE EXCEPTION 'Nama periode OR sudah ada.' USING ERRCODE = '23505';
  END IF;

  IF p_id IS NOT NULL THEN
    SELECT * INTO v_prev FROM public.periods WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Periode OR tidak ditemukan.' USING ERRCODE = 'P0002';
    END IF;

    IF v_prev.is_finalized THEN
      RAISE EXCEPTION 'Periode OR yang sudah selesai terkunci dan tidak dapat diubah.'
        USING ERRCODE = 'P0001';
    END IF;

    IF p_status = 'Dibuka' THEN
      SELECT p.nama INTO v_unfinished
      FROM public.periods p
      WHERE p.status = 'Dibuka' AND p.id <> p_id
      LIMIT 1;
      IF FOUND THEN
        RAISE EXCEPTION 'Periode OR % masih dibuka. Tutup periode tersebut terlebih dahulu.', v_unfinished
          USING ERRCODE = 'P0001';
      END IF;
    END IF;

    v_reset_ext := (
      v_prev.extended_count > 0
      AND v_prev.tanggal_tutup_awal IS NOT NULL
      AND p_tanggal_tutup <= v_prev.tanggal_tutup_awal
    );

    UPDATE public.periods
    SET nama = btrim(p_nama),
        label = btrim(p_label),
        tanggal_mulai = p_tanggal_mulai,
        tanggal_tutup = p_tanggal_tutup,
        status = p_status,
        tanggal_tutup_awal = CASE WHEN v_reset_ext THEN NULL ELSE v_prev.tanggal_tutup_awal END,
        extended_count = CASE WHEN v_reset_ext THEN 0 ELSE v_prev.extended_count END,
        catatan_perpanjangan = CASE WHEN v_reset_ext THEN '' ELSE v_prev.catatan_perpanjangan END
    WHERE id = p_id;

    INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
    VALUES (
      p_actor_id, p_actor_name, p_actor_role, 'Edit Periode OR',
      left(v_prev.nama || ' (' || v_prev.status || ' · s.d. ' || to_char(v_prev.tanggal_tutup, 'YYYY-MM-DD') || ')', 200),
      left(btrim(p_nama) || ' (' || p_status || ' · s.d. ' || to_char(p_tanggal_tutup, 'YYYY-MM-DD') || ')', 200)
    );

    RETURN p_id;
  END IF;

  SELECT p.nama INTO v_unfinished
  FROM public.periods p
  WHERE p.is_finalized = false
  ORDER BY p.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'Periode OR % masih berjalan dan belum ditandai selesai. Selesaikan atau hapus periode tersebut sebelum membuat periode OR baru.',
      v_unfinished
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.periods (nama, label, tanggal_mulai, tanggal_tutup, status)
  VALUES (btrim(p_nama), btrim(p_label), p_tanggal_mulai, p_tanggal_tutup, p_status)
  RETURNING id INTO v_id;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id, p_actor_name, p_actor_role, 'Tambah Periode OR',
    '—',
    left(btrim(p_nama) || ' (' || p_status || ' · s.d. ' || to_char(p_tanggal_tutup, 'YYYY-MM-DD') || ')', 200)
  );

  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.extend_period_atomic(
  p_id uuid,
  p_tanggal_tutup date,
  p_buka_kembali boolean,
  p_alasan text,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_prev        public.periods%ROWTYPE;
  v_should_open boolean;
  v_new_val     text;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(7741001);

  SELECT * INTO v_prev FROM public.periods WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Periode OR tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  IF v_prev.is_finalized THEN
    RAISE EXCEPTION 'Periode OR yang sudah selesai tidak dapat diperpanjang.'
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
    p_actor_id, p_actor_name, p_actor_role, 'Perpanjang Periode OR',
    left(v_prev.nama || ': ' || to_char(v_prev.tanggal_tutup, 'YYYY-MM-DD'), 200),
    left(v_new_val, 200)
  );

  RETURN p_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.finalize_period_atomic(
  p_id uuid,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_period        public.periods%ROWTYPE;
  v_finalized_at  timestamptz := pg_catalog.now();
  v_pending_count integer := 0;
  v_actor_name    text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_name, '')), 80), ''), 'Koordinator Lab');
  v_actor_role    text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_role, '')), 24), ''), 'koordinator');
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(7741001);

  SELECT * INTO v_period FROM public.periods WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Periode OR tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  IF v_period.is_finalized THEN
    RAISE EXCEPTION 'Periode OR ini sudah ditandai selesai sebelumnya.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.periods
  SET status = 'Ditutup',
      is_finalized = true,
      finalized_at = v_finalized_at
  WHERE id = p_id;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id, v_actor_name, v_actor_role, 'Selesaikan Periode OR',
    left(v_period.nama || ' (' || v_period.status || ')', 200),
    'Selesai (terkunci)'
  );

  SELECT COUNT(*)::integer INTO v_pending_count
  FROM public.applications a
  JOIN public.users u ON u.id = a.user_id
  WHERE a.periode_id = p_id AND u.status = 'Pending';

  IF v_pending_count > 0 THEN
    INSERT INTO public.notifications (target_user_id, target_role, title, message)
    VALUES (
      NULL, 'admin', 'Antrean Pending Tersisa',
      left(v_pending_count::text || ' pendaftar Pending pada ' || v_period.nama || ' perlu ditolak karena periode OR sudah selesai.', 200)
    );
  END IF;

  RETURN jsonb_build_object(
    'id', p_id,
    'nama', v_period.nama,
    'status', 'Ditutup',
    'isFinalized', true,
    'finalizedAt', v_finalized_at,
    'pendingCount', v_pending_count
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.approve_pending_user_atomic(
  p_target_id uuid,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_target      public.users%ROWTYPE;
  v_app_period  uuid;
  v_period_nama text;
  v_finalized   boolean;
BEGIN
  SELECT * INTO v_target FROM public.users WHERE id = p_target_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Akun pendaftar tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  IF v_target.status <> 'Pending' THEN
    RAISE EXCEPTION 'Akun ini sudah aktif.' USING ERRCODE = 'P0001';
  END IF;

  FOR v_app_period, v_period_nama, v_finalized IN
    SELECT a.periode_id, p.nama, p.is_finalized
    FROM public.applications a
    JOIN public.periods p ON p.id = a.periode_id
    WHERE a.user_id = p_target_id
    ORDER BY a.periode_id
    FOR SHARE OF p
  LOOP
    IF v_finalized THEN
      RAISE EXCEPTION 'Periode OR lamaran akun ini sudah selesai. Tolak pendaftar agar dapat mendaftar di periode berikutnya.'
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
$function$;

CREATE OR REPLACE FUNCTION public.register_public_applicant(
  p_nim text,
  p_nama text,
  p_email text,
  p_password_salt text,
  p_password_hash text,
  p_periode_id uuid,
  p_schedules jsonb,
  p_cv_storage_path text,
  p_cv_file_name text,
  p_cv_file_size integer,
  p_cv_size_label text,
  p_transkrip_storage_path text,
  p_transkrip_file_name text,
  p_transkrip_file_size integer,
  p_transkrip_size_label text,
  p_tanggal_daftar text
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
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

  IF NOT FOUND OR v_period.is_finalized OR v_period.status <> 'Dibuka' OR v_period.tanggal_tutup < v_today_wib THEN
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
$function$;

CREATE OR REPLACE FUNCTION public.submit_reapply_application(
  p_user_id uuid,
  p_actor_name text,
  p_periode_id uuid,
  p_schedules jsonb,
  p_cv_storage_path text,
  p_cv_file_name text,
  p_cv_file_size integer,
  p_cv_size_label text,
  p_transkrip_storage_path text,
  p_transkrip_file_name text,
  p_transkrip_file_size integer,
  p_transkrip_size_label text,
  p_tanggal_daftar text
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_today_wib date := (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_period    public.periods%ROWTYPE;
  v_app_id    uuid;
BEGIN
  SELECT * INTO v_period
  FROM public.periods
  WHERE id = p_periode_id
  FOR SHARE;

  IF NOT FOUND OR v_period.is_finalized OR v_period.status <> 'Dibuka' OR v_period.tanggal_tutup < v_today_wib THEN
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
    RAISE EXCEPTION 'Anda sudah mendaftar pada periode OR ini.' USING ERRCODE = '23505';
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
$function$;

CREATE OR REPLACE FUNCTION public.announce_period_results(
  p_periode_id uuid,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_period_name    text;
  v_finalized      boolean;
  v_ready_count    integer := 0;
  v_notified_count integer := 0;
  v_rec            record;
BEGIN
  SELECT nama, is_finalized
  INTO v_period_name, v_finalized
  FROM public.periods
  WHERE id = p_periode_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Belum ada periode OR.' USING ERRCODE = 'P0002';
  END IF;

  IF v_finalized THEN
    RAISE EXCEPTION 'Periode OR ini sudah selesai dan terkunci.' USING ERRCODE = 'P0001';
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
$function$;

CREATE OR REPLACE FUNCTION public.save_period_criteria_atomic(
  p_periode_id uuid,
  p_items jsonb,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_period      public.periods%ROWTYPE;
  v_count       integer;
  v_prev_count  integer;
  v_total_bobot integer := 0;
  v_idx         integer := 0;
  v_item        jsonb;
  v_raw_id      text;
  v_id          uuid;
  v_nama        text;
  v_tipe        text;
  v_bobot       integer;
  v_max         numeric(10,2);
  v_highest     numeric(10,2);
  v_keep_ids    uuid[] := ARRAY[]::uuid[];
  v_seen_names  text[] := ARRAY[]::text[];
  v_summary     text := '';
  v_result      jsonb;
  v_actor_name  text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_name, '')), 80), ''), 'Koordinator Lab');
  v_actor_role  text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_role, '')), 24), ''), 'koordinator');
BEGIN
  SELECT * INTO v_period FROM public.periods WHERE id = p_periode_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Periode OR tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  IF v_period.is_finalized THEN
    RAISE EXCEPTION 'Kriteria penilaian terkunci karena periode OR ini sudah selesai.'
      USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('period_criteria:' || p_periode_id::text, 0)
  );

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Daftar kriteria harus berupa array.' USING ERRCODE = 'P0001';
  END IF;

  v_count := jsonb_array_length(p_items);
  IF v_count < 1 OR v_count > 10 THEN
    RAISE EXCEPTION 'Jumlah kriteria harus antara 1 hingga 10.' USING ERRCODE = 'P0001';
  END IF;

  SELECT COUNT(*)::integer INTO v_prev_count
  FROM public.period_criteria
  WHERE periode_id = p_periode_id;

  FOR v_idx IN 0 .. (v_count - 1) LOOP
    v_item := p_items -> v_idx;
    IF jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'Format kriteria baris % tidak valid.', v_idx + 1 USING ERRCODE = 'P0001';
    END IF;

    v_nama := btrim(COALESCE(v_item ->> 'nama', ''));
    IF char_length(v_nama) < 1 OR char_length(v_nama) > 50 THEN
      RAISE EXCEPTION 'Nama kriteria baris % wajib diisi (maks. 50 karakter).', v_idx + 1 USING ERRCODE = 'P0001';
    END IF;

    IF lower(v_nama) = ANY (v_seen_names) THEN
      RAISE EXCEPTION 'Nama kriteria "%" tidak boleh duplikat.', v_nama USING ERRCODE = '23505';
    END IF;
    v_seen_names := array_append(v_seen_names, lower(v_nama));

    v_tipe := lower(btrim(COALESCE(v_item ->> 'tipe', 'benefit')));
    IF v_tipe NOT IN ('benefit', 'cost') THEN
      RAISE EXCEPTION 'Tipe kriteria "%" harus benefit atau cost.', v_nama USING ERRCODE = 'P0001';
    END IF;

    IF NOT (COALESCE(v_item ->> 'bobot', '') ~ '^\d+$') THEN
      RAISE EXCEPTION 'Bobot kriteria "%" harus bilangan bulat antara 1 hingga 100.', v_nama USING ERRCODE = 'P0001';
    END IF;
    v_bobot := (v_item ->> 'bobot')::integer;
    IF v_bobot < 1 OR v_bobot > 100 THEN
      RAISE EXCEPTION 'Bobot kriteria "%" harus antara 1 hingga 100.', v_nama USING ERRCODE = 'P0001';
    END IF;
    v_total_bobot := v_total_bobot + v_bobot;

    BEGIN
      v_max := round(COALESCE(NULLIF(btrim(v_item ->> 'nilaiMaks'), '')::numeric, 100), 2);
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'Nilai maksimum kriteria "%" tidak valid.', v_nama USING ERRCODE = 'P0001';
    END;
    IF v_max <= 0 OR v_max > 100000 THEN
      RAISE EXCEPTION 'Nilai maksimum kriteria "%" harus lebih dari 0 dan maks. 100000.', v_nama USING ERRCODE = 'P0001';
    END IF;

    v_raw_id := btrim(COALESCE(v_item ->> 'id', ''));
    IF v_raw_id <> '' THEN
      BEGIN
        v_id := v_raw_id::uuid;
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'ID kriteria baris % tidak valid.', v_idx + 1 USING ERRCODE = '22P02';
      END;
      IF NOT EXISTS (
        SELECT 1 FROM public.period_criteria
        WHERE id = v_id AND periode_id = p_periode_id
      ) THEN
        RAISE EXCEPTION 'Kriteria "%" tidak ditemukan pada periode ini.', v_nama USING ERRCODE = 'P0002';
      END IF;
      IF v_id = ANY (v_keep_ids) THEN
        RAISE EXCEPTION 'ID kriteria duplikat pada permintaan.' USING ERRCODE = 'P0001';
      END IF;
      SELECT MAX(s.nilai) INTO v_highest
      FROM public.application_scores s
      WHERE s.criterion_id = v_id;
      IF v_highest IS NOT NULL AND v_max < v_highest THEN
        RAISE EXCEPTION 'Nilai maks. "%" (%) lebih kecil dari nilai tertinggi yang sudah diinput (%).',
          v_nama, v_max, v_highest
          USING ERRCODE = 'P0001';
      END IF;
      v_keep_ids := array_append(v_keep_ids, v_id);
    END IF;
  END LOOP;

  IF v_total_bobot <> 100 THEN
    RAISE EXCEPTION 'Total bobot seluruh kriteria harus tepat 100%% (saat ini % persen).', v_total_bobot
      USING ERRCODE = 'P0001';
  END IF;

  DELETE FROM public.period_criteria
  WHERE periode_id = p_periode_id
    AND NOT (id = ANY (v_keep_ids));

  IF array_length(v_keep_ids, 1) IS NOT NULL THEN
    UPDATE public.period_criteria pc
    SET kode = 'C' || (50 + sub.rn)::text,
        nama = '__tmp_' || sub.rn::text || '_' || left(pc.id::text, 8)
    FROM (
      SELECT id, row_number() OVER (ORDER BY urutan, id) AS rn
      FROM public.period_criteria
      WHERE periode_id = p_periode_id
    ) sub
    WHERE pc.id = sub.id;
  END IF;

  FOR v_idx IN 0 .. (v_count - 1) LOOP
    v_item := p_items -> v_idx;
    v_raw_id := btrim(COALESCE(v_item ->> 'id', ''));
    v_nama := btrim(v_item ->> 'nama');
    v_tipe := lower(btrim(COALESCE(v_item ->> 'tipe', 'benefit')));
    v_bobot := (v_item ->> 'bobot')::integer;
    v_max := round(COALESCE(NULLIF(btrim(v_item ->> 'nilaiMaks'), '')::numeric, 100), 2);

    IF v_raw_id <> '' THEN
      UPDATE public.period_criteria
      SET kode = 'C' || (v_idx + 1)::text,
          nama = v_nama,
          tipe = v_tipe,
          bobot = v_bobot::smallint,
          nilai_maks = v_max,
          urutan = (v_idx + 1)::smallint,
          updated_at = now()
      WHERE id = v_raw_id::uuid AND periode_id = p_periode_id;
    ELSE
      INSERT INTO public.period_criteria (periode_id, kode, nama, tipe, bobot, nilai_maks, urutan)
      VALUES (
        p_periode_id,
        'C' || (v_idx + 1)::text,
        v_nama,
        v_tipe,
        v_bobot::smallint,
        v_max,
        (v_idx + 1)::smallint
      );
    END IF;
  END LOOP;

  SELECT
    string_agg(kode || ' ' || nama || ' ' || bobot::text || '%', ', ' ORDER BY urutan),
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', id,
          'periodeId', periode_id,
          'kode', kode,
          'nama', nama,
          'tipe', tipe,
          'bobot', bobot,
          'nilaiMaks', nilai_maks::float8,
          'urutan', urutan
        )
        ORDER BY urutan
      ),
      '[]'::jsonb
    )
  INTO v_summary, v_result
  FROM public.period_criteria
  WHERE periode_id = p_periode_id;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id,
    v_actor_name,
    v_actor_role,
    'Atur Kriteria SPK',
    left(v_period.nama || ' (' || v_prev_count::text || ' kriteria)', 200),
    left(v_count::text || ' kriteria: ' || COALESCE(v_summary, ''), 200)
  );

  RETURN v_result;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 6. RPC Semester Praktikum (semesters, classes, semester_approvals)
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

DROP FUNCTION IF EXISTS public.save_class_atomic(uuid, uuid, text, text, text, text, text, text, text, smallint, uuid, text, text);

CREATE FUNCTION public.save_class_atomic(
  p_id uuid,
  p_semester_id uuid,
  p_kode_mk text,
  p_mata_kuliah text,
  p_kelas text,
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
  v_existing    public.classes%ROWTYPE;
  v_semester_id uuid;
  v_id          uuid;
  v_conflict    record;
BEGIN
  IF p_id IS NOT NULL THEN
    SELECT semester_id INTO v_semester_id FROM public.classes WHERE id = p_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Kelas tidak ditemukan.' USING ERRCODE = 'P0002';
    END IF;
  ELSE
    v_semester_id := p_semester_id;
    IF v_semester_id IS NULL THEN
      RAISE EXCEPTION 'Buat semester praktikum terlebih dahulu sebelum menambah kelas.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  PERFORM 1 FROM public.semesters WHERE id = v_semester_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Buat semester praktikum terlebih dahulu sebelum menambah kelas.'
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
      RAISE EXCEPTION 'Kelas tidak ditemukan.' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.classes
    WHERE semester_id = v_semester_id
      AND lower(mata_kuliah) = lower(p_mata_kuliah)
      AND lower(kelas) = lower(p_kelas)
      AND (p_id IS NULL OR id <> p_id)
  ) THEN
    RAISE EXCEPTION 'Mata kuliah dan kelas tersebut sudah terdaftar pada semester ini.'
      USING ERRCODE = '23505';
  END IF;

  IF p_id IS NOT NULL THEN
    IF v_existing.hari <> p_hari OR v_existing.jam_mulai <> p_jam_mulai OR v_existing.jam_selesai <> p_jam_selesai THEN
      SELECT u.nama AS as_nama, c2.mata_kuliah AS mk_nama, c2.kelas AS mk_kelas
      INTO v_conflict
      FROM public.class_assistants ca1
      JOIN public.users u ON u.id = ca1.user_id
      JOIN public.class_assistants ca2 ON ca2.user_id = ca1.user_id AND ca2.class_id <> p_id
      JOIN public.classes c2 ON c2.id = ca2.class_id AND c2.semester_id = v_semester_id
      WHERE ca1.class_id = p_id
        AND c2.hari = p_hari
        AND c2.jam_mulai < p_jam_selesai
        AND p_jam_mulai < c2.jam_selesai
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION 'Perubahan jam bentrok dengan kelas mengajar % (% %).',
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
        AND sched.hari = p_hari
        AND sched.jam_mulai < p_jam_selesai
        AND p_jam_mulai < sched.jam_selesai
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION 'Perubahan jam bentrok dengan jadwal kuliah % (%).',
          v_conflict.as_nama, v_conflict.mk_nama USING ERRCODE = 'P0001';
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
    semester_id, kode_mk, mata_kuliah, kelas, hari, jam_mulai, jam_selesai, lokasi, min_asisten
  )
  VALUES (
    v_semester_id, p_kode_mk, p_mata_kuliah, p_kelas, p_hari, p_jam_mulai, p_jam_selesai, p_lokasi, p_min_asisten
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
$function$;

DROP FUNCTION IF EXISTS public.select_teaching_schedule(uuid, uuid);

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
BEGIN
  SELECT semester_id INTO v_semester_id FROM public.classes WHERE id = p_class_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kelas tidak ditemukan.' USING ERRCODE = 'P0002';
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
    RAISE EXCEPTION 'Kelas tidak ditemukan.' USING ERRCODE = 'P0002';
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

  SELECT c2.mata_kuliah, c2.kelas
  INTO v_conflict
  FROM public.class_assistants ca
  JOIN public.classes c2 ON c2.id = ca.class_id
  WHERE ca.user_id = p_user_id
    AND c2.semester_id = v_cls.semester_id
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

  IF v_conflict_list IS NOT NULL THEN
    IF v_confirm_flag = '' THEN
      RAISE EXCEPTION '[OVERRIDE_REQUIRED]Bentrok kuliah: %. Konfirmasi jika tetap ingin mengambil kelas ini.',
        v_conflict_list
        USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.class_assistants (class_id, user_id, conflict_reason)
    VALUES (p_class_id, p_user_id, '');

    INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
    VALUES (
      p_user_id, v_user.nama, v_user.role, 'Pilih Jadwal',
      left('Bentrok kuliah: ' || v_conflict_list, 200),
      left(v_cls.mata_kuliah || ' Kelas ' || v_cls.kelas || ' (dikonfirmasi)', 200)
    );

    RETURN p_class_id;
  END IF;

  INSERT INTO public.class_assistants (class_id, user_id, conflict_reason)
  VALUES (p_class_id, p_user_id, '');

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_user_id, v_user.nama, v_user.role, 'Pilih Jadwal',
    '—',
    left(v_cls.mata_kuliah || ' Kelas ' || v_cls.kelas, 200)
  );

  RETURN p_class_id;
END;
$function$;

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
BEGIN
  SELECT semester_id INTO v_semester_id FROM public.classes WHERE id = p_class_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kelas tidak ditemukan.' USING ERRCODE = 'P0002';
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
    RAISE EXCEPTION 'Kelas tidak ditemukan.' USING ERRCODE = 'P0002';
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

  SELECT c2.mata_kuliah, c2.kelas
  INTO v_conflict
  FROM public.class_assistants ca
  JOIN public.classes c2 ON c2.id = ca.class_id
  WHERE ca.user_id = p_user_id
    AND c2.semester_id = v_cls.semester_id
    AND c2.id <> p_class_id
    AND c2.hari = v_cls.hari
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
      || CASE WHEN v_conflict_list IS NOT NULL THEN ' (dikonfirmasi)' ELSE '' END,
      200
    )
  );

  IF NOT v_is_self THEN
    INSERT INTO public.notifications (target_user_id, target_role, title, message)
    VALUES (
      p_user_id,
      NULL,
      'Penugasan Kelas Praktikum',
      left(
        'Anda ditambahkan ke ' || v_cls.mata_kuliah || ' Kelas ' || v_cls.kelas
        || ' (' || v_cls.hari || ', ' || replace(v_cls.jam_mulai, ':', '.') || '–' || replace(v_cls.jam_selesai, ':', '.') || ' WIB).'
        || ' Jadwal tetap dapat disesuaikan sebelum disahkan.',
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
BEGIN
  SELECT semester_id INTO v_semester_id FROM public.classes WHERE id = p_class_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kelas tidak ditemukan.' USING ERRCODE = 'P0002';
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
    RAISE EXCEPTION 'Kelas tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  SELECT nama INTO v_target_name FROM public.users WHERE id = p_user_id;
  v_target_name := COALESCE(v_target_name, 'Asisten');

  DELETE FROM public.class_assistants
  WHERE class_id = p_class_id AND user_id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION '% tidak terdaftar di kelas tersebut.', v_target_name
      USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id,
    v_actor_name,
    v_actor_role,
    CASE WHEN v_is_self THEN 'Batal Jadwal' ELSE 'Keluarkan Asisten' END,
    left(
      CASE WHEN v_is_self THEN v_cls.mata_kuliah || ' Kelas ' || v_cls.kelas
           ELSE v_target_name || ' · ' || v_cls.mata_kuliah || ' Kelas ' || v_cls.kelas
      END,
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
        || ' (' || v_cls.hari || ', ' || replace(v_cls.jam_mulai, ':', '.') || '–' || replace(v_cls.jam_selesai, ':', '.') || ' WIB)'
        || ' oleh Koordinator Lab.',
        200
      )
    );
  END IF;

  RETURN p_class_id;
END;
$function$;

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
    COUNT(*) FILTER (WHERE as_cnt < c.min_asisten)::integer
  INTO v_total_cls, v_under_min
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
    RAISE EXCEPTION '% kelas belum memenuhi kuota minimal asisten.', v_under_min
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

CREATE OR REPLACE FUNCTION public.revise_semester_schedules(
  p_semester_id uuid,
  p_catatan text,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_semester    public.semesters%ROWTYPE;
  v_prev_status text;
  v_cls_count   integer;
BEGIN
  SELECT * INTO v_semester FROM public.semesters WHERE id = p_semester_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Semester tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.semester_approvals (semester_id) VALUES (p_semester_id) ON CONFLICT DO NOTHING;

  SELECT status INTO v_prev_status
  FROM public.semester_approvals
  WHERE semester_id = p_semester_id
  FOR UPDATE;

  IF v_prev_status = 'Disahkan' THEN
    RAISE EXCEPTION 'Jadwal yang sudah disahkan tidak dapat dikembalikan untuk revisi.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COUNT(*)::integer INTO v_cls_count
  FROM public.classes
  WHERE semester_id = p_semester_id;

  IF v_cls_count = 0 THEN
    RAISE EXCEPTION 'Belum ada jadwal praktikum pada semester ini untuk direvisi.'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.semester_approvals
  SET status = 'Perlu Revisi',
      tanggal = NULL,
      catatan_revisi = p_catatan,
      disahkan_oleh = NULL,
      disahkan_oleh_user_id = NULL
  WHERE semester_id = p_semester_id;

  INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
  VALUES (
    p_actor_id, p_actor_name, p_actor_role, 'Revisi Daftar',
    left(v_semester.nama || ': ' || v_prev_status, 200),
    left(p_catatan, 200)
  );

  INSERT INTO public.notifications (target_user_id, target_role, title, message)
  VALUES (
    NULL, 'koordinator',
    left('Revisi Jadwal (' || v_semester.nama || ')', 80),
    left(p_catatan, 200)
  );

  RETURN jsonb_build_object(
    'status', 'Perlu Revisi',
    'tanggal', NULL,
    'catatanRevisi', p_catatan,
    'disahkanOleh', NULL
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.clear_semester_revision(
  p_semester_id uuid,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_semester    public.semesters%ROWTYPE;
  v_prev_status text;
  v_prev_note   text;
BEGIN
  SELECT * INTO v_semester FROM public.semesters WHERE id = p_semester_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Semester tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.semester_approvals (semester_id) VALUES (p_semester_id) ON CONFLICT DO NOTHING;

  SELECT status, COALESCE(catatan_revisi, '')
  INTO v_prev_status, v_prev_note
  FROM public.semester_approvals
  WHERE semester_id = p_semester_id
  FOR UPDATE;

  IF v_prev_status = 'Disahkan' THEN
    RAISE EXCEPTION 'Jadwal semester ini sudah disahkan dan terkunci.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_prev_status = 'Perlu Revisi' OR v_prev_note <> '' THEN
    UPDATE public.semester_approvals
    SET status = 'Menunggu Pengesahan',
        tanggal = NULL,
        catatan_revisi = '',
        disahkan_oleh = NULL,
        disahkan_oleh_user_id = NULL
    WHERE semester_id = p_semester_id;

    INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
    VALUES (
      p_actor_id, p_actor_name, p_actor_role, 'Batalkan Revisi',
      left(v_semester.nama || ': ' || COALESCE(NULLIF(v_prev_note, ''), v_prev_status), 200),
      'Menunggu Pengesahan'
    );

    INSERT INTO public.notifications (target_user_id, target_role, title, message)
    VALUES (
      NULL, 'koordinator',
      left('Revisi Dibatalkan (' || v_semester.nama || ')', 80),
      'Catatan revisi jadwal telah dibatalkan oleh Kepala Lab.'
    );
  END IF;

  RETURN jsonb_build_object(
    'status', 'Menunggu Pengesahan',
    'tanggal', NULL,
    'catatanRevisi', '',
    'disahkanOleh', NULL
  );
END;
$function$;

DROP FUNCTION IF EXISTS public.approve_period_schedules(uuid, uuid, text, text, text);
DROP FUNCTION IF EXISTS public.revise_period_schedules(uuid, text, uuid, text, text);
DROP FUNCTION IF EXISTS public.clear_period_revision(uuid, uuid, text, text);

-- ---------------------------------------------------------------------------
-- 7. Privileges: service_role-only EXECUTE pada semua fungsi baru / diperbarui
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.guard_finalized_period_immutable() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_finalized_period_immutable() TO service_role;

REVOKE ALL ON FUNCTION public.guard_approved_application_update() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_approved_application_update() TO service_role;

REVOKE ALL ON FUNCTION public.guard_approved_upgrading() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_approved_upgrading() TO service_role;

REVOKE ALL ON FUNCTION public.guard_approved_period_criteria() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_approved_period_criteria() TO service_role;

REVOKE ALL ON FUNCTION public.guard_approved_application_score() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_approved_application_score() TO service_role;

REVOKE ALL ON FUNCTION public.guard_approved_class() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_approved_class() TO service_role;

REVOKE ALL ON FUNCTION public.guard_approved_class_assistant() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_approved_class_assistant() TO service_role;

REVOKE ALL ON FUNCTION public.save_period_atomic(uuid, text, text, date, date, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_period_atomic(uuid, text, text, date, date, text, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.extend_period_atomic(uuid, date, boolean, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.extend_period_atomic(uuid, date, boolean, text, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.finalize_period_atomic(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_period_atomic(uuid, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.approve_pending_user_atomic(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_pending_user_atomic(uuid, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.register_public_applicant(text, text, text, text, text, uuid, jsonb, text, text, integer, text, text, text, integer, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_public_applicant(text, text, text, text, text, uuid, jsonb, text, text, integer, text, text, text, integer, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.submit_reapply_application(uuid, text, uuid, jsonb, text, text, integer, text, text, text, integer, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_reapply_application(uuid, text, uuid, jsonb, text, text, integer, text, text, text, integer, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.announce_period_results(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.announce_period_results(uuid, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.save_period_criteria_atomic(uuid, jsonb, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_period_criteria_atomic(uuid, jsonb, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.save_semester_atomic(uuid, text, date, date, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_semester_atomic(uuid, text, date, date, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.save_class_atomic(uuid, uuid, text, text, text, text, text, text, text, smallint, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_class_atomic(uuid, uuid, text, text, text, text, text, text, text, smallint, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.select_teaching_schedule(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.select_teaching_schedule(uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.assign_class_assistant(uuid, uuid, boolean, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_class_assistant(uuid, uuid, boolean, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.remove_class_assistant(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_class_assistant(uuid, uuid, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.approve_semester_schedules(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_semester_schedules(uuid, uuid, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.revise_semester_schedules(uuid, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revise_semester_schedules(uuid, text, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.clear_semester_revision(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_semester_revision(uuid, uuid, text, text) TO service_role;
