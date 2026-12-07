-- ============================================================================
-- Migration 008: Confirm class-schedule conflict without mandatory reason
-- - Double-booked practicum teaching (2 classes same time) stays HARD-BLOCKED
-- - Practicum vs personal class schedule prompts 1-click confirmation (no reason required)
-- - Conflict detail is still recorded silently in public.audit_logs
-- - Clears display clutter (no conflict_reason saved, no Koordinator override spam)
-- ============================================================================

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
  v_confirm_flag   text := left(btrim(COALESCE(p_override_reason, '')), 200);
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

  -- CONFIRMABLE WARNING: Personal class schedule overlap (user_schedules, fallback student_schedules)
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
$$;

REVOKE ALL ON FUNCTION public.select_teaching_schedule(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.select_teaching_schedule(uuid, uuid, text) TO service_role;
