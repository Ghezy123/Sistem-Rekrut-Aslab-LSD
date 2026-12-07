-- ============================================================================
-- Migration 011: Prevent creating a new recruitment period while another
-- period is still unfinished (not yet 'Disahkan' by Kepala Lab)
-- - Single-lab invariant: 1 active cycle from registration through approval
-- - Prevents student active-period resolution from jumping to an empty period
--   while interviews/upgrading/scheduling are still running on the current one
-- - If a period was created by mistake and still empty (0 applicants, 0 classes),
--   Koordinator can delete it first before creating a new one
-- ============================================================================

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
  v_unfinished  text;
  v_id          uuid;
  v_reset_ext   boolean := false;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(7741001);

  -- Auto-close any expired open period first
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
      SELECT p.nama INTO v_unfinished
      FROM public.periods p
      WHERE p.status = 'Dibuka' AND p.id <> p_id
      LIMIT 1;
      IF FOUND THEN
        RAISE EXCEPTION 'Periode % masih dibuka. Tutup periode tersebut terlebih dahulu.', v_unfinished
          USING ERRCODE = 'P0001';
      END IF;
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

  -- Block creating a new period while any existing period is not yet approved ('Disahkan')
  SELECT p.nama INTO v_unfinished
  FROM public.periods p
  LEFT JOIN public.period_approvals pa ON pa.periode_id = p.id
  WHERE COALESCE(pa.status, 'Menunggu Pengesahan') <> 'Disahkan'
  ORDER BY p.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'Periode % masih berjalan dan belum disahkan Kepala Lab. Selesaikan atau hapus periode tersebut sebelum membuat periode baru.',
      v_unfinished
      USING ERRCODE = 'P0001';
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

REVOKE ALL ON FUNCTION public.save_period_atomic(uuid, text, text, date, date, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_period_atomic(uuid, text, text, date, date, text, uuid, text, text) TO service_role;
