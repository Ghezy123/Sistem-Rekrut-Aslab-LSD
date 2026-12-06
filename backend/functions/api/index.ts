/**
 * RekrutAslab Turnkey REST API — Single Supabase Edge Function (`api`)
 * URL base: https://<project-ref>.supabase.co/functions/v1/api
 *
 * Implements 100% of API_CONTRACT.md:
 *   0. Public OR info & Opsi B pre-login registration (multipart PDF ≤ 5 MB)
 *   1. Revocable CSPRNG Bearer Auth (login anti-enumeration, logout, me, profile)
 *   2. Admin User CRUD + Reset Password + Pending Queue Approve/Reject
 *   3. Multi-period Open Recruitment CRUD + Extend + Practicum Classes CRUD
 *   4. Applications, Authentic PDF Streaming (IDOR-guarded), Verify, Interview, Upgrading, Grades, Announce
 *   5. Atomic Practicum Schedule Selection / Cancellation (race-free RPC + trigger lock)
 *   6. Final Schedule Approval (auto-close period) / Revision + Honorarium Tariff Config
 *   7. Per-User Read Notifications + Immutable Audit Logs
 */

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';

import {
  APPLICATION_SELECT,
  CLASS_SELECT,
  DEFAULT_APPROVAL,
  DEFAULT_HONOR,
  enforceRateLimit,
  fetchApplicationById,
  fetchClassById,
  fetchPeriodById,
  getAdminClient,
  isPeriodApproved,
  mapApplication,
  mapApproval,
  mapAuditLog,
  mapClass,
  mapHonor,
  mapPeriod,
  mapUser,
  pushAudit,
  pushNotification,
  removeStoragePaths,
  resolvePeriodId,
  STORAGE_BUCKET,
  throwPgError,
  type AuthUser,
} from './db.ts';
import {
  ALLOWED_BERKAS_STATUS,
  ALLOWED_GRADE_FIELDS,
  ALLOWED_KELULUSAN,
  ALLOWED_KONFIRMASI,
  ALLOWED_PERIOD_STATUS,
  buildCorsAndSecurityHeaders,
  dummyPasswordVerify,
  formatDateId,
  formatTimeWib,
  generateSaltHex,
  generateSessionToken,
  getClientIp,
  hashPasswordPbkdf2,
  hasValidPdfBytes,
  HttpError,
  isAllowedOrigin,
  isValidDay,
  isValidEmail,
  isValidIsoDate,
  isValidNimNip,
  isValidRole,
  isValidTime24,
  isValidUuid,
  MAX_MULTIPART_BYTES,
  parseAndValidateSchedules,
  readJsonBody,
  sanitizeFilename,
  sanitizeText,
  SESSION_TTL_MS,
  sha256Hex,
  timeToMinutes,
  VALID_DOC_TYPES,
  validatePasswordStrength,
  validateUploadedPdf,
  verifyPasswordPbkdf2,
  type UserRole,
} from './security.ts';

function normalizePathname(rawPathname: string): string {
  // Supabase Edge runtime passes `/api/...` (and locally may pass `/functions/v1/api/...`)
  let p = rawPathname
    .replace(/^\/functions\/v1\/api(?=\/|$)/, '')
    .replace(/^\/api(?=\/|$)/, '');
  if (!p) p = '/';
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  return p;
}

function jsonResponse(
  origin: string | null,
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  const headers = buildCorsAndSecurityHeaders(origin, {
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders,
  });
  return new Response(JSON.stringify(body), { status, headers });
}

function noContentResponse(origin: string | null): Response {
  return new Response(null, { status: 204, headers: buildCorsAndSecurityHeaders(origin) });
}

function extractBearerToken(req: Request): string {
  const raw = req.headers.get('authorization') || '';
  if (!raw.toLowerCase().startsWith('bearer ')) return '';
  return raw.slice(7).trim();
}

async function requireAuth(req: Request, allowedRoles?: UserRole[]): Promise<{
  user: AuthUser;
  tokenHash: string;
}> {
  const token = extractBearerToken(req);
  if (!token || token.length < 20 || token.length > 256) {
    throw new HttpError('Sesi berakhir. Silakan login kembali.', 401);
  }
  const tokenHash = await sha256Hex(token);
  const db = getAdminClient();

  const { data, error } = await db
    .from('user_sessions')
    .select('token_hash, expires_at, users!inner ( id, nim_nip, nama, email, role, status )')
    .eq('token_hash', tokenHash)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle();

  if (error || !data) {
    throw new HttpError('Sesi tidak valid atau sudah berakhir. Silakan login kembali.', 401);
  }

  // deno-lint-ignore no-explicit-any
  const u = Array.isArray((data as any).users) ? (data as any).users[0] : (data as any).users;
  if (!u || !isValidRole(u.role) || u.status !== 'Aktif') {
    await db.from('user_sessions').delete().eq('token_hash', tokenHash);
    throw new HttpError('Akun tidak aktif atau telah dihapus.', 401);
  }

  const user: AuthUser = {
    id: u.id,
    nimNip: u.nim_nip,
    nama: u.nama,
    email: u.email,
    role: u.role,
    status: 'Aktif',
  };

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    throw new HttpError('Akses ditolak untuk peran Anda.', 403);
  }

  return { user, tokenHash };
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment || '').trim();
  } catch {
    throw new HttpError('Parameter URL tidak valid.', 400);
  }
}

function assertUuidParam(value: string, label = 'ID'): string {
  const decoded = safeDecode(value);
  if (!isValidUuid(decoded)) {
    throw new HttpError(`${label} tidak valid.`, 400);
  }
  return decoded;
}

async function parseMultipartForm(req: Request): Promise<FormData> {
  const ct = (req.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('multipart/form-data')) {
    throw new HttpError('Permintaan harus berupa multipart/form-data.', 400);
  }
  const cl = Number(req.headers.get('content-length') || '0');
  if (cl > MAX_MULTIPART_BYTES) {
    throw new HttpError('Total ukuran berkas melebihi batas maksimum.', 413);
  }
  try {
    return await req.formData();
  } catch {
    throw new HttpError('Gagal membaca form unggahan berkas.', 400);
  }
}

async function handleRequest(req: Request): Promise<Response> {
  const origin = req.headers.get('origin');
  const method = req.method.toUpperCase();

  // Handle CORS preflight immediately
  if (method === 'OPTIONS') {
    if (!isAllowedOrigin(origin)) {
      return new Response(null, { status: 403 });
    }
    return new Response(null, {
      status: 204,
      headers: buildCorsAndSecurityHeaders(origin),
    });
  }

  // Reject disallowed browser origins on cross-origin requests (CSRF hardening)
  if (origin && !isAllowedOrigin(origin)) {
    return new Response(JSON.stringify({ message: 'Origin tidak diizinkan oleh kebijakan CORS.' }), {
      status: 403,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        Vary: 'Origin',
      },
    });
  }

  const url = new URL(req.url);
  const path = normalizePathname(url.pathname);
  const db = getAdminClient();

  /* =========================================================================
   * 0. HEALTH & PUBLIC ENDPOINTS (NO AUTH)
   * ========================================================================= */
  if (method === 'GET' && (path === '/' || path === '/health')) {
    return jsonResponse(origin, {
      ok: true,
      service: 'rekrutaslab-api',
      timestamp: new Date().toISOString(),
    });
  }

  // GET /periods/public — Safe non-PII Open Recruitment banner info
  if (method === 'GET' && path === '/periods/public') {
    const { data: openPeriod, error: openErr } = await db
      .from('periods')
      .select('id, nama, label, tanggal_mulai, tanggal_tutup, status')
      .eq('status', 'Dibuka')
      .maybeSingle();
    if (openErr) throwPgError(openErr);

    let chosen = openPeriod;
    if (!chosen) {
      const { data: latest, error: latestErr } = await db
        .from('periods')
        .select('id, nama, label, tanggal_mulai, tanggal_tutup, status')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (latestErr) throwPgError(latestErr);
      chosen = latest;
    }

    if (!chosen) return jsonResponse(origin, null);
    return jsonResponse(origin, {
      id: chosen.id,
      nama: chosen.nama,
      label: chosen.label,
      tanggalMulai: String(chosen.tanggal_mulai).slice(0, 10),
      tanggalTutup: String(chosen.tanggal_tutup).slice(0, 10),
      status: chosen.status,
    });
  }

  // POST /public/register — Opsi B pre-login registration (hardcoded mahasiswa + Pending)
  if (method === 'POST' && path === '/public/register') {
    const ip = getClientIp(req);
    await enforceRateLimit(db, `reg:ip:min:${ip}`, 5, 60, 'Terlalu banyak percobaan pendaftaran.');
    await enforceRateLimit(db, `reg:ip:hr:${ip}`, 20, 3600, 'Batas pendaftaran sementara tercapai.');

    const fd = await parseMultipartForm(req);
    const cleanNim = sanitizeText(fd.get('nim'), 24);
    const cleanNama = sanitizeText(fd.get('nama'), 80);
    const cleanEmail = sanitizeText(fd.get('email'), 100).toLowerCase();
    const rawPassword = fd.get('password');
    const periodeIdRaw = String(fd.get('periode_id') || '').trim();

    if (!isValidNimNip(cleanNim)) throw new HttpError('NIM harus 4–24 karakter alfanumerik.', 400);
    if (!cleanNama) throw new HttpError('Nama lengkap wajib diisi.', 400);
    if (!isValidEmail(cleanEmail)) throw new HttpError('Format email tidak valid.', 400);
    const passErr = validatePasswordStrength(rawPassword);
    if (passErr) throw new HttpError(passErr, 400);
    if (!isValidUuid(periodeIdRaw)) throw new HttpError('Periode pendaftaran tidak valid.', 400);

    const cleanSchedules = parseAndValidateSchedules(fd.get('jadwal_kuliah'));
    const cv = await validateUploadedPdf(fd.get('cv'), 'CV');
    const tr = await validateUploadedPdf(fd.get('transkrip'), 'Transkrip');

    // Fast pre-check before touching Storage (re-verified atomically inside RPC!)
    const { data: periodRow } = await db
      .from('periods')
      .select('id, status')
      .eq('id', periodeIdRaw)
      .maybeSingle();
    if (!periodRow || periodRow.status !== 'Dibuka' || (await isPeriodApproved(db, periodeIdRaw))) {
      throw new HttpError('Periode pendaftaran sedang ditutup.', 422);
    }

    const [{ data: dupNim }, { data: dupEmail }] = await Promise.all([
      db.from('users').select('id').ilike('nim_nip', cleanNim).maybeSingle(),
      db.from('users').select('id').eq('email', cleanEmail).maybeSingle(),
    ]);
    if (dupNim || dupEmail) {
      throw new HttpError(
        'NIM atau email sudah terdaftar. Jika sudah memiliki akun, silakan masuk.',
        409
      );
    }

    const saltHex = generateSaltHex(16);
    const passwordHash = await hashPasswordPbkdf2(rawPassword as string, saltHex);
    const batchKey = crypto.randomUUID();
    const cvPath = `${periodeIdRaw}/${batchKey}/cv-${crypto.randomUUID()}.pdf`;
    const trPath = `${periodeIdRaw}/${batchKey}/transkrip-${crypto.randomUUID()}.pdf`;
    const uploaded: string[] = [];

    try {
      const { error: cvErr } = await db.storage.from(STORAGE_BUCKET).upload(cvPath, cv.bytes, {
        contentType: 'application/pdf',
        upsert: false,
        cacheControl: '0',
      });
      if (cvErr) throw new HttpError('Gagal mengunggah file CV.', 500);
      uploaded.push(cvPath);

      const { error: trErr } = await db.storage.from(STORAGE_BUCKET).upload(trPath, tr.bytes, {
        contentType: 'application/pdf',
        upsert: false,
        cacheControl: '0',
      });
      if (trErr) throw new HttpError('Gagal mengunggah file Transkrip.', 500);
      uploaded.push(trPath);

      const tanggalDaftar = formatDateId();
      const { data: receipt, error: rpcErr } = await db.rpc('register_public_applicant', {
        p_nim: cleanNim,
        p_nama: cleanNama,
        p_email: cleanEmail,
        p_password_salt: saltHex,
        p_password_hash: passwordHash,
        p_periode_id: periodeIdRaw,
        p_schedules: cleanSchedules,
        p_cv_storage_path: cvPath,
        p_cv_file_name: cv.name,
        p_cv_file_size: cv.sizeBytes,
        p_cv_size_label: cv.sizeLabel,
        p_transkrip_storage_path: trPath,
        p_transkrip_file_name: tr.name,
        p_transkrip_file_size: tr.sizeBytes,
        p_transkrip_size_label: tr.sizeLabel,
        p_tanggal_daftar: tanggalDaftar,
      });
      if (rpcErr) throwPgError(rpcErr);

      return jsonResponse(
        origin,
        {
          nim: receipt.nim,
          nama: receipt.nama,
          email: receipt.email,
          periodeNama: receipt.periodeNama,
          tanggalDaftar: receipt.tanggalDaftar,
          status: 'Pending',
        },
        201
      );
    } catch (err) {
      await removeStoragePaths(db, uploaded);
      throw err;
    }
  }

  /* =========================================================================
   * 1. AUTHENTICATION (FR-01B, FR-21)
   * ========================================================================= */
  if (method === 'POST' && path === '/auth/login') {
    const body = await readJsonBody(req);
    const clean = sanitizeText(body.identifier, 100).toLowerCase();
    const password = body.password;
    if (!clean || typeof password !== 'string' || !password || password.length > 128) {
      throw new HttpError('NIM/Email dan kata sandi wajib diisi.', 400);
    }

    const ip = getClientIp(req);
    const alias =
      clean === 'koordinator lab' ? 'koordinator' : clean === 'kepala lab' ? 'kepala' : clean;

    await enforceRateLimit(db, `login:ip:${ip}`, 15, 60, 'Terlalu banyak percobaan login.');
    await enforceRateLimit(
      db,
      `login:id:${alias.slice(0, 64)}`,
      8,
      60,
      'Terlalu banyak percobaan untuk akun ini.'
    );

    const isEmailLookup = alias.includes('@');
    if (isEmailLookup ? !isValidEmail(alias) : !isValidNimNip(alias)) {
      await dummyPasswordVerify(password);
      throw new HttpError('NIM/Email atau kata sandi salah.', 401);
    }

    const { data: userRow, error } = isEmailLookup
      ? await db
          .from('users')
          .select('id, nim_nip, nama, email, role, status, password_salt, password_hash')
          .eq('email', alias)
          .maybeSingle()
      : await db
          .from('users')
          .select('id, nim_nip, nama, email, role, status, password_salt, password_hash')
          .ilike('nim_nip', alias)
          .maybeSingle();
    if (error) throwPgError(error);

    if (!userRow) {
      await dummyPasswordVerify(password);
      throw new HttpError('NIM/Email atau kata sandi salah.', 401);
    }

    // Verify password hash FIRST before revealing Pending status (anti-enumeration)
    const valid = await verifyPasswordPbkdf2(password, userRow.password_hash, userRow.password_salt);
    if (!valid) {
      throw new HttpError('NIM/Email atau kata sandi salah.', 401);
    }
    if (userRow.status === 'Pending') {
      throw new HttpError('Akun Anda masih menunggu aktivasi dari Admin.', 403);
    }

    const token = generateSessionToken();
    const tokenHash = await sha256Hex(token);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

    const { error: sessErr } = await db.from('user_sessions').insert({
      token_hash: tokenHash,
      user_id: userRow.id,
      expires_at: expiresAt,
    });
    if (sessErr) throwPgError(sessErr);

    // Opportunistic expired session & rate-limit bucket cleanup (best effort, never unhandled)
    const nowIso = new Date().toISOString();
    const staleRateIso = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const cleanupPromise = Promise.allSettled([
      db.from('user_sessions').delete().lt('expires_at', nowIso),
      db.from('rate_limits').delete().lt('window_reset_at', staleRateIso),
    ]);
    // deno-lint-ignore no-explicit-any
    const rt = (globalThis as any).EdgeRuntime;
    if (rt && typeof rt.waitUntil === 'function') {
      rt.waitUntil(cleanupPromise);
    } else {
      cleanupPromise.catch(() => {});
    }

    return jsonResponse(origin, {
      token,
      user: {
        id: userRow.id,
        nimNip: userRow.nim_nip,
        nama: userRow.nama,
        email: userRow.email,
        role: userRow.role,
        status: 'Aktif',
      },
    });
  }

  if (method === 'POST' && path === '/auth/logout') {
    const token = extractBearerToken(req);
    if (token && token.length >= 20 && token.length <= 256) {
      const tokenHash = await sha256Hex(token);
      await db.from('user_sessions').delete().eq('token_hash', tokenHash);
    }
    return noContentResponse(origin);
  }

  if (method === 'GET' && path === '/auth/me') {
    const { user } = await requireAuth(req);
    return jsonResponse(origin, user);
  }

  if (method === 'PATCH' && path === '/auth/profile') {
    const { user: actor, tokenHash } = await requireAuth(req);
    const body = await readJsonBody(req);
    const cleanNama = sanitizeText(body.nama, 80);
    const cleanEmail = sanitizeText(body.email, 100).toLowerCase();
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    if (!cleanNama) throw new HttpError('Nama lengkap wajib diisi.', 400);
    if (!isValidEmail(cleanEmail)) throw new HttpError('Format email tidak valid.', 400);
    if (newPassword) {
      if (!currentPassword) throw new HttpError('Masukkan kata sandi saat ini.', 400);
      const passErr = validatePasswordStrength(newPassword);
      if (passErr) throw new HttpError(passErr, 400);
      if (newPassword === currentPassword) {
        throw new HttpError('Kata sandi baru harus berbeda dari kata sandi saat ini.', 400);
      }
    }

    const { data: prev, error: prevErr } = await db
      .from('users')
      .select('id, nim_nip, nama, email, role, status, password_salt, password_hash')
      .eq('id', actor.id)
      .single();
    if (prevErr || !prev) throw new HttpError('Akun tidak ditemukan.', 404);

    const { data: dupEmail } = await db
      .from('users')
      .select('id')
      .eq('email', cleanEmail)
      .neq('id', actor.id)
      .maybeSingle();
    if (dupEmail) throw new HttpError('Email sudah digunakan akun lain.', 409);

    const updates: Record<string, string> = {
      nama: cleanNama,
      email: cleanEmail,
    };

    if (newPassword) {
      const okOld = await verifyPasswordPbkdf2(currentPassword, prev.password_hash, prev.password_salt);
      if (!okOld) throw new HttpError('Kata sandi saat ini salah.', 400);
      const nextSalt = generateSaltHex(16);
      updates.password_salt = nextSalt;
      updates.password_hash = await hashPasswordPbkdf2(newPassword, nextSalt);
    }

    const { data: updated, error: updErr } = await db
      .from('users')
      .update(updates)
      .eq('id', actor.id)
      .select('id, nim_nip, nama, email, role, status')
      .single();
    if (updErr || !updated) throwPgError(updErr);

    if (newPassword) {
      // Revoke all OTHER sessions so stolen sessions are immediately killed
      await db
        .from('user_sessions')
        .delete()
        .eq('user_id', actor.id)
        .neq('token_hash', tokenHash);
      await pushAudit(db, actor, 'Ubah Password', prev.nim_nip, 'Hash & salt diperbarui');
    }
    if (prev.nama !== cleanNama || prev.email !== cleanEmail) {
      await pushAudit(
        db,
        actor,
        'Ubah Profil',
        `${prev.nama} (${prev.email})`,
        `${cleanNama} (${cleanEmail})`
      );
    }

    return jsonResponse(origin, mapUser(updated));
  }

  /* =========================================================================
   * 2. ADMIN: USERS & PENDING ACTIVATION QUEUE (FR-01A, BR-11)
   * ========================================================================= */
  if (method === 'GET' && path === '/users') {
    await requireAuth(req, ['admin']);
    const { data, error } = await db
      .from('users')
      .select(
        'id, nim_nip, nama, email, role, status, pending_period_id, tanggal_daftar, created_at, pending_period:periods!pending_period_id ( nama )'
      )
      .order('created_at', { ascending: false });
    if (error) throwPgError(error);
    return jsonResponse(origin, (data || []).map(mapUser));
  }

  if (method === 'POST' && path === '/users') {
    const { user: actor } = await requireAuth(req, ['admin']);
    const body = await readJsonBody(req);
    const cleanNim = sanitizeText(body.nimNip, 24);
    const cleanNama = sanitizeText(body.nama, 80);
    const cleanEmail = sanitizeText(body.email, 100).toLowerCase();
    const role = body.role;
    const password = body.password;

    if (!isValidNimNip(cleanNim)) throw new HttpError('NIM/NIP 4–24 karakter alfanumerik.', 400);
    if (!cleanNama) throw new HttpError('Nama lengkap wajib diisi.', 400);
    if (!isValidEmail(cleanEmail)) throw new HttpError('Format email tidak valid.', 400);
    if (!isValidRole(role)) throw new HttpError('Peran akun tidak valid.', 400);
    const passErr = validatePasswordStrength(password);
    if (passErr) throw new HttpError(passErr, 400);

    const [{ data: dupNim }, { data: dupEmail }] = await Promise.all([
      db.from('users').select('id').ilike('nim_nip', cleanNim).maybeSingle(),
      db.from('users').select('id').eq('email', cleanEmail).maybeSingle(),
    ]);
    if (dupNim || dupEmail) throw new HttpError('NIM/NIP atau email sudah terdaftar.', 409);

    const saltHex = generateSaltHex(16);
    const passwordHash = await hashPasswordPbkdf2(password as string, saltHex);

    const { data: created, error } = await db
      .from('users')
      .insert({
        nim_nip: cleanNim,
        nama: cleanNama,
        email: cleanEmail,
        role,
        status: 'Aktif',
        password_salt: saltHex,
        password_hash: passwordHash,
      })
      .select('id, nim_nip, nama, email, role, status')
      .single();
    if (error || !created) throwPgError(error);

    await pushAudit(db, actor, 'Tambah Akun', '—', `${cleanNama} (${role})`);
    return jsonResponse(origin, mapUser(created), 201);
  }

  const userActionMatch = path.match(/^\/users\/([^/]+)\/(reset-password|approve|reject)$/);
  if (userActionMatch && method === 'POST') {
    const { user: actor, tokenHash } = await requireAuth(req, ['admin']);
    const targetId = assertUuidParam(userActionMatch[1], 'ID akun');
    const action = userActionMatch[2];

    const { data: target, error: targetErr } = await db
      .from('users')
      .select('id, nim_nip, nama, email, role, status')
      .eq('id', targetId)
      .maybeSingle();
    if (targetErr) throwPgError(targetErr);

    if (action === 'reset-password') {
      if (!target) throw new HttpError('Akun tidak ditemukan.', 404);
      if (target.status === 'Pending') {
        throw new HttpError('Aktifkan akun pendaftar terlebih dahulu sebelum mereset password.', 422);
      }
      const body = await readJsonBody(req);
      const passErr = validatePasswordStrength(body.newPassword);
      if (passErr) throw new HttpError(passErr, 400);

      const nextSalt = generateSaltHex(16);
      const nextHash = await hashPasswordPbkdf2(body.newPassword as string, nextSalt);
      const { error: updErr } = await db
        .from('users')
        .update({ password_salt: nextSalt, password_hash: nextHash })
        .eq('id', targetId);
      if (updErr) throwPgError(updErr);

      // Revoke sessions of reset user (keep current admin's own active token if self-reset)
      const delSess = db.from('user_sessions').delete().eq('user_id', targetId);
      await (targetId === actor.id ? delSess.neq('token_hash', tokenHash) : delSess);

      await pushAudit(db, actor, 'Reset Password', target.nama, 'Hash & salt password diperbarui');
      return noContentResponse(origin);
    }

    if (action === 'approve') {
      if (!target) throw new HttpError('Akun pendaftar tidak ditemukan.', 404);
      if (target.status !== 'Pending') throw new HttpError('Akun ini sudah aktif.', 422);

      const { data: pendingApp } = await db
        .from('applications')
        .select('id, periode_id, periods ( nama )')
        .eq('user_id', targetId)
        .limit(1)
        .maybeSingle();

      if (pendingApp && (await isPeriodApproved(db, pendingApp.periode_id))) {
        throw new HttpError(
          'Periode lamaran akun ini sudah disahkan. Tolak pendaftar agar dapat mendaftar di periode berikutnya.',
          422
        );
      }

      const { data: activated, error: actErr } = await db
        .from('users')
        .update({ status: 'Aktif', pending_period_id: null })
        .eq('id', targetId)
        .select('id, nim_nip, nama, email, role, status, tanggal_daftar')
        .single();
      if (actErr || !activated) throwPgError(actErr);

      await pushAudit(db, actor, 'Aktivasi Akun', `${target.nama}: Pending`, 'Aktif');
      await pushNotification(
        db,
        target.id,
        null,
        'Akun Diaktifkan',
        'Akun Anda telah aktif. Pantau progres seleksi di menu Status Seleksi.'
      );
      if (pendingApp) {
        // deno-lint-ignore no-explicit-any
        const pRel = Array.isArray((pendingApp as any).periods)
          // deno-lint-ignore no-explicit-any
          ? (pendingApp as any).periods[0]
          // deno-lint-ignore no-explicit-any
          : (pendingApp as any).periods;
        await pushNotification(
          db,
          null,
          'koordinator',
          'Pendaftar Baru',
          `${target.nama} siap diverifikasi berkasnya (${pRel?.nama || 'periode aktif'}).`
        );
      }

      return jsonResponse(origin, mapUser(activated));
    }

    // action === 'reject'
    if (!target) throw new HttpError('Pendaftar tidak ditemukan.', 404);
    if (target.status !== 'Pending') {
      throw new HttpError('Hanya akun berstatus Pending yang dapat ditolak lewat antrean.', 422);
    }

    const { data: orphanApps } = await db
      .from('applications')
      .select('cv_storage_path, transkrip_storage_path')
      .eq('user_id', targetId);

    const paths: string[] = [];
    for (const a of orphanApps || []) {
      if (a.cv_storage_path) paths.push(a.cv_storage_path);
      if (a.transkrip_storage_path) paths.push(a.transkrip_storage_path);
    }

    const { error: delErr } = await db.from('users').delete().eq('id', targetId).eq('status', 'Pending');
    if (delErr) throwPgError(delErr);

    await pushAudit(db, actor, 'Tolak Pendaftar', `${target.nama} (${target.nim_nip})`, 'Ditolak & dihapus');
    await removeStoragePaths(db, paths);
    return noContentResponse(origin);
  }

  const userIdMatch = path.match(/^\/users\/([^/]+)$/);
  if (userIdMatch && method === 'PATCH') {
    const { user: actor } = await requireAuth(req, ['admin']);
    const targetId = assertUuidParam(userIdMatch[1], 'ID akun');
    const body = await readJsonBody(req);

    const cleanNim = sanitizeText(body.nimNip, 24);
    const cleanNama = sanitizeText(body.nama, 80);
    const cleanEmail = sanitizeText(body.email, 100).toLowerCase();
    const role = body.role;

    if (!isValidNimNip(cleanNim)) throw new HttpError('NIM/NIP 4–24 karakter alfanumerik.', 400);
    if (!cleanNama) throw new HttpError('Nama lengkap wajib diisi.', 400);
    if (!isValidEmail(cleanEmail)) throw new HttpError('Format email tidak valid.', 400);
    if (!isValidRole(role)) throw new HttpError('Peran akun tidak valid.', 400);

    const { data: prev } = await db
      .from('users')
      .select('id, nim_nip, nama, email, role, status')
      .eq('id', targetId)
      .maybeSingle();
    if (!prev) throw new HttpError('Akun tidak ditemukan.', 404);
    if (prev.status === 'Pending') {
      throw new HttpError('Aktifkan akun pendaftar terlebih dahulu sebelum mengubah data.', 422);
    }

    if (prev.role === 'admin' && role !== 'admin') {
      if (targetId === actor.id) {
        throw new HttpError('Tidak dapat mengubah peran akun Admin yang sedang dipakai.', 422);
      }
      const { count } = await db
        .from('users')
        .select('id', { count: 'exact', head: true })
        .eq('role', 'admin')
        .eq('status', 'Aktif');
      if ((count || 0) <= 1) {
        throw new HttpError('Minimal harus tersisa 1 akun Admin aktif.', 422);
      }
    }

    const [{ data: dupNim }, { data: dupEmail }] = await Promise.all([
      db.from('users').select('id').ilike('nim_nip', cleanNim).neq('id', targetId).maybeSingle(),
      db.from('users').select('id').eq('email', cleanEmail).neq('id', targetId).maybeSingle(),
    ]);
    if (dupNim || dupEmail) throw new HttpError('NIM/NIP atau email sudah dipakai akun lain.', 409);

    const { data: updated, error: updErr } = await db
      .from('users')
      .update({ nim_nip: cleanNim, nama: cleanNama, email: cleanEmail, role })
      .eq('id', targetId)
      .select('id, nim_nip, nama, email, role, status')
      .single();
    if (updErr || !updated) throwPgError(updErr);

    // If role changed, revoke target user's sessions so client re-authenticates cleanly
    if (prev.role !== role && targetId !== actor.id) {
      await db.from('user_sessions').delete().eq('user_id', targetId);
    }

    await pushAudit(db, actor, 'Edit Akun', `${prev.nama} (${prev.role})`, `${cleanNama} (${role})`);
    return jsonResponse(origin, mapUser(updated));
  }

  if (userIdMatch && method === 'DELETE') {
    const { user: actor } = await requireAuth(req, ['admin']);
    const targetId = assertUuidParam(userIdMatch[1], 'ID akun');

    if (targetId === actor.id) {
      throw new HttpError('Tidak dapat menghapus akun sendiri.', 422);
    }

    const { data: target } = await db
      .from('users')
      .select('id, nama, role, status')
      .eq('id', targetId)
      .maybeSingle();
    if (!target) throw new HttpError('Akun tidak ditemukan.', 404);

    if (target.role === 'admin' && target.status === 'Aktif') {
      const { count } = await db
        .from('users')
        .select('id', { count: 'exact', head: true })
        .eq('role', 'admin')
        .eq('status', 'Aktif');
      if ((count || 0) <= 1) {
        throw new HttpError('Minimal harus tersisa 1 akun Admin aktif.', 422);
      }
    }

    // Protect historical honorarium archives across ALL approved periods
    const { data: assignments } = await db
      .from('class_assistants')
      .select('classes!inner ( periode_id )')
      .eq('user_id', targetId);

    const assignedPeriodIds = Array.from(
      new Set(
        // deno-lint-ignore no-explicit-any
        (assignments || []).map((r: any) => {
          const c = Array.isArray(r.classes) ? r.classes[0] : r.classes;
          return c?.periode_id;
        }).filter(Boolean)
      )
    );

    if (assignedPeriodIds.length > 0) {
      const { data: approvedHits } = await db
        .from('period_approvals')
        .select('periode_id')
        .in('periode_id', assignedPeriodIds)
        .eq('status', 'Disahkan')
        .limit(1);
      if (approvedHits && approvedHits.length > 0) {
        throw new HttpError(
          'Tidak dapat menghapus asisten yang tercatat pada jadwal periode yang sudah disahkan.',
          422
        );
      }
    }

    const { data: orphanApps } = await db
      .from('applications')
      .select('cv_storage_path, transkrip_storage_path')
      .eq('user_id', targetId);
    const paths: string[] = [];
    for (const a of orphanApps || []) {
      if (a.cv_storage_path) paths.push(a.cv_storage_path);
      if (a.transkrip_storage_path) paths.push(a.transkrip_storage_path);
    }

    const { error: delErr } = await db.from('users').delete().eq('id', targetId);
    if (delErr) throwPgError(delErr);

    await pushAudit(db, actor, 'Hapus Akun', `${target.nama} (${target.role})`, 'Dihapus');
    await removeStoragePaths(db, paths);
    return noContentResponse(origin);
  }

  /* =========================================================================
   * 3. PERIODS & PRACTICUM CLASSES (FR-13)
   * ========================================================================= */
  if (method === 'GET' && path === '/periods') {
    await requireAuth(req);
    const { data, error } = await db
      .from('periods')
      .select('*, period_approvals ( status )')
      .order('created_at', { ascending: false });
    if (error) throwPgError(error);
    return jsonResponse(origin, (data || []).map((row) => mapPeriod(row)));
  }

  if (method === 'POST' && path === '/periods') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const body = await readJsonBody(req);
    const nama = sanitizeText(body.nama, 60);
    const label = sanitizeText(body.label || `Rekrutmen Asisten ${nama}`, 90);
    const tanggalMulai = body.tanggalMulai;
    const tanggalTutup = body.tanggalTutup;
    const status = body.status;

    if (!nama) throw new HttpError('Nama periode wajib diisi.', 400);
    if (!isValidIsoDate(tanggalMulai) || !isValidIsoDate(tanggalTutup)) {
      throw new HttpError('Format tanggal mulai/tutup tidak valid.', 400);
    }
    if (tanggalMulai > tanggalTutup) {
      throw new HttpError('Tanggal tutup harus sama atau setelah tanggal mulai.', 400);
    }
    if (typeof status !== 'string' || !(ALLOWED_PERIOD_STATUS as readonly string[]).includes(status)) {
      throw new HttpError('Status periode tidak valid.', 400);
    }

    const { data: createdId, error } = await db.rpc('save_period_atomic', {
      p_id: null,
      p_nama: nama,
      p_label: label,
      p_tanggal_mulai: tanggalMulai,
      p_tanggal_tutup: tanggalTutup,
      p_status: status,
      p_actor_id: actor.id,
      p_actor_name: actor.nama,
      p_actor_role: actor.role,
    });
    if (error) throwPgError(error);
    return jsonResponse(origin, await fetchPeriodById(db, createdId), 201);
  }

  const periodExtendMatch = path.match(/^\/periods\/([^/]+)\/extend$/);
  if (periodExtendMatch && method === 'PATCH') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const periodId = assertUuidParam(periodExtendMatch[1], 'ID periode');
    const body = await readJsonBody(req);
    const tanggalTutup = body.tanggalTutup;
    const bukaKembali = body.bukaKembali === undefined ? true : Boolean(body.bukaKembali);
    const alasan = sanitizeText(body.alasan || '', 160);

    if (!isValidIsoDate(tanggalTutup)) {
      throw new HttpError('Format tanggal tutup baru tidak valid.', 400);
    }

    const { data: updatedId, error } = await db.rpc('extend_period_atomic', {
      p_id: periodId,
      p_tanggal_tutup: tanggalTutup,
      p_buka_kembali: bukaKembali,
      p_alasan: alasan,
      p_actor_id: actor.id,
      p_actor_name: actor.nama,
      p_actor_role: actor.role,
    });
    if (error) throwPgError(error);
    return jsonResponse(origin, await fetchPeriodById(db, updatedId));
  }

  const periodIdMatch = path.match(/^\/periods\/([^/]+)$/);
  if (periodIdMatch && method === 'PATCH') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const periodId = assertUuidParam(periodIdMatch[1], 'ID periode');
    const body = await readJsonBody(req);
    const nama = sanitizeText(body.nama, 60);
    const label = sanitizeText(body.label || `Rekrutmen Asisten ${nama}`, 90);
    const tanggalMulai = body.tanggalMulai;
    const tanggalTutup = body.tanggalTutup;
    const status = body.status;

    if (!nama) throw new HttpError('Nama periode wajib diisi.', 400);
    if (!isValidIsoDate(tanggalMulai) || !isValidIsoDate(tanggalTutup)) {
      throw new HttpError('Format tanggal mulai/tutup tidak valid.', 400);
    }
    if (tanggalMulai > tanggalTutup) {
      throw new HttpError('Tanggal tutup harus sama atau setelah tanggal mulai.', 400);
    }
    if (typeof status !== 'string' || !(ALLOWED_PERIOD_STATUS as readonly string[]).includes(status)) {
      throw new HttpError('Status periode tidak valid.', 400);
    }

    const { data: updatedId, error } = await db.rpc('save_period_atomic', {
      p_id: periodId,
      p_nama: nama,
      p_label: label,
      p_tanggal_mulai: tanggalMulai,
      p_tanggal_tutup: tanggalTutup,
      p_status: status,
      p_actor_id: actor.id,
      p_actor_name: actor.nama,
      p_actor_role: actor.role,
    });
    if (error) throwPgError(error);
    return jsonResponse(origin, await fetchPeriodById(db, updatedId));
  }

  if (periodIdMatch && method === 'DELETE') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const periodId = assertUuidParam(periodIdMatch[1], 'ID periode');

    const { data: target } = await db
      .from('periods')
      .select('id, nama')
      .eq('id', periodId)
      .maybeSingle();
    if (!target) throw new HttpError('Periode tidak ditemukan.', 404);

    const { data: periodApps } = await db
      .from('applications')
      .select('id, users!inner ( status )')
      .eq('periode_id', periodId);

    if (periodApps && periodApps.length > 0) {
      // deno-lint-ignore no-explicit-any
      const hasActive = periodApps.some((a: any) => {
        const u = Array.isArray(a.users) ? a.users[0] : a.users;
        return u?.status === 'Aktif';
      });
      if (!hasActive) {
        throw new HttpError(
          'Periode ini masih memiliki pendaftar menunggu aktivasi di panel Admin. Selesaikan antrean terlebih dahulu.',
          422
        );
      }
      throw new HttpError(
        'Periode yang sudah memiliki pendaftar tidak dapat dihapus (tutup saja statusnya).',
        422
      );
    }

    const { count: clsCount } = await db
      .from('classes')
      .select('id', { count: 'exact', head: true })
      .eq('periode_id', periodId);
    if ((clsCount || 0) > 0) {
      throw new HttpError(
        'Hapus kelas praktikum di periode ini terlebih dahulu sebelum menghapus periode.',
        422
      );
    }

    const { error: delErr } = await db.from('periods').delete().eq('id', periodId);
    if (delErr) throwPgError(delErr);

    await pushAudit(db, actor, 'Hapus Periode', target.nama, 'Dihapus');
    return noContentResponse(origin);
  }

  // Classes CRUD
  if (method === 'GET' && path === '/classes') {
    const { user: actor } = await requireAuth(req);
    const requestedPid = url.searchParams.get('periodeId');
    const targetPid = await resolvePeriodId(db, requestedPid, actor.role === 'mahasiswa');
    if (!targetPid) return jsonResponse(origin, []);

    const { data, error } = await db
      .from('classes')
      .select(CLASS_SELECT)
      .eq('periode_id', targetPid)
      .order('created_at', { ascending: true });
    if (error) throwPgError(error);
    return jsonResponse(origin, (data || []).map(mapClass));
  }

  if (method === 'POST' && path === '/classes') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const body = await readJsonBody(req);
    const clean = validateClassBody(body);
    const targetPid = await resolvePeriodId(db, typeof body.periodeId === 'string' ? body.periodeId : null);
    if (!targetPid) {
      throw new HttpError('Buat periode rekrutmen terlebih dahulu sebelum menambah kelas.', 422);
    }

    const { data: createdId, error } = await db.rpc('save_class_atomic', {
      p_id: null,
      p_periode_id: targetPid,
      p_kode_mk: clean.kodeMk,
      p_mata_kuliah: clean.mataKuliah,
      p_kelas: clean.kelas,
      p_hari: clean.hari,
      p_jam_mulai: clean.jamMulai,
      p_jam_selesai: clean.jamSelesai,
      p_lokasi: clean.lokasi,
      p_min_asisten: clean.minAsisten,
      p_actor_id: actor.id,
      p_actor_name: actor.nama,
      p_actor_role: actor.role,
    });
    if (error) throwPgError(error);
    return jsonResponse(origin, await fetchClassById(db, createdId), 201);
  }

  const classIdMatch = path.match(/^\/classes\/([^/]+)$/);
  if (classIdMatch && method === 'PATCH') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const classId = assertUuidParam(classIdMatch[1], 'ID kelas');
    const body = await readJsonBody(req);
    const clean = validateClassBody(body);

    const { data: updatedId, error } = await db.rpc('save_class_atomic', {
      p_id: classId,
      p_periode_id: null,
      p_kode_mk: clean.kodeMk,
      p_mata_kuliah: clean.mataKuliah,
      p_kelas: clean.kelas,
      p_hari: clean.hari,
      p_jam_mulai: clean.jamMulai,
      p_jam_selesai: clean.jamSelesai,
      p_lokasi: clean.lokasi,
      p_min_asisten: clean.minAsisten,
      p_actor_id: actor.id,
      p_actor_name: actor.nama,
      p_actor_role: actor.role,
    });
    if (error) throwPgError(error);
    return jsonResponse(origin, await fetchClassById(db, updatedId));
  }

  if (classIdMatch && method === 'DELETE') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const classId = assertUuidParam(classIdMatch[1], 'ID kelas');

    const { data: target } = await db
      .from('classes')
      .select('id, periode_id, mata_kuliah, kelas')
      .eq('id', classId)
      .maybeSingle();
    if (!target) throw new HttpError('Kelas tidak ditemukan.', 404);
    if (await isPeriodApproved(db, target.periode_id)) {
      throw new HttpError('Kelas tidak dapat dihapus setelah jadwal periode ini disahkan.', 422);
    }

    const { error: delErr } = await db.from('classes').delete().eq('id', classId);
    if (delErr) throwPgError(delErr);

    await pushAudit(db, actor, 'Hapus Kelas', `${target.mata_kuliah} ${target.kelas}`, 'Dihapus');
    return noContentResponse(origin);
  }

  /* =========================================================================
   * 4. APPLICATIONS, PDF STREAMING, & SELECTION (FR-02–07, FR-12, FR-14, FR-22)
   * ========================================================================= */
  if (method === 'GET' && path === '/applications/me') {
    const { user: actor } = await requireAuth(req, ['mahasiswa']);
    const { data, error } = await db
      .from('applications')
      .select(APPLICATION_SELECT)
      .eq('user_id', actor.id)
      .order('created_at', { ascending: false });
    if (error) throwPgError(error);
    return jsonResponse(origin, (data || []).map(mapApplication));
  }

  if (method === 'GET' && path === '/applications') {
    await requireAuth(req, ['koordinator', 'kepala']);
    const requestedPid = url.searchParams.get('periodeId');
    const targetPid = await resolvePeriodId(db, requestedPid);
    if (!targetPid) return jsonResponse(origin, []);

    const { data, error } = await db
      .from('applications')
      .select(APPLICATION_SELECT)
      .eq('periode_id', targetPid)
      .eq('users.status', 'Aktif')
      .order('created_at', { ascending: false });
    if (error) throwPgError(error);
    return jsonResponse(origin, (data || []).map(mapApplication));
  }

  if (method === 'POST' && path === '/applications') {
    const { user: actor } = await requireAuth(req, ['mahasiswa']);
    const fd = await parseMultipartForm(req);
    const periodeIdRaw = String(fd.get('periode_id') || '').trim();
    if (!isValidUuid(periodeIdRaw)) {
      throw new HttpError('Periode pendaftaran tidak valid.', 400);
    }

    const cleanSchedules = parseAndValidateSchedules(fd.get('jadwal_kuliah'));
    const cv = await validateUploadedPdf(fd.get('cv'), 'CV');
    const tr = await validateUploadedPdf(fd.get('transkrip'), 'Transkrip');

    const { data: periodRow } = await db
      .from('periods')
      .select('id, status')
      .eq('id', periodeIdRaw)
      .maybeSingle();
    if (!periodRow || periodRow.status !== 'Dibuka' || (await isPeriodApproved(db, periodeIdRaw))) {
      throw new HttpError('Periode pendaftaran sedang ditutup.', 422);
    }

    const { data: dupApp } = await db
      .from('applications')
      .select('id')
      .eq('user_id', actor.id)
      .eq('periode_id', periodeIdRaw)
      .maybeSingle();
    if (dupApp) throw new HttpError('Anda sudah mendaftar pada periode ini.', 409);

    const batchKey = crypto.randomUUID();
    const cvPath = `${periodeIdRaw}/${batchKey}/cv-${crypto.randomUUID()}.pdf`;
    const trPath = `${periodeIdRaw}/${batchKey}/transkrip-${crypto.randomUUID()}.pdf`;
    const uploaded: string[] = [];

    try {
      const { error: cvErr } = await db.storage.from(STORAGE_BUCKET).upload(cvPath, cv.bytes, {
        contentType: 'application/pdf',
        upsert: false,
        cacheControl: '0',
      });
      if (cvErr) throw new HttpError('Gagal mengunggah file CV.', 500);
      uploaded.push(cvPath);

      const { error: trErr } = await db.storage.from(STORAGE_BUCKET).upload(trPath, tr.bytes, {
        contentType: 'application/pdf',
        upsert: false,
        cacheControl: '0',
      });
      if (trErr) throw new HttpError('Gagal mengunggah file Transkrip.', 500);
      uploaded.push(trPath);

      const { data: appId, error: rpcErr } = await db.rpc('submit_reapply_application', {
        p_user_id: actor.id,
        p_actor_name: actor.nama,
        p_periode_id: periodeIdRaw,
        p_schedules: cleanSchedules,
        p_cv_storage_path: cvPath,
        p_cv_file_name: cv.name,
        p_cv_file_size: cv.sizeBytes,
        p_cv_size_label: cv.sizeLabel,
        p_transkrip_storage_path: trPath,
        p_transkrip_file_name: tr.name,
        p_transkrip_file_size: tr.sizeBytes,
        p_transkrip_size_label: tr.sizeLabel,
        p_tanggal_daftar: formatDateId(),
      });
      if (rpcErr) throwPgError(rpcErr);

      return jsonResponse(origin, await fetchApplicationById(db, appId), 201);
    } catch (err) {
      await removeStoragePaths(db, uploaded);
      throw err;
    }
  }

  if (method === 'POST' && path === '/applications/announce') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const body = await readJsonBody(req);
    const targetPid = await resolvePeriodId(
      db,
      typeof body.periodeId === 'string' ? body.periodeId : null
    );
    if (!targetPid) throw new HttpError('Belum ada periode rekrutmen.', 422);

    const { data, error } = await db.rpc('announce_period_results', {
      p_periode_id: targetPid,
      p_actor_id: actor.id,
      p_actor_name: actor.nama,
      p_actor_role: actor.role,
    });
    if (error) throwPgError(error);
    return jsonResponse(origin, data);
  }

  // GET /applications/:id/files/:type — Strict IDOR-protected binary PDF streaming
  const fileMatch = path.match(/^\/applications\/([^/]+)\/files\/([^/]+)$/);
  if (fileMatch && method === 'GET') {
    const { user: actor } = await requireAuth(req, ['mahasiswa', 'koordinator', 'kepala']);
    const appId = assertUuidParam(fileMatch[1], 'ID pendaftaran');
    const docType = safeDecode(fileMatch[2]).toLowerCase();
    if (!(VALID_DOC_TYPES as readonly string[]).includes(docType)) {
      throw new HttpError('Jenis dokumen tidak valid.', 400);
    }

    const { data: appRow, error } = await db
      .from('applications')
      .select(
        'id, user_id, cv_storage_path, cv_file_name, transkrip_storage_path, transkrip_file_name, users!inner ( status )'
      )
      .eq('id', appId)
      .maybeSingle();
    if (error) throwPgError(error);
    if (!appRow) throw new HttpError('Data pendaftaran tidak ditemukan.', 404);

    // deno-lint-ignore no-explicit-any
    const owner = Array.isArray((appRow as any).users) ? (appRow as any).users[0] : (appRow as any).users;
    if (!owner || owner.status !== 'Aktif') {
      throw new HttpError('Akun pendaftar belum diaktifkan Admin.', 422);
    }

    const canReadAll = actor.role === 'koordinator' || actor.role === 'kepala';
    const isOwner = actor.role === 'mahasiswa' && appRow.user_id === actor.id;
    if (!canReadAll && !isOwner) {
      throw new HttpError('Anda tidak memiliki izin mengakses dokumen ini.', 403);
    }

    const storagePath = docType === 'cv' ? appRow.cv_storage_path : appRow.transkrip_storage_path;
    const downloadName = sanitizeFilename(
      docType === 'cv' ? appRow.cv_file_name : appRow.transkrip_file_name
    );

    const { data: blob, error: dlErr } = await db.storage.from(STORAGE_BUCKET).download(storagePath);
    if (dlErr || !blob) {
      throw new HttpError('File PDF tidak ditemukan di penyimpanan.', 404);
    }

    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (!hasValidPdfBytes(bytes)) {
      throw new HttpError('File di penyimpanan bukan PDF yang valid.', 502);
    }

    const headers = buildCorsAndSecurityHeaders(origin, {
      'Content-Type': 'application/pdf',
      'Content-Length': String(bytes.byteLength),
      'Content-Disposition': `inline; filename="${downloadName.replace(/"/g, '')}"`,
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    return new Response(bytes, { status: 200, headers });
  }

  const appActionMatch = path.match(
    /^\/applications\/([^/]+)\/(verify|interview-schedule|upgrading-schedule|interview-confirm|grades)$/
  );
  if (appActionMatch && method === 'PATCH') {
    const appId = assertUuidParam(appActionMatch[1], 'ID pendaftaran');
    const action = appActionMatch[2];

    if (action === 'interview-confirm') {
      const { user: actor } = await requireAuth(req, ['mahasiswa']);
      const body = await readJsonBody(req);
      const konfirmasi = body.konfirmasi;
      if (
        typeof konfirmasi !== 'string' ||
        !(ALLOWED_KONFIRMASI as readonly string[]).includes(konfirmasi)
      ) {
        throw new HttpError('Pilihan konfirmasi tidak valid.', 400);
      }

      const { data: appRow } = await db
        .from('applications')
        .select('id, user_id, periode_id, wawancara, diumumkan')
        .eq('id', appId)
        .eq('user_id', actor.id)
        .maybeSingle();

      if (!appRow || !appRow.wawancara) {
        throw new HttpError('Jadwal wawancara tidak ditemukan.', 404);
      }
      const w = appRow.wawancara as Record<string, string>;
      if (w.status === 'Lolos' || appRow.diumumkan || (await isPeriodApproved(db, appRow.periode_id))) {
        throw new HttpError('Tahap wawancara sudah selesai.', 422);
      }
      if (w.konfirmasi === konfirmasi) {
        return jsonResponse(origin, await fetchApplicationById(db, appId));
      }

      const prevKonf = w.konfirmasi || 'Menunggu';
      const nextW = { ...w, konfirmasi };
      const { error: updErr } = await db
        .from('applications')
        .update({ wawancara: nextW })
        .eq('id', appId);
      if (updErr) throwPgError(updErr);

      await pushAudit(db, actor, 'Konfirmasi Wawancara', prevKonf, konfirmasi);
      await pushNotification(
        db,
        null,
        'koordinator',
        konfirmasi === 'Hadir' ? 'Konfirmasi Wawancara' : 'Permintaan Reschedule',
        `${actor.nama}: ${konfirmasi}.`
      );
      return jsonResponse(origin, await fetchApplicationById(db, appId));
    }

    // All remaining actions belong strictly to `koordinator`
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const body = await readJsonBody(req);

    const { data: prev } = await db
      .from('applications')
      .select(
        'id, user_id, periode_id, status_berkas, wawancara, upgrading, status_kelulusan, diumumkan, users!inner ( nama, status )'
      )
      .eq('id', appId)
      .maybeSingle();

    if (!prev) throw new HttpError('Data pendaftar tidak ditemukan.', 404);
    // deno-lint-ignore no-explicit-any
    const owner = Array.isArray((prev as any).users) ? (prev as any).users[0] : (prev as any).users;
    if (!owner || owner.status !== 'Aktif') {
      throw new HttpError('Akun pendaftar belum diaktifkan Admin.', 422);
    }

    const approved = await isPeriodApproved(db, prev.periode_id);

    if (action === 'verify') {
      const statusBerkas = body.statusBerkas;
      if (
        typeof statusBerkas !== 'string' ||
        !(ALLOWED_BERKAS_STATUS as readonly string[]).includes(statusBerkas)
      ) {
        throw new HttpError('Status verifikasi tidak valid.', 400);
      }
      if (approved) {
        throw new HttpError('Verifikasi berkas terkunci setelah jadwal periode ini disahkan.', 422);
      }
      const cleanNote = sanitizeText(body.catatanBerkas || '', 200);

      let nextKelulusan = prev.status_kelulusan;
      let nextDiumumkan = prev.diumumkan;

      if (statusBerkas === 'Tidak Lolos') {
        nextKelulusan = 'Tidak Lulus';
        await removeUserFromPeriodClasses(db, prev.user_id, prev.periode_id);
      } else if (statusBerkas === 'Terverifikasi' && prev.status_berkas === 'Tidak Lolos') {
        nextKelulusan = '';
        nextDiumumkan = false;
      }

      const { error: updErr } = await db
        .from('applications')
        .update({
          status_berkas: statusBerkas,
          catatan_berkas: statusBerkas === 'Terverifikasi' ? '' : cleanNote,
          status_kelulusan: nextKelulusan,
          diumumkan: nextDiumumkan,
        })
        .eq('id', appId);
      if (updErr) throwPgError(updErr);

      await pushAudit(
        db,
        actor,
        'Verifikasi Berkas',
        `${owner.nama}: ${prev.status_berkas}`,
        statusBerkas
      );
      await pushNotification(
        db,
        prev.user_id,
        null,
        'Status Berkas Diperbarui',
        `Berkas Anda berstatus: ${statusBerkas}.`
      );
      return jsonResponse(origin, await fetchApplicationById(db, appId));
    }

    if (action === 'interview-schedule') {
      if (approved) {
        throw new HttpError('Jadwal wawancara terkunci setelah jadwal periode ini disahkan.', 422);
      }
      if (prev.status_berkas !== 'Terverifikasi') {
        throw new HttpError('Verifikasi berkas terlebih dahulu sebelum menjadwalkan wawancara.', 422);
      }
      const tanggal = sanitizeText(body.tanggal, 40);
      const jam = sanitizeText(body.jam, 30);
      const ruang = sanitizeText(body.ruang, 50);
      const pewawancara = sanitizeText(body.pewawancara || 'Tim Seleksi Lab', 60) || 'Tim Seleksi Lab';
      const status = body.status === 'Lolos' ? 'Lolos' : 'Dijadwalkan';
      if (!tanggal || !jam || !ruang) {
        throw new HttpError('Tanggal, waktu, dan ruangan wawancara wajib diisi.', 400);
      }

      const wawancara = { tanggal, jam, ruang, pewawancara, status, konfirmasi: 'Menunggu' };
      const { error: updErr } = await db
        .from('applications')
        .update({ wawancara })
        .eq('id', appId);
      if (updErr) throwPgError(updErr);

      await pushAudit(db, actor, 'Atur Jadwal Wawancara', owner.nama, `${tanggal} ${jam}`);
      await pushNotification(
        db,
        prev.user_id,
        null,
        'Jadwal Wawancara',
        `${tanggal} · ${jam} (${ruang})`
      );
      return jsonResponse(origin, await fetchApplicationById(db, appId));
    }

    if (action === 'upgrading-schedule') {
      if (approved) {
        throw new HttpError('Jadwal upgrading terkunci setelah jadwal periode ini disahkan.', 422);
      }
      if (prev.status_berkas !== 'Terverifikasi') {
        throw new HttpError('Verifikasi berkas terlebih dahulu sebelum menjadwalkan upgrading.', 422);
      }
      const tanggal = sanitizeText(body.tanggal, 40);
      const jam = sanitizeText(body.jam, 30);
      const ruang = sanitizeText(body.ruang, 50);
      const status = body.status === 'Lolos' ? 'Lolos' : 'Dijadwalkan';
      if (!tanggal || !jam || !ruang) {
        throw new HttpError('Tanggal, waktu, dan ruangan upgrading wajib diisi.', 400);
      }

      const upgrading = { tanggal, jam, ruang, status };
      const updateObj: Record<string, unknown> = { upgrading };
      if (prev.wawancara && (prev.wawancara as Record<string, string>).status === 'Dijadwalkan') {
        updateObj.wawancara = { ...(prev.wawancara as Record<string, unknown>), status: 'Lolos' };
      }

      const { error: updErr } = await db.from('applications').update(updateObj).eq('id', appId);
      if (updErr) throwPgError(updErr);

      await pushAudit(db, actor, 'Atur Jadwal Upgrading', owner.nama, `${tanggal} ${jam}`);
      await pushNotification(
        db,
        prev.user_id,
        null,
        'Jadwal Upgrading',
        `${tanggal} · ${jam} (${ruang})`
      );
      return jsonResponse(origin, await fetchApplicationById(db, appId));
    }

    // action === 'grades' — Strict Mass Assignment whitelist
    if (approved) {
      throw new HttpError('Nilai & kelulusan terkunci setelah jadwal periode ini disahkan.', 422);
    }
    if (prev.status_berkas !== 'Terverifikasi') {
      throw new HttpError('Hanya peserta terverifikasi yang dapat dinilai.', 422);
    }

    const keys = Object.keys(body);
    if (keys.length === 0) {
      return jsonResponse(origin, await fetchApplicationById(db, appId));
    }

    const dbUpdates: Record<string, number | string | null> = {};
    const auditPayload: Record<string, number | string> = {};

    for (const key of keys) {
      if (!(ALLOWED_GRADE_FIELDS as readonly string[]).includes(key)) {
        throw new HttpError(`Field "${key}" tidak diizinkan diubah.`, 400);
      }
      const val = body[key];
      if (key === 'statusKelulusan') {
        if (typeof val !== 'string' || !(ALLOWED_KELULUSAN as readonly string[]).includes(val)) {
          throw new HttpError('Status kelulusan tidak valid.', 400);
        }
        dbUpdates.status_kelulusan = val;
        auditPayload.statusKelulusan = val;
      } else {
        const col =
          key === 'nilaiWawancara'
            ? 'nilai_wawancara'
            : key === 'nilaiLatihan'
            ? 'nilai_latihan'
            : 'nilai_tb';
        if (val === '' || val === null || val === undefined) {
          dbUpdates[col] = null;
          auditPayload[key] = '';
        } else {
          const num = Number(val);
          if (!Number.isFinite(num)) {
            throw new HttpError('Nilai harus berupa angka 0–100.', 400);
          }
          const clamped = Math.max(0, Math.min(100, Math.round(num)));
          dbUpdates[col] = clamped;
          auditPayload[key] = clamped;
        }
      }
    }

    if (
      prev.status_kelulusan === 'Lulus' &&
      'status_kelulusan' in dbUpdates &&
      dbUpdates.status_kelulusan !== 'Lulus'
    ) {
      await removeUserFromPeriodClasses(db, prev.user_id, prev.periode_id);
    }

    const { error: updErr } = await db.from('applications').update(dbUpdates).eq('id', appId);
    if (updErr) throwPgError(updErr);

    await pushAudit(
      db,
      actor,
      `Ubah Nilai (${keys.join(', ')})`,
      owner.nama,
      JSON.stringify(auditPayload)
    );
    return jsonResponse(origin, await fetchApplicationById(db, appId));
  }

  /* =========================================================================
   * 5. PRACTICUM SCHEDULE SELECTION (FR-08, FR-09, NFR-09 — ATOMIC)
   * ========================================================================= */
  if (method === 'POST' && path === '/schedules/select') {
    const { user: actor } = await requireAuth(req, ['mahasiswa']);
    const body = await readJsonBody(req);
    const classId = assertUuidParam(String(body.classId || ''), 'ID kelas');

    const { data: selectedClassId, error } = await db.rpc('select_teaching_schedule', {
      p_class_id: classId,
      p_user_id: actor.id,
    });
    if (error) throwPgError(error);
    return jsonResponse(origin, await fetchClassById(db, selectedClassId));
  }

  const schedMatch = path.match(/^\/schedules\/([^/]+)$/);
  if (schedMatch && method === 'DELETE') {
    const { user: actor } = await requireAuth(req, ['mahasiswa']);
    const classId = assertUuidParam(schedMatch[1], 'ID kelas');

    const { data: cls } = await db
      .from('classes')
      .select('id, periode_id, mata_kuliah, kelas')
      .eq('id', classId)
      .maybeSingle();
    if (!cls) throw new HttpError('Kelas tidak ditemukan.', 404);
    if (await isPeriodApproved(db, cls.periode_id)) {
      throw new HttpError('Jadwal periode ini sudah disahkan dan tidak dapat diubah.', 422);
    }

    // DB trigger `trg_guard_approved_class_assistant` also acquires FOR SHARE on period_approvals
    const { data: removed, error: delErr } = await db
      .from('class_assistants')
      .delete()
      .eq('class_id', classId)
      .eq('user_id', actor.id)
      .select('class_id');
    if (delErr) throwPgError(delErr);
    if (!removed || removed.length === 0) {
      throw new HttpError('Anda tidak terdaftar di kelas tersebut.', 404);
    }

    await pushAudit(
      db,
      actor,
      'Batal Jadwal',
      `${cls.mata_kuliah} Kelas ${cls.kelas}`,
      'Dibatalkan'
    );
    return noContentResponse(origin);
  }

  /* =========================================================================
   * 6. APPROVALS & HONORARIUM (FR-10, FR-11, BR-01, BR-10)
   * ========================================================================= */
  if (method === 'GET' && path === '/approvals/current') {
    const { user: actor } = await requireAuth(req);
    const targetPid = await resolvePeriodId(
      db,
      url.searchParams.get('periodeId'),
      actor.role === 'mahasiswa'
    );
    if (!targetPid) return jsonResponse(origin, { ...DEFAULT_APPROVAL });

    const { data, error } = await db
      .from('period_approvals')
      .select('status, tanggal, catatan_revisi, disahkan_oleh')
      .eq('periode_id', targetPid)
      .maybeSingle();
    if (error) throwPgError(error);
    return jsonResponse(origin, mapApproval(data));
  }

  if (method === 'POST' && path === '/approvals/approve') {
    const { user: actor } = await requireAuth(req, ['kepala']);
    const body = await readJsonBody(req);
    const targetPid = await resolvePeriodId(
      db,
      typeof body.periodeId === 'string' ? body.periodeId : null
    );
    if (!targetPid) throw new HttpError('Belum ada periode rekrutmen.', 422);

    const { data, error } = await db.rpc('approve_period_schedules', {
      p_periode_id: targetPid,
      p_actor_id: actor.id,
      p_actor_name: actor.nama,
      p_actor_role: actor.role,
      p_tanggal: formatDateId(),
    });
    if (error) throwPgError(error);
    return jsonResponse(origin, data);
  }

  if (method === 'POST' && path === '/approvals/revise') {
    const { user: actor } = await requireAuth(req, ['kepala']);
    const body = await readJsonBody(req);
    const clean = sanitizeText(body.catatan, 240);
    if (!clean) throw new HttpError('Catatan revisi wajib diisi.', 400);

    const targetPid = await resolvePeriodId(
      db,
      typeof body.periodeId === 'string' ? body.periodeId : null
    );
    if (!targetPid) throw new HttpError('Belum ada periode rekrutmen.', 422);

    const { data: periodRow } = await db
      .from('periods')
      .select('id, nama')
      .eq('id', targetPid)
      .maybeSingle();
    if (!periodRow) throw new HttpError('Periode tidak ditemukan.', 404);

    const { data: curApproval } = await db
      .from('period_approvals')
      .select('status')
      .eq('periode_id', targetPid)
      .maybeSingle();
    const prevStatus = curApproval?.status || 'Menunggu Pengesahan';
    if (prevStatus === 'Disahkan') {
      throw new HttpError('Jadwal yang sudah disahkan tidak dapat dikembalikan untuk revisi.', 422);
    }

    const { count: clsCount } = await db
      .from('classes')
      .select('id', { count: 'exact', head: true })
      .eq('periode_id', targetPid);
    if ((clsCount || 0) === 0) {
      throw new HttpError('Belum ada jadwal praktikum pada periode ini untuk direvisi.', 422);
    }

    const { data: saved, error } = await db
      .from('period_approvals')
      .upsert(
        {
          periode_id: targetPid,
          status: 'Perlu Revisi',
          tanggal: null,
          catatan_revisi: clean,
          disahkan_oleh: null,
          disahkan_oleh_user_id: null,
        },
        { onConflict: 'periode_id' }
      )
      .select('status, tanggal, catatan_revisi, disahkan_oleh')
      .single();
    if (error || !saved) throwPgError(error);

    await pushAudit(db, actor, 'Revisi Daftar', `${periodRow.nama}: ${prevStatus}`, clean);
    await pushNotification(db, null, 'mahasiswa', `Revisi Jadwal (${periodRow.nama})`, clean);
    await pushNotification(db, null, 'koordinator', `Revisi Jadwal (${periodRow.nama})`, clean);
    return jsonResponse(origin, mapApproval(saved));
  }

  if (method === 'GET' && path === '/honorarium/config') {
    await requireAuth(req, ['kepala']);
    const targetPid = await resolvePeriodId(db, url.searchParams.get('periodeId'));
    if (!targetPid) return jsonResponse(origin, { ...DEFAULT_HONOR });

    const { data, error } = await db
      .from('honorarium_configs')
      .select('tarif_per_jam, pertemuan_per_semester')
      .eq('periode_id', targetPid)
      .maybeSingle();
    if (error) throwPgError(error);
    return jsonResponse(origin, mapHonor(data));
  }

  if (method === 'PUT' && path === '/honorarium/tariff') {
    const { user: actor } = await requireAuth(req, ['kepala']);
    const body = await readJsonBody(req);
    const numTarif = Number(body.tarifPerJam);
    const numPert = Number(body.pertemuanPerSemester);

    if (!Number.isInteger(numTarif) || numTarif < 1 || numTarif > 10_000_000) {
      throw new HttpError('Tarif honorarium harus bilangan bulat Rp 1 hingga Rp 10.000.000.', 400);
    }
    if (!Number.isInteger(numPert) || numPert < 1 || numPert > 32) {
      throw new HttpError('Jumlah pertemuan harus bilangan bulat 1 hingga 32.', 400);
    }

    const targetPid = await resolvePeriodId(
      db,
      typeof body.periodeId === 'string' ? body.periodeId : null
    );
    if (!targetPid) throw new HttpError('Belum ada periode rekrutmen.', 422);
    if (!(await isPeriodApproved(db, targetPid))) {
      throw new HttpError(
        'Sahkan daftar asisten periode ini terlebih dahulu sebelum mengatur honorarium.',
        422
      );
    }

    const { data: prev } = await db
      .from('honorarium_configs')
      .select('tarif_per_jam, pertemuan_per_semester')
      .eq('periode_id', targetPid)
      .maybeSingle();

    const { data: saved, error } = await db
      .from('honorarium_configs')
      .upsert(
        {
          periode_id: targetPid,
          tarif_per_jam: numTarif,
          pertemuan_per_semester: numPert,
        },
        { onConflict: 'periode_id' }
      )
      .select('tarif_per_jam, pertemuan_per_semester')
      .single();
    if (error || !saved) throwPgError(error);

    const prevTarif = prev?.tarif_per_jam ?? DEFAULT_HONOR.tarifPerJam;
    const prevPert = prev?.pertemuan_per_semester ?? DEFAULT_HONOR.pertemuanPerSemester;
    await pushAudit(
      db,
      actor,
      'Ubah Tarif Honor',
      `Rp ${prevTarif} (${prevPert}x)`,
      `Rp ${numTarif} (${numPert}x)`
    );
    return jsonResponse(origin, mapHonor(saved));
  }

  /* =========================================================================
   * 7. NOTIFICATIONS & AUDIT LOGS (FR-17, NFR-06)
   * ========================================================================= */
  if (method === 'GET' && path === '/notifications') {
    const { user: actor } = await requireAuth(req);
    const { data: rows, error } = await db
      .from('notifications')
      .select('id, target_user_id, target_role, title, message, created_at')
      .or(`target_user_id.eq.${actor.id},target_role.eq.${actor.role}`)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throwPgError(error);

    const ids = (rows || []).map((n) => n.id);
    const readSet = new Set<string>();
    if (ids.length > 0) {
      const { data: reads } = await db
        .from('notification_reads')
        .select('notification_id')
        .eq('user_id', actor.id)
        .in('notification_id', ids);
      for (const r of reads || []) readSet.add(r.notification_id);
    }

    const mapped = (rows || []).map((n) => ({
      id: n.id,
      targetUserId: n.target_user_id,
      targetRole: n.target_role,
      title: n.title,
      message: n.message,
      read: readSet.has(n.id),
      createdAt: formatTimeWib(n.created_at),
    }));
    return jsonResponse(origin, mapped);
  }

  if (method === 'PATCH' && path === '/notifications/read-all') {
    const { user: actor } = await requireAuth(req);
    const { error } = await db.rpc('mark_all_notifications_read', {
      p_user_id: actor.id,
      p_role: actor.role,
    });
    if (error) throwPgError(error);
    return noContentResponse(origin);
  }

  if (method === 'GET' && path === '/audit-logs') {
    await requireAuth(req, ['admin', 'kepala']);
    const { data, error } = await db
      .from('audit_logs')
      .select('id, actor_name, actor_role, action, old_value, new_value, created_at')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) throwPgError(error);
    return jsonResponse(origin, (data || []).map(mapAuditLog));
  }

  throw new HttpError('Endpoint tidak ditemukan.', 404);
}

function validateClassBody(body: Record<string, unknown>) {
  const rawMin = body.minAsisten === undefined ? 6 : Number(body.minAsisten);
  if (!Number.isFinite(rawMin) || rawMin < 6 || rawMin > 50) {
    throw new HttpError('Minimal asisten harus antara 6 hingga 50 orang.', 400);
  }
  const kodeMk = sanitizeText(body.kodeMk || '', 16).toUpperCase();
  const mataKuliah = sanitizeText(body.mataKuliah, 80);
  const kelas = sanitizeText(body.kelas, 10).toUpperCase();
  const hari = body.hari;
  const jamMulai = body.jamMulai;
  const jamSelesai = body.jamSelesai;
  const lokasi = sanitizeText(body.lokasi || 'Lab System Development', 50) || 'Lab System Development';

  if (!mataKuliah || !kelas) {
    throw new HttpError('Mata kuliah dan kelas wajib diisi.', 400);
  }
  if (!isValidDay(hari)) {
    throw new HttpError('Hari praktikum tidak valid.', 400);
  }
  if (!isValidTime24(jamMulai) || !isValidTime24(jamSelesai)) {
    throw new HttpError('Format jam tidak valid (HH:MM).', 400);
  }
  if (timeToMinutes(jamMulai) >= timeToMinutes(jamSelesai)) {
    throw new HttpError('Jam selesai harus lebih besar dari jam mulai.', 400);
  }

  return {
    kodeMk,
    mataKuliah,
    kelas,
    hari: hari as string,
    jamMulai,
    jamSelesai,
    lokasi,
    minAsisten: Math.round(rawMin),
  };
}

// deno-lint-ignore no-explicit-any
async function removeUserFromPeriodClasses(db: any, userId: string, periodeId: string) {
  const { data: periodClasses } = await db
    .from('classes')
    .select('id')
    .eq('periode_id', periodeId);
  const classIds = (periodClasses || []).map((c: { id: string }) => c.id);
  if (classIds.length > 0) {
    await db
      .from('class_assistants')
      .delete()
      .eq('user_id', userId)
      .in('class_id', classIds);
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  const origin = req.headers.get('origin');
  try {
    return await handleRequest(req);
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse(
        origin,
        {
          message: err.message,
          ...(err.details ? { errors: err.details } : {}),
        },
        err.status
      );
    }
    console.error('[UNHANDLED_ERR]', err instanceof Error ? err.message : String(err));
    return jsonResponse(origin, { message: 'Terjadi kesalahan internal server.' }, 500);
  }
});
