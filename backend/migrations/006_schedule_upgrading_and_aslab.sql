-- ============================================================================
-- Migration 006: Personal Active Class Schedules, Mass Period Upgrading,
-- Multi-Interviewer & Conflict Override Support, Option A Aslab Continuation,
-- and UNAND Mahasiswa Identity Constraints (non-destructive online migration).
-- ============================================================================
-- Note: Expanding users_status_check to allow 'Nonaktif' is isolated in
--       007_users_status_nonaktif.sql because it requires DROP CONSTRAINT.
-- ============================================================================

-- 1. Extend public.users with direct-aslab flag & schedule change metadata
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS is_direct_aslab boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS schedules_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS schedules_change_reason text NOT NULL DEFAULT '';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_schedules_change_reason_chk'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_schedules_change_reason_chk
      CHECK (char_length(schedules_change_reason) <= 200);
  END IF;
END;
$$;

-- 2. Extend public.class_assistants with optional conflict override reason
ALTER TABLE public.class_assistants
  ADD COLUMN IF NOT EXISTS conflict_reason text NOT NULL DEFAULT '';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'class_assistants_conflict_reason_chk'
      AND conrelid = 'public.class_assistants'::regclass
  ) THEN
    ALTER TABLE public.class_assistants
      ADD CONSTRAINT class_assistants_conflict_reason_chk
      CHECK (char_length(conflict_reason) <= 200);
  END IF;
END;
$$;

-- 3. Extend public.applications with immutable initial schedule snapshot (anti-cheat)
ALTER TABLE public.applications
  ADD COLUMN IF NOT EXISTS initial_schedules jsonb NOT NULL DEFAULT '[]'::jsonb;

-- 4. New table: public.user_schedules (active personal class schedule for mahasiswa & koordinator)
CREATE TABLE IF NOT EXISTS public.user_schedules (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  mata_kuliah  text NOT NULL CHECK (char_length(btrim(mata_kuliah)) BETWEEN 1 AND 80),
  hari         text NOT NULL CHECK (hari IN ('Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu')),
  jam_mulai    text NOT NULL CHECK (jam_mulai ~ '^([01]\d|2[0-3]):([0-5]\d)$'),
  jam_selesai  text NOT NULL CHECK (jam_selesai ~ '^([01]\d|2[0-3]):([0-5]\d)$'),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_schedules_time_order_chk CHECK (jam_mulai < jam_selesai)
);

CREATE INDEX IF NOT EXISTS user_schedules_user_day_idx
  ON public.user_schedules (user_id, hari, jam_mulai);

CREATE OR REPLACE TRIGGER trg_user_schedules_updated_at
  BEFORE UPDATE ON public.user_schedules
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.user_schedules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.user_schedules FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.user_schedules TO service_role;

-- 5. New table: public.period_upgrading_schedules (mass/batch upgrading sessions per period)
CREATE TABLE IF NOT EXISTS public.period_upgrading_schedules (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  periode_id      uuid NOT NULL REFERENCES public.periods(id) ON DELETE CASCADE,
  judul           text NOT NULL DEFAULT 'Upgrading & Magang'
                  CHECK (char_length(btrim(judul)) BETWEEN 1 AND 80),
  tanggal         date NOT NULL,
  jam_mulai       text NOT NULL CHECK (jam_mulai ~ '^([01]\d|2[0-3]):([0-5]\d)$'),
  jam_selesai     text NOT NULL CHECK (jam_selesai ~ '^([01]\d|2[0-3]):([0-5]\d)$'),
  ruang           text NOT NULL DEFAULT 'Lab System Development'
                  CHECK (char_length(btrim(ruang)) BETWEEN 1 AND 50),
  catatan         text NOT NULL DEFAULT '' CHECK (char_length(catatan) <= 200),
  override_reason text NOT NULL DEFAULT '' CHECK (char_length(override_reason) <= 200),
  created_by      uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT period_upgrading_time_order_chk CHECK (jam_mulai < jam_selesai)
);

CREATE INDEX IF NOT EXISTS period_upgrading_period_date_idx
  ON public.period_upgrading_schedules (periode_id, tanggal, jam_mulai);

CREATE INDEX IF NOT EXISTS period_upgrading_created_by_idx
  ON public.period_upgrading_schedules (created_by)
  WHERE created_by IS NOT NULL;

CREATE OR REPLACE TRIGGER trg_period_upgrading_updated_at
  BEFORE UPDATE ON public.period_upgrading_schedules
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.guard_approved_upgrading()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_pid uuid := COALESCE(NEW.periode_id, OLD.periode_id);
BEGIN
  PERFORM 1 FROM public.period_approvals WHERE periode_id = v_pid FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.period_approvals
    WHERE periode_id = v_pid AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Jadwal upgrading terkunci setelah jadwal periode ini disahkan Kepala Lab.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE OR REPLACE TRIGGER trg_guard_approved_upgrading
  BEFORE INSERT OR UPDATE OR DELETE ON public.period_upgrading_schedules
  FOR EACH ROW EXECUTE FUNCTION public.guard_approved_upgrading();

ALTER TABLE public.period_upgrading_schedules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.period_upgrading_schedules FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.period_upgrading_schedules TO service_role;

-- 6. Safe backfill for any existing applications / student_schedules
UPDATE public.applications a
SET initial_schedules = COALESCE(
  (
    SELECT jsonb_agg(
      jsonb_build_object(
        'mataKuliah', ss.mata_kuliah,
        'hari', ss.hari,
        'jamMulai', ss.jam_mulai,
        'jamSelesai', ss.jam_selesai
      )
      ORDER BY ss.hari, ss.jam_mulai
    )
    FROM public.student_schedules ss
    WHERE ss.application_id = a.id
  ),
  '[]'::jsonb
)
WHERE a.initial_schedules = '[]'::jsonb
  AND EXISTS (SELECT 1 FROM public.student_schedules ss WHERE ss.application_id = a.id);

INSERT INTO public.user_schedules (user_id, mata_kuliah, hari, jam_mulai, jam_selesai)
SELECT latest.user_id, ss.mata_kuliah, ss.hari, ss.jam_mulai, ss.jam_selesai
FROM (
  SELECT DISTINCT ON (a.user_id) a.id AS app_id, a.user_id
  FROM public.applications a
  ORDER BY a.user_id, a.created_at DESC
) latest
JOIN public.student_schedules ss ON ss.application_id = latest.app_id
WHERE NOT EXISTS (
  SELECT 1 FROM public.user_schedules us WHERE us.user_id = latest.user_id
);

-- 7. Helper function: Option A automatic Aslab eligibility across periods
CREATE OR REPLACE FUNCTION public.is_user_aslab(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = p_user_id
      AND u.status = 'Aktif'
      AND (
        u.role = 'koordinator'
        OR (
          u.role = 'mahasiswa'
          AND (
            u.is_direct_aslab = true
            OR EXISTS (
              SELECT 1
              FROM public.applications a
              WHERE a.user_id = u.id
                AND a.status_berkas = 'Terverifikasi'
                AND a.diumumkan = true
                AND a.status_kelulusan = 'Lulus'
            )
          )
        )
      )
  );
$$;

-- 8. Update register_public_applicant: capture immutable initial_schedules & seed user_schedules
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

  -- Seed personal active class schedule (new user has 0 rows; no DELETE needed)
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

-- 9. Update submit_reapply_application: store immutable initial_schedules
--    (Edge Function replaces user_schedules right after commit so DDL stays non-destructive)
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

-- 10. Update save_class_atomic: check live user_schedules (fallback student_schedules)
--     covering koordinator, direct aslab, and continuing aslab; keep teaching overlap hard-blocked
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
      -- Check teaching-vs-teaching hard block first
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

      -- Check active personal class schedule (user_schedules, fallback to student_schedules)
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
        FROM public.applications a
        JOIN public.student_schedules ss ON ss.application_id = a.id
        WHERE a.user_id = ca.user_id
          AND a.periode_id = v_period_id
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

-- 11. Atomic select_teaching_schedule with koordinator + Option A aslab + override reason
--     (3-arg overload has NO default so 2-arg forwarding wrapper stays unambiguous without DROP)
CREATE OR REPLACE FUNCTION public.select_teaching_schedule(
  p_class_id        uuid,
  p_user_id         uuid,
  p_override_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_period_id      uuid;
  v_cls            public.classes%ROWTYPE;
  v_user           public.users%ROWTYPE;
  v_eligible       boolean := false;
  v_conflict       record;
  v_has_live_sched boolean := false;
  v_conflict_list  text;
  v_clean_reason   text := left(btrim(COALESCE(p_override_reason, '')), 200);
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
  IF NOT FOUND OR v_user.role NOT IN ('mahasiswa', 'koordinator') THEN
    RAISE EXCEPTION 'Akses ditolak untuk peran Anda.' USING ERRCODE = '42501';
  END IF;

  -- Option A eligibility: koordinator always eligible; mahasiswa if direct admin-created OR ever passed OR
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

  -- HARD BLOCK (never overridable): 2 practicum classes at overlapping time (prevents double honorarium)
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

  -- OVERRIDABLE WITH REASON: Personal class schedule overlap (user_schedules, fallback student_schedules)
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
    FROM public.applications a
    JOIN public.student_schedules ss ON ss.application_id = a.id
    WHERE a.user_id = p_user_id
      AND a.periode_id = v_cls.periode_id
      AND ss.hari = v_cls.hari
      AND ss.jam_mulai < v_cls.jam_selesai
      AND v_cls.jam_mulai < ss.jam_selesai;
  END IF;

  IF v_conflict_list IS NOT NULL THEN
    IF char_length(v_clean_reason) < 5 THEN
      RAISE EXCEPTION '[OVERRIDE_REQUIRED]Bentrok jadwal kuliah: %. Masukkan alasan minimal 5 karakter jika tetap ingin mengambil kelas ini.',
        v_conflict_list
        USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.class_assistants (class_id, user_id, conflict_reason)
    VALUES (p_class_id, p_user_id, v_clean_reason);

    INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
    VALUES (
      p_user_id, v_user.nama, v_user.role, 'Pilih Jadwal (Override)',
      left('Bentrok: ' || v_conflict_list, 200),
      left(v_cls.mata_kuliah || ' Kelas ' || v_cls.kelas || ' — Alasan: ' || v_clean_reason, 200)
    );

    INSERT INTO public.notifications (target_user_id, target_role, title, message)
    VALUES (
      NULL,
      'koordinator',
      'Override Jadwal Mengajar',
      left(v_user.nama || ' mengambil ' || v_cls.mata_kuliah || ' ' || v_cls.kelas || ' meski bentrok kuliah. Alasan: ' || v_clean_reason, 200)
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
$$;

CREATE OR REPLACE FUNCTION public.select_teaching_schedule(
  p_class_id uuid,
  p_user_id  uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  RETURN public.select_teaching_schedule(p_class_id, p_user_id, '');
END;
$$;

-- 12. Restrict function execution strictly to service_role
REVOKE ALL ON FUNCTION public.guard_approved_upgrading() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_user_aslab(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.select_teaching_schedule(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.select_teaching_schedule(uuid, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.guard_approved_upgrading() TO service_role;
GRANT EXECUTE ON FUNCTION public.is_user_aslab(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.select_teaching_schedule(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.select_teaching_schedule(uuid, uuid) TO service_role;
