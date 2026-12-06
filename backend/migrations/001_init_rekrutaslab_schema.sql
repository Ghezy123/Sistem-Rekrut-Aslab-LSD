-- ============================================================================
-- Migration 001: RekrutAslab 3NF PostgreSQL Schema, Constraints, Indexes,
-- Row-Level Security (Default Deny Direct PostgREST), & Private Storage Bucket
-- ============================================================================
-- Architecture: Single-lab recruitment & practicum schedule system
--               (Laboratory of System Development — BR-12).
-- Security:     All direct client access via anon/authenticated is REVOKED
--               and RLS is enabled on every public table without permissive
--               policies. The Supabase Edge Function REST API accesses tables
--               exclusively via server-side service_role / secret key.
-- ============================================================================

-- Ensure pgcrypto is installed in the non-exposed `extensions` schema
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- Shared updated_at trigger function (hardened search_path)
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_updated_at() TO service_role;

-- ----------------------------------------------------------------------------
-- 1. periods — Open Recruitment periods (at most 1 'Dibuka' at a time)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.periods (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nama                 text NOT NULL CHECK (char_length(btrim(nama)) BETWEEN 1 AND 60),
  label                text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 90),
  tanggal_mulai        date NOT NULL,
  tanggal_tutup        date NOT NULL,
  tanggal_tutup_awal   date,
  extended_count       integer NOT NULL DEFAULT 0 CHECK (extended_count >= 0),
  catatan_perpanjangan text NOT NULL DEFAULT '' CHECK (char_length(catatan_perpanjangan) <= 160),
  status               text NOT NULL CHECK (status IN ('Dibuka', 'Ditutup')),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT periods_date_order_chk CHECK (tanggal_mulai <= tanggal_tutup)
);

CREATE UNIQUE INDEX IF NOT EXISTS periods_nama_lower_uidx
  ON public.periods (lower(nama));

-- DB-enforced single open period invariant
CREATE UNIQUE INDEX IF NOT EXISTS periods_single_open_uidx
  ON public.periods ((1))
  WHERE status = 'Dibuka';

CREATE INDEX IF NOT EXISTS periods_created_at_idx
  ON public.periods (created_at DESC);

CREATE OR REPLACE TRIGGER trg_periods_updated_at
  BEFORE UPDATE ON public.periods
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. users — System actors (A1 Mahasiswa, A2 Koordinator, A3 Kepala Lab, A4 Admin)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.users (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nim_nip           text NOT NULL CHECK (nim_nip ~ '^[A-Za-z0-9]{4,24}$'),
  nama              text NOT NULL CHECK (char_length(btrim(nama)) BETWEEN 1 AND 80),
  email             text NOT NULL CHECK (
    char_length(email) <= 100
    AND email = lower(email)
    AND email ~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'
  ),
  role              text NOT NULL CHECK (role IN ('mahasiswa', 'koordinator', 'kepala', 'admin')),
  status            text NOT NULL DEFAULT 'Aktif' CHECK (status IN ('Aktif', 'Pending')),
  password_salt     text NOT NULL CHECK (char_length(password_salt) >= 16),
  password_hash     text NOT NULL CHECK (char_length(password_hash) >= 32),
  pending_period_id uuid REFERENCES public.periods(id) ON DELETE SET NULL,
  tanggal_daftar    text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS users_nim_nip_lower_uidx
  ON public.users (lower(nim_nip));

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_uidx
  ON public.users (lower(email));

CREATE INDEX IF NOT EXISTS users_pending_period_idx
  ON public.users (pending_period_id)
  WHERE pending_period_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS users_role_status_idx
  ON public.users (role, status);

CREATE OR REPLACE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. user_sessions — Server-side revocable CSPRNG bearer sessions (SHA-256 hash)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_sessions (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  user_id    uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS user_sessions_user_idx
  ON public.user_sessions (user_id);

CREATE INDEX IF NOT EXISTS user_sessions_expires_idx
  ON public.user_sessions (expires_at);

-- ----------------------------------------------------------------------------
-- 4. period_approvals — Per-period schedule approval state (FR-10, BR-01)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.period_approvals (
  periode_id            uuid PRIMARY KEY REFERENCES public.periods(id) ON DELETE CASCADE,
  status                text NOT NULL DEFAULT 'Menunggu Pengesahan'
                          CHECK (status IN ('Menunggu Pengesahan', 'Perlu Revisi', 'Disahkan')),
  tanggal               text,
  catatan_revisi        text NOT NULL DEFAULT '' CHECK (char_length(catatan_revisi) <= 240),
  disahkan_oleh         text,
  disahkan_oleh_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS period_approvals_actor_idx
  ON public.period_approvals (disahkan_oleh_user_id)
  WHERE disahkan_oleh_user_id IS NOT NULL;

CREATE OR REPLACE TRIGGER trg_period_approvals_updated_at
  BEFORE UPDATE ON public.period_approvals
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. honorarium_configs — Per-period honorarium tariff settings (FR-11, BR-10)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.honorarium_configs (
  periode_id             uuid PRIMARY KEY REFERENCES public.periods(id) ON DELETE CASCADE,
  tarif_per_jam          integer NOT NULL DEFAULT 50000 CHECK (tarif_per_jam BETWEEN 1 AND 10000000),
  pertemuan_per_semester smallint NOT NULL DEFAULT 16 CHECK (pertemuan_per_semester BETWEEN 1 AND 32),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE TRIGGER trg_honorarium_configs_updated_at
  BEFORE UPDATE ON public.honorarium_configs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. classes — Practicum classes scoped per period (FR-13, BR-01: min 6..50)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.classes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  periode_id  uuid NOT NULL REFERENCES public.periods(id) ON DELETE RESTRICT,
  kode_mk     text NOT NULL DEFAULT '' CHECK (char_length(kode_mk) <= 16),
  mata_kuliah text NOT NULL CHECK (char_length(btrim(mata_kuliah)) BETWEEN 1 AND 80),
  kelas       text NOT NULL CHECK (char_length(btrim(kelas)) BETWEEN 1 AND 10),
  hari        text NOT NULL CHECK (hari IN ('Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu')),
  jam_mulai   text NOT NULL CHECK (jam_mulai ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  jam_selesai text NOT NULL CHECK (jam_selesai ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  lokasi      text NOT NULL DEFAULT 'Lab System Development' CHECK (char_length(btrim(lokasi)) BETWEEN 1 AND 50),
  min_asisten smallint NOT NULL DEFAULT 6 CHECK (min_asisten BETWEEN 6 AND 50),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT classes_time_order_chk CHECK (jam_mulai < jam_selesai)
);

CREATE UNIQUE INDEX IF NOT EXISTS classes_period_mk_kelas_uidx
  ON public.classes (periode_id, lower(mata_kuliah), lower(kelas));

CREATE INDEX IF NOT EXISTS classes_periode_idx
  ON public.classes (periode_id, hari, jam_mulai);

CREATE OR REPLACE TRIGGER trg_classes_updated_at
  BEFORE UPDATE ON public.classes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 7. applications — Student OR applications (3NF: identity from users JOIN)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.applications (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  periode_id             uuid NOT NULL REFERENCES public.periods(id) ON DELETE RESTRICT,
  status_berkas          text NOT NULL DEFAULT 'Menunggu Verifikasi'
                           CHECK (status_berkas IN ('Menunggu Verifikasi', 'Terverifikasi', 'Tidak Lolos')),
  catatan_berkas         text NOT NULL DEFAULT '' CHECK (char_length(catatan_berkas) <= 200),
  cv_storage_path        text NOT NULL,
  cv_file_name           text NOT NULL CHECK (char_length(cv_file_name) <= 120),
  cv_file_size           integer NOT NULL CHECK (cv_file_size BETWEEN 8 AND 5242880),
  cv_size_label          text NOT NULL,
  cv_uploaded_at         timestamptz NOT NULL DEFAULT now(),
  transkrip_storage_path text NOT NULL,
  transkrip_file_name    text NOT NULL CHECK (char_length(transkrip_file_name) <= 120),
  transkrip_file_size    integer NOT NULL CHECK (transkrip_file_size BETWEEN 8 AND 5242880),
  transkrip_size_label   text NOT NULL,
  transkrip_uploaded_at  timestamptz NOT NULL DEFAULT now(),
  wawancara              jsonb,
  upgrading              jsonb,
  nilai_wawancara        smallint CHECK (nilai_wawancara IS NULL OR nilai_wawancara BETWEEN 0 AND 100),
  nilai_latihan          smallint CHECK (nilai_latihan IS NULL OR nilai_latihan BETWEEN 0 AND 100),
  nilai_tb               smallint CHECK (nilai_tb IS NULL OR nilai_tb BETWEEN 0 AND 100),
  status_kelulusan       text NOT NULL DEFAULT '' CHECK (status_kelulusan IN ('', 'Lulus', 'Tidak Lulus')),
  last_announced_status  text NOT NULL DEFAULT '' CHECK (last_announced_status IN ('', 'Lulus', 'Tidak Lulus')),
  diumumkan              boolean NOT NULL DEFAULT false,
  tanggal_daftar         text NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT applications_user_period_uniq UNIQUE (user_id, periode_id)
);

CREATE INDEX IF NOT EXISTS applications_periode_created_idx
  ON public.applications (periode_id, created_at DESC);

CREATE INDEX IF NOT EXISTS applications_user_created_idx
  ON public.applications (user_id, created_at DESC);

CREATE OR REPLACE TRIGGER trg_applications_updated_at
  BEFORE UPDATE ON public.applications
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 8. student_schedules — Student lecture schedules per application (3NF)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.student_schedules (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.applications(id) ON DELETE CASCADE,
  mata_kuliah    text NOT NULL CHECK (char_length(btrim(mata_kuliah)) BETWEEN 1 AND 80),
  hari           text NOT NULL CHECK (hari IN ('Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu')),
  jam_mulai      text NOT NULL CHECK (jam_mulai ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  jam_selesai    text NOT NULL CHECK (jam_selesai ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  CONSTRAINT student_schedules_time_order_chk CHECK (jam_mulai < jam_selesai)
);

CREATE INDEX IF NOT EXISTS student_schedules_app_idx
  ON public.student_schedules (application_id, hari, jam_mulai);

-- ----------------------------------------------------------------------------
-- 9. class_assistants — Assigned practicum assistants per class (3NF junction)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.class_assistants (
  class_id    uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (class_id, user_id)
);

CREATE INDEX IF NOT EXISTS class_assistants_user_idx
  ON public.class_assistants (user_id);

-- ----------------------------------------------------------------------------
-- 10. notifications & notification_reads — Per-user read state (FR-17)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notifications (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  target_role    text CHECK (
    target_role IS NULL OR target_role IN ('mahasiswa', 'koordinator', 'kepala', 'admin')
  ),
  title          text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 80),
  message        text NOT NULL CHECK (char_length(btrim(message)) BETWEEN 1 AND 200),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notifications_target_chk CHECK (target_user_id IS NOT NULL OR target_role IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS notifications_target_user_idx
  ON public.notifications (target_user_id, created_at DESC)
  WHERE target_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS notifications_target_role_idx
  ON public.notifications (target_role, created_at DESC)
  WHERE target_role IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.notification_reads (
  notification_id uuid NOT NULL REFERENCES public.notifications(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  read_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, user_id)
);

CREATE INDEX IF NOT EXISTS notification_reads_user_idx
  ON public.notification_reads (user_id);

-- ----------------------------------------------------------------------------
-- 11. audit_logs — Immutable activity trail (NFR-06)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  actor_name    text NOT NULL CHECK (char_length(actor_name) <= 80),
  actor_role    text NOT NULL CHECK (char_length(actor_role) <= 24),
  action        text NOT NULL CHECK (char_length(action) <= 80),
  old_value     text NOT NULL DEFAULT '—' CHECK (char_length(old_value) <= 200),
  new_value     text NOT NULL DEFAULT '—' CHECK (char_length(new_value) <= 200),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_logs_created_idx
  ON public.audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS audit_logs_actor_idx
  ON public.audit_logs (actor_user_id)
  WHERE actor_user_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 12. rate_limits — Persistent distributed rate limiter (login & register)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rate_limits (
  rate_key        text PRIMARY KEY,
  hit_count       integer NOT NULL DEFAULT 1 CHECK (hit_count >= 0),
  window_reset_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS rate_limits_reset_idx
  ON public.rate_limits (window_reset_at);

-- ----------------------------------------------------------------------------
-- 13. Row-Level Security & Defense-in-Depth Table Privileges
--     Default deny ALL direct PostgREST access for anon & authenticated roles.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  t text;
  tbls text[] := ARRAY[
    'periods',
    'users',
    'user_sessions',
    'period_approvals',
    'honorarium_configs',
    'classes',
    'applications',
    'student_schedules',
    'class_assistants',
    'notifications',
    'notification_reads',
    'audit_logs',
    'rate_limits'
  ];
BEGIN
  FOREACH t IN ARRAY tbls LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated;', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role;', t);
  END LOOP;
END;
$$;

-- ----------------------------------------------------------------------------
-- 14. Private Supabase Storage bucket for authentic PDF uploads (max 5 MB)
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'berkas-pdf',
  'berkas-pdf',
  false,
  5242880,
  ARRAY['application/pdf']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 5242880,
    allowed_mime_types = ARRAY['application/pdf'];
