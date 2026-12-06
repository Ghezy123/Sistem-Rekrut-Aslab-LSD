-- ============================================================================
-- Migration 003: DB-Level Approved-Period Immutability Triggers
-- ============================================================================
-- Guarantees that even under concurrent DELETE vs approve_period_schedules,
-- neither class rows nor assistant assignments can be removed once a period
-- is marked 'Disahkan' (takes FOR SHARE lock on period_approvals).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.guard_approved_class()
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
    RAISE EXCEPTION 'Kelas tidak dapat dihapus setelah jadwal periode ini disahkan.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_approved_class() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_approved_class() TO service_role;

CREATE OR REPLACE TRIGGER trg_guard_approved_class_assistant
  BEFORE DELETE ON public.class_assistants
  FOR EACH ROW EXECUTE FUNCTION public.guard_approved_class_assistant();

CREATE OR REPLACE TRIGGER trg_guard_approved_class
  BEFORE DELETE ON public.classes
  FOR EACH ROW EXECUTE FUNCTION public.guard_approved_class();
