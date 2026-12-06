-- ============================================================================
-- Seed 004: Initial Open Recruitment Period & Primary Admin Account (Idempotent)
-- ============================================================================
-- Initial administrator stored in public.users (hashed via RFC 7914
-- PBKDF2-HMAC-SHA256, 100,000 iterations, 16-byte CSPRNG hex salt — NOT hardcoded
-- in frontend). Create Koordinator Lab & Kepala Lab accounts from Admin panel.
-- IMPORTANT: Change the initial password immediately via Profil / Kelola Akun!
-- ============================================================================

DO $$
DECLARE
  v_period_id uuid;
  v_salt_hex  text;
  v_pwd       bytea := convert_to('aslab123', 'UTF8');
  v_salt      bytea;
  v_u         bytea;
  v_t         bit(256);
  v_i         int;
  v_hash_hex  text;
  v_iters     int := 100000;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.periods) THEN
    INSERT INTO public.periods (nama, label, tanggal_mulai, tanggal_tutup, status)
    VALUES (
      'Genap 2026/2027',
      'Rekrutmen Asisten Genap 2026/2027',
      DATE '2026-12-01',
      DATE '2026-12-20',
      'Dibuka'
    )
    RETURNING id INTO v_period_id;

    INSERT INTO public.period_approvals (periode_id) VALUES (v_period_id) ON CONFLICT DO NOTHING;
    INSERT INTO public.honorarium_configs (periode_id) VALUES (v_period_id) ON CONFLICT DO NOTHING;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users
    WHERE lower(nim_nip) = '2411522036'
       OR lower(email) = 'admin@lsd.ac.id'
  ) THEN
    v_salt_hex := encode(extensions.gen_random_bytes(16), 'hex');
    v_salt := convert_to(v_salt_hex, 'UTF8');
    v_u := extensions.hmac(v_salt || decode('00000001', 'hex'), v_pwd, 'sha256');
    v_t := ('x' || encode(v_u, 'hex'))::bit(256);

    FOR v_i IN 2..v_iters LOOP
      v_u := extensions.hmac(v_u, v_pwd, 'sha256');
      v_t := v_t # ('x' || encode(v_u, 'hex'))::bit(256);
    END LOOP;

    v_hash_hex := lower(
         lpad(to_hex((substring(v_t from 1 for 64))::bigint), 16, '0')
      || lpad(to_hex((substring(v_t from 65 for 64))::bigint), 16, '0')
      || lpad(to_hex((substring(v_t from 129 for 64))::bigint), 16, '0')
      || lpad(to_hex((substring(v_t from 193 for 64))::bigint), 16, '0')
    );

    INSERT INTO public.users (nim_nip, nama, email, role, status, password_salt, password_hash)
    VALUES (
      '2411522036',
      'Admin',
      'admin@lsd.ac.id',
      'admin',
      'Aktif',
      v_salt_hex,
      'pbkdf2_sha256$' || v_iters::text || '$' || v_hash_hex
    );
  END IF;
END;
$$;
