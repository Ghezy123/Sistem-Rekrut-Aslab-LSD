-- ============================================================================
-- Migration 013: Dynamic SPK (SAW) criteria & scores per recruitment period
-- - Adds 3NF tables: public.period_criteria & public.application_scores
-- - Default-deny RLS (service_role only, zero anon/authenticated direct grants)
-- - Backfills 3 default criteria (Wawancara 34%, Latihan 33%, Tugas Besar 33%)
--   and migrates all existing application scores with zero data loss
-- - Auto-seeds default criteria for every newly created recruitment period
-- - Locks criteria & scores once period_approvals.status = 'Disahkan'
-- - Atomic RPC save_period_criteria_atomic enforces sum(bobot) = 100%, 1..10
--   criteria, unique names, and preserves scores of kept criteria
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.period_criteria (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  periode_id   uuid NOT NULL REFERENCES public.periods(id) ON DELETE CASCADE,
  kode         text NOT NULL CHECK (kode ~ '^C[0-9]{1,2}$'),
  nama         text NOT NULL CHECK (char_length(btrim(nama)) BETWEEN 1 AND 50),
  tipe         text NOT NULL DEFAULT 'benefit' CHECK (tipe IN ('benefit', 'cost')),
  bobot        smallint NOT NULL CHECK (bobot BETWEEN 1 AND 100),
  nilai_maks   numeric(10,2) NOT NULL DEFAULT 100 CHECK (nilai_maks > 0 AND nilai_maks <= 100000),
  urutan       smallint NOT NULL DEFAULT 1 CHECK (urutan BETWEEN 1 AND 10),
  legacy_field text NULL CHECK (legacy_field IS NULL OR legacy_field IN ('nilaiWawancara', 'nilaiLatihan', 'nilaiTB')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_period_criteria_periode_kode UNIQUE (periode_id, kode)
);

CREATE INDEX IF NOT EXISTS idx_period_criteria_periode_urutan
  ON public.period_criteria (periode_id, urutan);

CREATE UNIQUE INDEX IF NOT EXISTS uq_period_criteria_periode_nama
  ON public.period_criteria (periode_id, lower(btrim(nama)));

CREATE TABLE IF NOT EXISTS public.application_scores (
  application_id uuid NOT NULL REFERENCES public.applications(id) ON DELETE CASCADE,
  criterion_id   uuid NOT NULL REFERENCES public.period_criteria(id) ON DELETE CASCADE,
  nilai          numeric(10,2) NOT NULL CHECK (nilai >= 0 AND nilai <= 100000),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (application_id, criterion_id)
);

CREATE INDEX IF NOT EXISTS idx_application_scores_criterion
  ON public.application_scores (criterion_id);

-- Default-deny RLS (matches all existing 15 tables)
ALTER TABLE public.period_criteria ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.application_scores ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.period_criteria FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.application_scores FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.period_criteria TO service_role;
GRANT ALL ON TABLE public.application_scores TO service_role;

-- Backfill 3 default criteria for every existing period that has none yet (total = 100%)
INSERT INTO public.period_criteria (periode_id, kode, nama, tipe, bobot, nilai_maks, urutan, legacy_field)
SELECT p.id, d.kode, d.nama, 'benefit', d.bobot, 100, d.urutan, d.legacy_field
FROM public.periods p
CROSS JOIN (
  VALUES
    ('C1', 'Wawancara',   34::smallint, 1::smallint, 'nilaiWawancara'),
    ('C2', 'Latihan',     33::smallint, 2::smallint, 'nilaiLatihan'),
    ('C3', 'Tugas Besar', 33::smallint, 3::smallint, 'nilaiTB')
) AS d(kode, nama, bobot, urutan, legacy_field)
WHERE NOT EXISTS (
  SELECT 1 FROM public.period_criteria pc WHERE pc.periode_id = p.id
)
ON CONFLICT DO NOTHING;

-- Backfill existing scores from legacy columns (zero data loss, idempotent)
INSERT INTO public.application_scores (application_id, criterion_id, nilai)
SELECT a.id, pc.id, a.nilai_wawancara::numeric(10,2)
FROM public.applications a
JOIN public.period_criteria pc
  ON pc.periode_id = a.periode_id AND pc.legacy_field = 'nilaiWawancara'
WHERE a.nilai_wawancara IS NOT NULL
ON CONFLICT (application_id, criterion_id) DO NOTHING;

INSERT INTO public.application_scores (application_id, criterion_id, nilai)
SELECT a.id, pc.id, a.nilai_latihan::numeric(10,2)
FROM public.applications a
JOIN public.period_criteria pc
  ON pc.periode_id = a.periode_id AND pc.legacy_field = 'nilaiLatihan'
WHERE a.nilai_latihan IS NOT NULL
ON CONFLICT (application_id, criterion_id) DO NOTHING;

INSERT INTO public.application_scores (application_id, criterion_id, nilai)
SELECT a.id, pc.id, a.nilai_tb::numeric(10,2)
FROM public.applications a
JOIN public.period_criteria pc
  ON pc.periode_id = a.periode_id AND pc.legacy_field = 'nilaiTB'
WHERE a.nilai_tb IS NOT NULL
ON CONFLICT (application_id, criterion_id) DO NOTHING;

-- Auto-seed default criteria whenever a new recruitment period is created
CREATE OR REPLACE FUNCTION public.seed_default_period_criteria()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.period_criteria (periode_id, kode, nama, tipe, bobot, nilai_maks, urutan, legacy_field)
  VALUES
    (NEW.id, 'C1', 'Wawancara',   'benefit', 34, 100, 1, 'nilaiWawancara'),
    (NEW.id, 'C2', 'Latihan',     'benefit', 33, 100, 2, 'nilaiLatihan'),
    (NEW.id, 'C3', 'Tugas Besar', 'benefit', 33, 100, 3, 'nilaiTB')
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_seed_default_period_criteria ON public.periods;
CREATE TRIGGER trg_seed_default_period_criteria
AFTER INSERT ON public.periods
FOR EACH ROW
EXECUTE FUNCTION public.seed_default_period_criteria();

-- Guard immutability of criteria & scores once a period is 'Disahkan'
CREATE OR REPLACE FUNCTION public.guard_approved_period_criteria()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_pid uuid := COALESCE(NEW.periode_id, OLD.periode_id);
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.period_approvals
    WHERE periode_id = v_pid AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Kriteria penilaian terkunci setelah jadwal periode ini disahkan.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_approved_period_criteria ON public.period_criteria;
CREATE TRIGGER trg_guard_approved_period_criteria
BEFORE INSERT OR UPDATE OR DELETE ON public.period_criteria
FOR EACH ROW
EXECUTE FUNCTION public.guard_approved_period_criteria();

CREATE OR REPLACE FUNCTION public.guard_approved_application_score()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_app_id uuid := COALESCE(NEW.application_id, OLD.application_id);
  v_pid    uuid;
BEGIN
  SELECT periode_id INTO v_pid FROM public.applications WHERE id = v_app_id;
  IF v_pid IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.period_approvals
    WHERE periode_id = v_pid AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Nilai peserta terkunci setelah jadwal periode ini disahkan.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_approved_application_score ON public.application_scores;
CREATE TRIGGER trg_guard_approved_application_score
BEFORE INSERT OR UPDATE OR DELETE ON public.application_scores
FOR EACH ROW
EXECUTE FUNCTION public.guard_approved_application_score();

-- Atomic replace/reorder/rename RPC for Koordinator saving period SAW criteria
CREATE OR REPLACE FUNCTION public.save_period_criteria_atomic(
  p_periode_id uuid,
  p_items      jsonb,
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
    RAISE EXCEPTION 'Periode tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1 FROM public.period_approvals WHERE periode_id = p_periode_id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.period_approvals
    WHERE periode_id = p_periode_id AND status = 'Disahkan'
  ) THEN
    RAISE EXCEPTION 'Kriteria penilaian terkunci setelah jadwal periode ini disahkan.'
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

  -- Pass 1: validate every item before mutating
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

  -- Pass 2: remove deleted criteria (cascades their application_scores)
  DELETE FROM public.period_criteria
  WHERE periode_id = p_periode_id
    AND NOT (id = ANY (v_keep_ids));

  -- Clear temporary unique collisions on kept criteria during reorder/rename swaps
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

  -- Pass 3: update kept criteria & insert new ones with clean sequential codes C1..Cn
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
$$;

REVOKE ALL ON FUNCTION public.seed_default_period_criteria() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_approved_period_criteria() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_approved_application_score() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_period_criteria_atomic(uuid, jsonb, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_period_criteria_atomic(uuid, jsonb, uuid, text, text) TO service_role;
