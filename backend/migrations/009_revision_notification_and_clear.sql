-- ============================================================================
-- Migration 009: Scope revision notifications to Koordinator only & allow
-- Kepala Lab to cancel/clear an active revision before schedule approval
-- ============================================================================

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

  -- Internal revision note: notify Koordinator Lab only (not mahasiswa/aslab)
  INSERT INTO public.notifications (target_user_id, target_role, title, message)
  VALUES (
    NULL, 'koordinator',
    left('Revisi Jadwal (' || v_period.nama || ')', 80),
    left(p_catatan, 200)
  );

  RETURN jsonb_build_object(
    'status', 'Perlu Revisi',
    'tanggal', NULL,
    'catatanRevisi', p_catatan,
    'disahkanOleh', NULL
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.clear_period_revision(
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
  v_period      public.periods%ROWTYPE;
  v_prev_status text;
  v_prev_note   text;
BEGIN
  SELECT * INTO v_period FROM public.periods WHERE id = p_periode_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Periode tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.period_approvals (periode_id) VALUES (p_periode_id) ON CONFLICT DO NOTHING;

  SELECT status, COALESCE(catatan_revisi, '')
  INTO v_prev_status, v_prev_note
  FROM public.period_approvals
  WHERE periode_id = p_periode_id
  FOR UPDATE;

  IF v_prev_status = 'Disahkan' THEN
    RAISE EXCEPTION 'Jadwal periode ini sudah disahkan dan terkunci.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_prev_status = 'Perlu Revisi' OR v_prev_note <> '' THEN
    UPDATE public.period_approvals
    SET status = 'Menunggu Pengesahan',
        tanggal = NULL,
        catatan_revisi = '',
        disahkan_oleh = NULL,
        disahkan_oleh_user_id = NULL
    WHERE periode_id = p_periode_id;

    INSERT INTO public.audit_logs (actor_user_id, actor_name, actor_role, action, old_value, new_value)
    VALUES (
      p_actor_id, p_actor_name, p_actor_role, 'Batalkan Revisi',
      left(v_period.nama || ': ' || COALESCE(NULLIF(v_prev_note, ''), v_prev_status), 200),
      'Menunggu Pengesahan'
    );

    INSERT INTO public.notifications (target_user_id, target_role, title, message)
    VALUES (
      NULL, 'koordinator',
      left('Revisi Dibatalkan (' || v_period.nama || ')', 80),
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
$$;

REVOKE ALL ON FUNCTION public.revise_period_schedules(uuid, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revise_period_schedules(uuid, text, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.clear_period_revision(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_period_revision(uuid, uuid, text, text) TO service_role;
