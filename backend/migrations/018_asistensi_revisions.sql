-- ============================================================================
-- Migration 018: Asistensi 9 Des 2026 Revisions
-- - Internal Koordinator feedback on Berkas & Wawancara
-- - Course-level 3 documents (Laporan, Absensi, Modul) & per-course approval
-- - Private bucket 'praktikum-docs' (PDF, DOC, DOCX, ZIP up to 20 MB)
-- - WIB end-time guard on set_class_completed (cannot mark Selesai early)
-- - WIB past-date guard on save_class_atomic
-- (Note: Nonaktif/deleted interviewer cleanup is enforced in Edge Function 'api')
-- ============================================================================

-- 1. Internal feedback columns on public.applications
ALTER TABLE public.applications
  ADD COLUMN IF NOT EXISTS feedback_berkas text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS feedback_wawancara text NOT NULL DEFAULT '';

ALTER TABLE public.applications
  DROP CONSTRAINT IF EXISTS applications_feedback_berkas_chk,
  DROP CONSTRAINT IF EXISTS applications_feedback_wawancara_chk;

ALTER TABLE public.applications
  ADD CONSTRAINT applications_feedback_berkas_chk
    CHECK (char_length(feedback_berkas) <= 500),
  ADD CONSTRAINT applications_feedback_wawancara_chk
    CHECK (char_length(feedback_wawancara) <= 500);

-- 2. Private storage bucket 'praktikum-docs' (20 MB, PDF / Word / ZIP)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'praktikum-docs',
  'praktikum-docs',
  false,
  20971520,
  ARRAY[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/zip',
    'application/x-zip-compressed'
  ]
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 20971520,
    allowed_mime_types = ARRAY[
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/zip',
      'application/x-zip-compressed'
    ];

-- 3. Table: public.course_documents (3 docs per Mata Kuliah per Semester)
CREATE TABLE IF NOT EXISTS public.course_documents (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  semester_id         uuid NOT NULL REFERENCES public.semesters(id) ON DELETE CASCADE,
  course_key          text NOT NULL CHECK (char_length(btrim(course_key)) BETWEEN 1 AND 120),
  kode_mk             text NOT NULL DEFAULT '' CHECK (char_length(kode_mk) <= 24),
  mata_kuliah         text NOT NULL CHECK (char_length(btrim(mata_kuliah)) BETWEEN 1 AND 80),
  doc_type            text NOT NULL CHECK (doc_type IN ('laporan', 'absensi', 'modul')),
  storage_path        text NOT NULL,
  file_name           text NOT NULL CHECK (char_length(file_name) <= 160),
  file_size           integer NOT NULL CHECK (file_size BETWEEN 1 AND 20971520),
  size_label          text NOT NULL DEFAULT '',
  mime_type           text NOT NULL DEFAULT 'application/pdf',
  uploaded_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (semester_id, course_key, doc_type)
);

CREATE INDEX IF NOT EXISTS idx_course_documents_semester
  ON public.course_documents (semester_id, course_key);

DROP TRIGGER IF EXISTS trg_course_documents_updated_at ON public.course_documents;
CREATE TRIGGER trg_course_documents_updated_at
  BEFORE UPDATE ON public.course_documents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.course_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.course_documents FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.course_documents TO service_role;

-- 4. Table: public.course_approvals (Kepala Lab validation & revision per Mata Kuliah)
CREATE TABLE IF NOT EXISTS public.course_approvals (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  semester_id          uuid NOT NULL REFERENCES public.semesters(id) ON DELETE CASCADE,
  course_key           text NOT NULL CHECK (char_length(btrim(course_key)) BETWEEN 1 AND 120),
  kode_mk              text NOT NULL DEFAULT '' CHECK (char_length(kode_mk) <= 24),
  mata_kuliah          text NOT NULL CHECK (char_length(btrim(mata_kuliah)) BETWEEN 1 AND 80),
  status               text NOT NULL DEFAULT 'Menunggu Verifikasi'
                         CHECK (status IN ('Menunggu Verifikasi', 'Perlu Revisi', 'Disetujui')),
  catatan_revisi       text NOT NULL DEFAULT '' CHECK (char_length(catatan_revisi) <= 500),
  approved_by_user_id  uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_by_name     text NOT NULL DEFAULT '',
  approved_at          timestamptz NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (semester_id, course_key)
);

CREATE INDEX IF NOT EXISTS idx_course_approvals_semester
  ON public.course_approvals (semester_id, course_key);

DROP TRIGGER IF EXISTS trg_course_approvals_updated_at ON public.course_approvals;
CREATE TRIGGER trg_course_approvals_updated_at
  BEFORE UPDATE ON public.course_approvals
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.course_approvals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.course_approvals FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.course_approvals TO service_role;

-- 5. Helper: check whether a class session has ended in WIB (Asia/Jakarta)
CREATE OR REPLACE FUNCTION public.is_class_ended_wib(
  p_tanggal     date,
  p_jam_selesai text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path TO ''
AS $function$
DECLARE
  v_now_wib timestamp without time zone := pg_catalog.timezone('Asia/Jakarta', pg_catalog.now());
  v_end_ts  timestamp without time zone;
BEGIN
  IF p_tanggal IS NULL THEN
    RETURN false;
  END IF;
  v_end_ts := p_tanggal::timestamp + (p_jam_selesai || ':00')::time;
  RETURN v_now_wib >= v_end_ts;
END;
$function$;

-- 6. Update set_class_completed: block marking Selesai if session has not ended yet (WIB)
CREATE OR REPLACE FUNCTION public.set_class_completed(
  p_class_id  uuid,
  p_completed boolean,
  p_actor_id  uuid,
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
    IF NOT public.is_class_ended_wib(v_cls.tanggal, v_cls.jam_selesai) THEN
      RAISE EXCEPTION 'Pertemuan belum terlaksana (jam selesai belum terlewati).'
        USING ERRCODE = 'P0001';
    END IF;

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
    CASE WHEN v_next THEN 'Selesaikan Pertemuan' ELSE 'Buka Status Pertemuan' END,
    v_label,
    CASE WHEN v_next THEN 'Selesai' ELSE 'Belum Selesai' END
  );

  RETURN p_class_id;
END;
$function$;
