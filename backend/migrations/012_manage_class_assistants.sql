-- ============================================================================
-- Migration 012: Atomic RPCs for Koordinator to assign & remove assistants
-- in practicum classes (Opsi A — hybrid: Koordinator can plot/adjust roster,
-- assistants remain free to self-adjust until period status is 'Disahkan')
-- - Reuses exact advisory-lock ordering of select_teaching_schedule (no deadlock)
-- - Hard-blocks overlapping practicum classes in the same period
-- - Requires 1-click confirmation ([OVERRIDE_REQUIRED]) on KRS class overlap
-- - Logs true Koordinator actor in audit_logs & sends in-app notification
-- ============================================================================

CREATE OR REPLACE FUNCTION public.assign_class_assistant(
  p_class_id         uuid,
  p_user_id          uuid,
  p_confirm_conflict boolean,
  p_actor_id         uuid,
  p_actor_name       text,
  p_actor_role       text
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
  v_is_self        boolean := (p_actor_id IS NOT DISTINCT FROM p_user_id);
  v_actor_name     text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_name, '')), 80), ''), 'Koordinator Lab');
  v_actor_role     text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_role, '')), 24), ''), 'koordinator');
BEGIN
  SELECT periode_id INTO v_period_id FROM public.classes WHERE id = p_class_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kelas tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1 FROM public.periods WHERE id = v_period_id FOR SHARE;
  PERFORM 1 FROM public.period_approvals WHERE periode_id = v_period_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.period_approvals
    WHERE periode_id = v_period_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Jadwal periode ini sudah disahkan Kepala Lab dan terkunci.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Exact same lock hierarchy as select_teaching_schedule to prevent races & deadlocks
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

  -- Hard-block overlapping practicum classes in the same period (prevents double honorarium)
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
    RAISE EXCEPTION '% bentrok jadwal mengajar % Kelas %.',
      v_user.nama, v_conflict.mata_kuliah, v_conflict.kelas
      USING ERRCODE = 'P0001';
  END IF;

  -- Check live KRS schedule (user_schedules), fallback to period application snapshot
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
$$;

CREATE OR REPLACE FUNCTION public.remove_class_assistant(
  p_class_id   uuid,
  p_user_id    uuid,
  p_actor_id   uuid,
  p_actor_name text,
  p_actor_role text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_period_id   uuid;
  v_cls         public.classes%ROWTYPE;
  v_target_name text;
  v_is_self     boolean := (p_actor_id IS NOT DISTINCT FROM p_user_id);
  v_actor_name  text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_name, '')), 80), ''), 'Koordinator Lab');
  v_actor_role  text := COALESCE(NULLIF(left(btrim(COALESCE(p_actor_role, '')), 24), ''), 'koordinator');
BEGIN
  SELECT periode_id INTO v_period_id FROM public.classes WHERE id = p_class_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kelas tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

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
$$;

REVOKE ALL ON FUNCTION public.assign_class_assistant(uuid, uuid, boolean, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_class_assistant(uuid, uuid, boolean, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.remove_class_assistant(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_class_assistant(uuid, uuid, uuid, text, text) TO service_role;
