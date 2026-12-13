/**
 * RekrutAslab Turnkey REST API — Single Supabase Edge Function (`api`)
 * URL base: https://<project-ref>.supabase.co/functions/v1/api
 */

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';

import {
  APPLICATION_SELECT,
  AVATAR_BUCKET,
  CLASS_SELECT,
  collectApplicationAvatarPaths,
  collectClassAvatarPaths,
  computeAslabIds,
  DEFAULT_APPROVAL,
  enforceRateLimit,
  fetchActiveSemesterIds,
  fetchApplicationById,
  fetchApprovedSemesterIdSet,
  fetchClassById,
  fetchFinalizedPeriodIdSet,
  fetchPeriodById,
  fetchSemesterById,
  fetchUserSchedulesMap,
  getAdminClient,
  isPeriodFinalized,
  isSemesterApproved,
  isSingleUserAslab,
  mapApplication,
  mapApproval,
  mapAuditLog,
  mapClass,
  mapCourse,
  mapCourseApproval,
  mapCourseDocument,
  mapCriterion,
  mapPeriod,
  mapSemester,
  mapUpgradingSchedule,
  mapUser,
  PRAKTIKUM_DOCS_BUCKET,
  pushAudit,
  pushNotification,
  removeAvatarPaths,
  removeStoragePaths,
  resolveAvatarUrlMap,
  resolvePeriodId,
  resolveSemesterId,
  STORAGE_BUCKET,
  throwPgError,
  type AuthUser,
  type MappedSchedule,
} from './db.ts';
import {
  ALLOWED_BERKAS_STATUS_INPUT,
  ALLOWED_GRADE_FIELDS,
  ALLOWED_KELULUSAN,
  ALLOWED_KONFIRMASI,
  ALLOWED_PERIOD_STATUS,
  buildCorsAndSecurityHeaders,
  computeStudentSemester,
  dummyPasswordVerify,
  formatDateId,
  formatJamRangeWib,
  formatTimeWib,
  generateSaltHex,
  generateSessionToken,
  getClientIp,
  getCohortYearFromNim,
  getIndonesianDayFromIso,
  getTodayIsoWib,
  hashPasswordPbkdf2,
  hasValidPdfBytes,
  HttpError,
  isAllowedOrigin,
  isTimeOverlap,
  isValidDay,
  isValidEmail,
  isValidHumanName,
  isValidIsoDate,
  isValidNimNip,
  isValidRole,
  isValidTime24,
  isValidUnandStudentEmail,
  isValidUuid,
  isVirtualRoom,
  MAX_AVATAR_MULTIPART_BYTES,
  MAX_MULTIPART_BYTES,
  MAX_OCR_FILE_BYTES,
  MAX_OCR_MULTIPART_BYTES,
  MAX_PRAKTIKUM_DOC_MULTIPART_BYTES,
  normalizeCourseKey,
  normalizeRoomKey,
  parseAndValidateSchedules,
  parseScheduleArray,
  parseStrictInt,
  readBoundedBytes,
  readJsonBody,
  sanitizeText,
  SESSION_TTL_MS,
  sha256Hex,
  timeToMinutes,
  toHeaderSafeFilename,
  VALID_DOC_TYPES,
  validateApplicantNimSemester,
  validateIdentityByRole,
  validatePasswordStrength,
  validatePraktikumDocFile,
  validateUploadedAvatar,
  validateUploadedPdf,
  verifyPasswordPbkdf2,
  type CleanScheduleItem,
  type UserRole,
} from './security.ts';

function normalizePathname(rawPathname: string): string {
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

async function requireAuth(req: Request, allowedRoles?: UserRole[]): Promise<{
  user: AuthUser;
  tokenHash: string;
  avatarPath: string | null;
}> {
  const token = extractBearerToken(req);
  if (!token || token.length < 20 || token.length > 256) {
    throw new HttpError('Sesi berakhir. Silakan login kembali.', 401);
  }
  const tokenHash = await sha256Hex(token);
  const db = getAdminClient();

  const { data, error } = await db
    .from('user_sessions')
    .select(
      'token_hash, expires_at, users!inner ( id, nim_nip, nama, email, role, status, is_direct_aslab, avatar_path )'
    )
    .eq('token_hash', tokenHash)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle();

  if (error) {
    console.error('[AUTH_DB_ERR]', error.message);
    throw new HttpError('Layanan autentikasi sedang sibuk. Coba sesaat lagi.', 503);
  }
  if (!data) {
    throw new HttpError('Sesi tidak valid atau sudah berakhir. Silakan login kembali.', 401);
  }

  // deno-lint-ignore no-explicit-any
  const u = Array.isArray((data as any).users) ? (data as any).users[0] : (data as any).users;
  if (!u || !isValidRole(u.role) || u.status !== 'Aktif') {
    await db.from('user_sessions').delete().eq('token_hash', tokenHash);
    throw new HttpError('Akun tidak aktif atau telah dinonaktifkan.', 401);
  }

  const isAslab =
    u.role === 'koordinator'
      ? true
      : u.role === 'mahasiswa'
      ? u.is_direct_aslab
        ? true
        : await isSingleUserAslab(db, u.id)
      : false;

  const user: AuthUser = {
    id: u.id,
    nimNip: u.nim_nip,
    nama: u.nama,
    email: u.email,
    role: u.role,
    status: 'Aktif',
    isAslab,
  };

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    throw new HttpError('Akses ditolak untuk peran Anda.', 403);
  }

  return {
    user,
    tokenHash,
    avatarPath: typeof u.avatar_path === 'string' && u.avatar_path ? u.avatar_path : null,
  };
}

async function parseMultipartForm(
  req: Request,
  maxBytes = MAX_MULTIPART_BYTES,
  tooLargeMsg = 'Total ukuran berkas melebihi batas maksimum.'
): Promise<FormData> {
  const rawCt = req.headers.get('content-type') || '';
  if (!rawCt.toLowerCase().includes('multipart/form-data')) {
    throw new HttpError('Permintaan harus berupa multipart/form-data.', 400);
  }
  // Stream-bounded read guards against chunked/missing Content-Length DoS
  const bytes = await readBoundedBytes(req, maxBytes, tooLargeMsg);
  try {
    const body =
      bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? (bytes.buffer as ArrayBuffer)
        : (bytes.slice().buffer as ArrayBuffer);
    return await new Response(body, { headers: { 'content-type': rawCt } }).formData();
  } catch {
    throw new HttpError('Gagal membaca form unggahan berkas.', 400);
  }
}

function scheduleCleanup(db: ReturnType<typeof getAdminClient>) {
  const nowIso = new Date().toISOString();
  const staleRateIso = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const task = Promise.allSettled([
    db.from('user_sessions').delete().lt('expires_at', nowIso),
    db.from('rate_limits').delete().lt('window_reset_at', staleRateIso),
  ]);
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt && typeof rt.waitUntil === 'function') {
    rt.waitUntil(task);
  } else {
    task.catch(() => {});
  }
}

async function syncExpiredPeriods(db: ReturnType<typeof getAdminClient>): Promise<void> {
  const { error } = await db.rpc('close_expired_periods');
  if (error) console.error('[AUTO_CLOSE_PERIOD_ERR]', error.message);
}

async function handleRequest(req: Request): Promise<Response> {
  const origin = req.headers.get('origin');
  const method = req.method.toUpperCase();

  if (method === 'OPTIONS') {
    if (!isAllowedOrigin(origin)) {
      return new Response(null, { status: 403 });
    }
    return new Response(null, {
      status: 204,
      headers: buildCorsAndSecurityHeaders(origin),
    });
  }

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

  /* 0. HEALTH & PUBLIC */
  if (method === 'GET' && (path === '/' || path === '/health')) {
    return jsonResponse(origin, {
      ok: true,
      service: 'rekrutaslab-api',
      timestamp: new Date().toISOString(),
    });
  }

  if (method === 'GET' && path === '/periods/public') {
    await syncExpiredPeriods(db);
    const { data: openPeriod, error: openErr } = await db
      .from('periods')
      .select('id, nama, label, tanggal_mulai, tanggal_tutup, status, is_finalized')
      .eq('status', 'Dibuka')
      .eq('is_finalized', false)
      .maybeSingle();
    if (openErr) throwPgError(openErr);

    let chosen = openPeriod;
    if (!chosen) {
      const { data: latest, error: latestErr } = await db
        .from('periods')
        .select('id, nama, label, tanggal_mulai, tanggal_tutup, status, is_finalized')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (latestErr) throwPgError(latestErr);
      chosen = latest;
    }

    if (!chosen) return jsonResponse(origin, null);
    const isFinalized = Boolean(chosen.is_finalized);
    const tanggalTutup = String(chosen.tanggal_tutup).slice(0, 10);
    const effectiveStatus = isFinalized
      ? 'Ditutup'
      : chosen.status === 'Dibuka' && tanggalTutup < getTodayIsoWib()
      ? 'Ditutup'
      : chosen.status;
    return jsonResponse(origin, {
      id: chosen.id,
      nama: chosen.nama,
      label: chosen.label,
      tanggalMulai: String(chosen.tanggal_mulai).slice(0, 10),
      tanggalTutup,
      status: effectiveStatus,
      isFinalized,
    });
  }

  if (method === 'POST' && path === '/public/register') {
    const ip = getClientIp(req);
    await enforceRateLimit(db, `reg:ip:min:${ip}`, 5, 60, 'Terlalu banyak percobaan pendaftaran.');
    await enforceRateLimit(db, `reg:ip:hr:${ip}`, 20, 3600, 'Batas pendaftaran sementara tercapai.');

    const fd = await parseMultipartForm(req);
    const cleanNim = sanitizeText(fd.get('nim'), 24);
    const cleanNama = sanitizeText(fd.get('nama'), 80);
    const rawEmail = typeof fd.get('email') === 'string' ? (fd.get('email') as string).trim() : '';
    const cleanEmail = sanitizeText(rawEmail, 100).toLowerCase();
    const rawPassword = fd.get('password');
    const periodeIdRaw = String(fd.get('periode_id') || '').trim();

    const idErr = validateIdentityByRole('mahasiswa', cleanNim, cleanNama, rawEmail, cleanEmail);
    if (idErr) throw new HttpError(idErr, 400);
    const passErr = validatePasswordStrength(rawPassword);
    if (passErr) throw new HttpError(passErr, 400);
    if (!isValidUuid(periodeIdRaw)) throw new HttpError('Periode pendaftaran tidak valid.', 400);

    const cleanSchedules = parseAndValidateSchedules(fd.get('jadwal_kuliah'));

    // Fast DB pre-checks BEFORE reading up to 10 MB of PDF bytes into arrays (L-06)
    await syncExpiredPeriods(db);
    const { data: periodRow, error: perErr } = await db
      .from('periods')
      .select('id, nama, tanggal_mulai, status, tanggal_tutup, is_finalized')
      .eq('id', periodeIdRaw)
      .maybeSingle();
    if (perErr) throwPgError(perErr);
    if (
      !periodRow ||
      periodRow.is_finalized ||
      periodRow.status !== 'Dibuka' ||
      String(periodRow.tanggal_tutup).slice(0, 10) < getTodayIsoWib()
    ) {
      throw new HttpError('Periode pendaftaran sedang ditutup.', 422);
    }
    const nimSemErr = validateApplicantNimSemester(cleanNim, periodRow.nama, periodRow.tanggal_mulai);
    if (nimSemErr) throw new HttpError(nimSemErr, 422);

    const [{ data: dupNim, error: e1 }, { data: dupEmail, error: e2 }] = await Promise.all([
      db.from('users').select('id').ilike('nim_nip', cleanNim).maybeSingle(),
      db.from('users').select('id').eq('email', cleanEmail).maybeSingle(),
    ]);
    if (e1) throwPgError(e1);
    if (e2) throwPgError(e2);
    if (dupNim || dupEmail) {
      throw new HttpError(
        'NIM atau email sudah terdaftar. Jika sudah memiliki akun, silakan masuk.',
        409
      );
    }

    const cv = await validateUploadedPdf(fd.get('cv'), 'CV');
    const tr = await validateUploadedPdf(fd.get('transkrip'), 'Transkrip');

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

      // Committed! Never delete committed PDFs on any subsequent error (M-05)
      uploaded.length = 0;
      scheduleCleanup(db);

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

  /* 1. AUTH */
  if (method === 'POST' && path === '/auth/login') {
    const body = await readJsonBody(req);
    const clean = sanitizeText(body.identifier, 100).toLowerCase();
    const password = body.password;
    if (!clean || typeof password !== 'string' || !password || password.length > 128) {
      throw new HttpError('NIM/Email dan kata sandi wajib diisi.', 400);
    }

    const ip = getClientIp(req);
    await enforceRateLimit(db, `login:ip:${ip}`, 15, 60, 'Terlalu banyak percobaan login.');

    // Validate identifier format BEFORE creating per-identifier rate-limit bucket (H-01)
    const isEmailLookup = clean.includes('@');
    if (isEmailLookup ? !isValidEmail(clean) : !isValidNimNip(clean)) {
      await dummyPasswordVerify(password);
      throw new HttpError('NIM/Email atau kata sandi salah.', 401);
    }

    // Scope identifier bucket to IP + identifier so remote attacker cannot lock out victim IP
    await enforceRateLimit(
      db,
      `login:pair:${ip}:${clean.slice(0, 64)}`,
      8,
      60,
      'Terlalu banyak percobaan untuk akun ini.'
    );

    const { data: userRow, error } = isEmailLookup
      ? await db
          .from('users')
          .select(
            'id, nim_nip, nama, email, role, status, is_direct_aslab, avatar_path, password_salt, password_hash'
          )
          .eq('email', clean)
          .maybeSingle()
      : await db
          .from('users')
          .select(
            'id, nim_nip, nama, email, role, status, is_direct_aslab, avatar_path, password_salt, password_hash'
          )
          .ilike('nim_nip', clean)
          .maybeSingle();
    if (error) throwPgError(error);

    if (!userRow) {
      await dummyPasswordVerify(password);
      throw new HttpError('NIM/Email atau kata sandi salah.', 401);
    }

    // Verify password hash FIRST before revealing Pending/Nonaktif status (anti-enumeration)
    const valid = await verifyPasswordPbkdf2(password, userRow.password_hash, userRow.password_salt);
    if (!valid) {
      throw new HttpError('NIM/Email atau kata sandi salah.', 401);
    }
    if (userRow.status === 'Pending') {
      throw new HttpError('Akun Anda masih menunggu aktivasi dari Admin.', 403);
    }
    if (userRow.status === 'Nonaktif') {
      throw new HttpError(
        'Akun Anda sedang dinonaktifkan oleh Admin. Hubungi pengelola lab untuk mengaktifkan kembali.',
        403
      );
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

    const isAslab =
      userRow.role === 'koordinator'
        ? true
        : userRow.role === 'mahasiswa'
        ? userRow.is_direct_aslab
          ? true
          : await isSingleUserAslab(db, userRow.id)
        : false;

    const avatarMap = await resolveAvatarUrlMap(db, [userRow.avatar_path]);
    scheduleCleanup(db);

    return jsonResponse(origin, {
      token,
      user: {
        id: userRow.id,
        nimNip: userRow.nim_nip,
        nama: userRow.nama,
        email: userRow.email,
        role: userRow.role,
        status: 'Aktif',
        isAslab,
        avatarUrl:
          typeof userRow.avatar_path === 'string' && userRow.avatar_path
            ? avatarMap.get(userRow.avatar_path) || null
            : null,
      },
    });
  }

  if (method === 'POST' && path === '/auth/logout') {
    const token = extractBearerToken(req);
    if (token && token.length >= 20 && token.length <= 256) {
      const tokenHash = await sha256Hex(token);
      const { error } = await db.from('user_sessions').delete().eq('token_hash', tokenHash);
      if (error) throwPgError(error);
    }
    return noContentResponse(origin);
  }

  if (method === 'GET' && path === '/auth/me') {
    const { user, avatarPath } = await requireAuth(req);
    const avatarMap = await resolveAvatarUrlMap(db, [avatarPath]);
    return jsonResponse(origin, {
      ...user,
      avatarUrl: avatarPath ? avatarMap.get(avatarPath) || null : null,
    });
  }

  if (method === 'PATCH' && path === '/auth/profile') {
    const { user: actor, tokenHash } = await requireAuth(req);
    const body = await readJsonBody(req);
    const cleanNama = sanitizeText(body.nama, 80);
    const rawEmail = typeof body.email === 'string' ? body.email.trim() : '';
    const cleanEmail = sanitizeText(rawEmail, 100).toLowerCase();
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    if (!isValidHumanName(cleanNama)) {
      throw new HttpError(
        'Nama lengkap minimal 2 huruf dan hanya boleh berisi huruf, spasi, titik, koma, tanda kutip, atau strip.',
        400
      );
    }
    if (!isValidEmail(rawEmail) || !isValidEmail(cleanEmail) || rawEmail.toLowerCase() !== cleanEmail) {
      throw new HttpError('Format email tidak valid.', 400);
    }
    if (newPassword) {
      await enforceRateLimit(
        db,
        `pwd:${actor.id}`,
        8,
        60,
        'Terlalu banyak percobaan ubah kata sandi.'
      );
      if (!currentPassword || currentPassword.length > 128) {
        throw new HttpError('Masukkan kata sandi saat ini.', 400);
      }
      const passErr = validatePasswordStrength(newPassword);
      if (passErr) throw new HttpError(passErr, 400);
      if (newPassword === currentPassword) {
        throw new HttpError('Kata sandi baru harus berbeda dari kata sandi saat ini.', 400);
      }
    }

    const { data: prev, error: prevErr } = await db
      .from('users')
      .select('id, nim_nip, nama, email, role, status, is_direct_aslab, password_salt, password_hash')
      .eq('id', actor.id)
      .maybeSingle();
    if (prevErr) throwPgError(prevErr);
    if (!prev) throw new HttpError('Akun tidak ditemukan.', 404);

    if (
      prev.role === 'mahasiswa' &&
      cleanEmail !== prev.email &&
      !isValidUnandStudentEmail(cleanEmail)
    ) {
      throw new HttpError('Email mahasiswa wajib menggunakan domain @student.unand.ac.id.', 400);
    }

    const { data: dupEmail, error: dupErr } = await db
      .from('users')
      .select('id')
      .eq('email', cleanEmail)
      .neq('id', actor.id)
      .maybeSingle();
    if (dupErr) throwPgError(dupErr);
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
      .select('id, nim_nip, nama, email, role, status, avatar_path')
      .maybeSingle();
    if (updErr) throwPgError(updErr);
    if (!updated) throw new HttpError('Akun tidak ditemukan.', 404);

    if (newPassword) {
      const { error: revErr } = await db
        .from('user_sessions')
        .delete()
        .eq('user_id', actor.id)
        .neq('token_hash', tokenHash);
      if (revErr) throwPgError(revErr);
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

    const avatarMap = await resolveAvatarUrlMap(db, [updated.avatar_path]);
    return jsonResponse(
      origin,
      mapUser(updated, actor.isAslab ? new Set([actor.id]) : new Set(), avatarMap)
    );
  }

  if (method === 'POST' && path === '/auth/avatar') {
    const { user: actor } = await requireAuth(req);
    await enforceRateLimit(
      db,
      `avatar:u:${actor.id}`,
      10,
      60,
      'Terlalu banyak percobaan unggah foto profil.'
    );

    const fd = await parseMultipartForm(
      req,
      MAX_AVATAR_MULTIPART_BYTES,
      'Ukuran foto profil melebihi batas maksimum 2 MB.'
    );
    const validated = await validateUploadedAvatar(fd.get('avatar'));

    const { data: prev, error: prevErr } = await db
      .from('users')
      .select('id, avatar_path')
      .eq('id', actor.id)
      .maybeSingle();
    if (prevErr) throwPgError(prevErr);
    if (!prev) throw new HttpError('Akun tidak ditemukan.', 404);

    const newPath = `${actor.id.toLowerCase()}/${crypto.randomUUID().toLowerCase()}.${validated.ext}`;
    const { error: upErr } = await db.storage.from(AVATAR_BUCKET).upload(newPath, validated.bytes, {
      contentType: validated.mime,
      upsert: false,
      cacheControl: '3600',
    });
    if (upErr) {
      console.error('[AVATAR_UPLOAD_ERR]', upErr.message);
      throw new HttpError('Gagal mengunggah foto profil.', 500);
    }

    let updatedRow: Record<string, unknown> | null = null;
    try {
      const { data: updated, error: updErr } = await db
        .from('users')
        .update({ avatar_path: newPath })
        .eq('id', actor.id)
        .select('id, nim_nip, nama, email, role, status, avatar_path')
        .maybeSingle();
      if (updErr) throwPgError(updErr);
      if (!updated) throw new HttpError('Akun tidak ditemukan.', 404);
      updatedRow = updated;
    } catch (err) {
      await removeAvatarPaths(db, [newPath]);
      throw err;
    }

    if (prev.avatar_path && prev.avatar_path !== newPath) {
      await removeAvatarPaths(db, [prev.avatar_path]);
    }
    await pushAudit(
      db,
      actor,
      'Ubah Foto Profil',
      prev.avatar_path ? 'Ada foto' : '—',
      `Diperbarui (${validated.sizeLabel})`
    );

    const avatarMap = await resolveAvatarUrlMap(db, [
      typeof updatedRow.avatar_path === 'string' ? updatedRow.avatar_path : null,
    ]);
    return jsonResponse(
      origin,
      mapUser(updatedRow, actor.isAslab ? new Set([actor.id]) : new Set(), avatarMap)
    );
  }

  if (method === 'DELETE' && path === '/auth/avatar') {
    const { user: actor } = await requireAuth(req);
    await enforceRateLimit(
      db,
      `avatar:u:${actor.id}`,
      10,
      60,
      'Terlalu banyak permintaan hapus foto profil.'
    );

    const { data: prev, error: prevErr } = await db
      .from('users')
      .select('id, avatar_path')
      .eq('id', actor.id)
      .maybeSingle();
    if (prevErr) throwPgError(prevErr);
    if (!prev) throw new HttpError('Akun tidak ditemukan.', 404);

    const { data: updated, error: updErr } = await db
      .from('users')
      .update({ avatar_path: null })
      .eq('id', actor.id)
      .select('id, nim_nip, nama, email, role, status, avatar_path')
      .maybeSingle();
    if (updErr) throwPgError(updErr);
    if (!updated) throw new HttpError('Akun tidak ditemukan.', 404);

    if (prev.avatar_path) {
      await removeAvatarPaths(db, [prev.avatar_path]);
      await pushAudit(db, actor, 'Hapus Foto Profil', 'Ada foto', 'Dihapus');
    }

    return jsonResponse(
      origin,
      mapUser(updated, actor.isAslab ? new Set([actor.id]) : new Set())
    );
  }

  /* 1B. PERSONAL ACTIVE CLASS SCHEDULES (mahasiswa & koordinator ONLY; NOT admin/kepala) */
  if (method === 'GET' && path === '/auth/schedules') {
    const { user: actor } = await requireAuth(req, ['mahasiswa', 'koordinator']);
    const [schedMap, { data: meta, error: metaErr }] = await Promise.all([
      fetchUserSchedulesMap(db, [actor.id]),
      db
        .from('users')
        .select('schedules_updated_at, schedules_change_reason')
        .eq('id', actor.id)
        .maybeSingle(),
    ]);
    if (metaErr) throwPgError(metaErr);
    return jsonResponse(origin, {
      schedules: schedMap.get(actor.id) || [],
      updatedAt: meta?.schedules_updated_at || null,
      changeReason: meta?.schedules_change_reason || '',
    });
  }

  if (method === 'PUT' && path === '/auth/schedules') {
    const { user: actor } = await requireAuth(req, ['mahasiswa', 'koordinator']);
    await enforceRateLimit(
      db,
      `sched:u:${actor.id}`,
      10,
      60,
      'Terlalu banyak perubahan jadwal kuliah. Coba sesaat lagi.'
    );

    const body = await readJsonBody(req);
    const alasan = sanitizeText(body.alasan || '', 200);

    const [finalizedPeriodIds, approvedSemesterIds] = await Promise.all([
      fetchFinalizedPeriodIdSet(db),
      fetchApprovedSemesterIdSet(db),
    ]);

    const { data: myApps, error: myAppErr } = await db
      .from('applications')
      .select('id, periode_id, status_berkas, wawancara, diumumkan')
      .eq('user_id', actor.id);
    if (myAppErr) throwPgError(myAppErr);

    const unapprovedApps = (myApps || []).filter((a) => !finalizedPeriodIds.has(a.periode_id));
    const requireAtLeastOne = actor.role === 'mahasiswa' && unapprovedApps.length > 0;
    const cleanSchedules = parseScheduleArray(body.schedules, { allowEmpty: !requireAtLeastOne });

    const { conflicts, conflictingClassIds, conflictingCandidateAppIds, allMyUnapprovedClassIds } =
      await detectPersonalScheduleConflicts(
        db,
        actor.id,
        cleanSchedules,
        approvedSemesterIds,
        finalizedPeriodIds,
        unapprovedApps
      );

    if (conflicts.length > 0 && alasan.length < 5) {
      throw new HttpError(
        'Perubahan jadwal kuliah bentrok dengan agenda lab aktif. Masukkan alasan perubahan minimal 5 karakter.',
        422,
        conflicts,
        undefined,
        'CONFLICT_REASON_REQUIRED'
      );
    }

    const { data: prevSchedRows, error: prevSchedErr } = await db
      .from('user_schedules')
      .select('mata_kuliah, hari, jam_mulai, jam_selesai')
      .eq('user_id', actor.id);
    if (prevSchedErr) throwPgError(prevSchedErr);

    const { error: delErr } = await db.from('user_schedules').delete().eq('user_id', actor.id);
    if (delErr) throwPgError(delErr);

    if (cleanSchedules.length > 0) {
      const insertRows = cleanSchedules.map((s) => ({
        user_id: actor.id,
        mata_kuliah: s.mataKuliah,
        hari: s.hari,
        jam_mulai: s.jamMulai,
        jam_selesai: s.jamSelesai,
      }));
      const { error: insErr } = await db.from('user_schedules').insert(insertRows);
      if (insErr) {
        if (prevSchedRows && prevSchedRows.length > 0) {
          await db.from('user_schedules').insert(
            prevSchedRows.map((r) => ({ ...r, user_id: actor.id }))
          );
        }
        throwPgError(insErr);
      }
    }

    const updatedAt = new Date().toISOString();
    const { error: userUpdErr } = await db
      .from('users')
      .update({
        schedules_updated_at: updatedAt,
        schedules_change_reason: alasan,
      })
      .eq('id', actor.id);
    if (userUpdErr) throwPgError(userUpdErr);

    // Sync student_schedules on UNAPPROVED applications only (never mutate Disahkan archives)
    for (const app of unapprovedApps) {
      const { error: delSsErr } = await db
        .from('student_schedules')
        .delete()
        .eq('application_id', app.id);
      if (delSsErr) throwPgError(delSsErr);
      if (cleanSchedules.length > 0) {
        const { error: insSsErr } = await db.from('student_schedules').insert(
          cleanSchedules.map((s) => ({
            application_id: app.id,
            mata_kuliah: s.mataKuliah,
            hari: s.hari,
            jam_mulai: s.jamMulai,
            jam_selesai: s.jamSelesai,
          }))
        );
        if (insSsErr) throwPgError(insSsErr);
      }
    }

    if (allMyUnapprovedClassIds.length > 0) {
      const nonConflicting = allMyUnapprovedClassIds.filter((cid) => !conflictingClassIds.has(cid));
      if (nonConflicting.length > 0) {
        await db
          .from('class_assistants')
          .update({ conflict_reason: '' })
          .eq('user_id', actor.id)
          .in('class_id', nonConflicting);
      }
      if (conflictingClassIds.size > 0) {
        await db
          .from('class_assistants')
          .update({ conflict_reason: '' })
          .eq('user_id', actor.id)
          .in('class_id', Array.from(conflictingClassIds));
      }
    }

    for (const app of unapprovedApps) {
      if (conflictingCandidateAppIds.has(app.id) && app.wawancara && typeof app.wawancara === 'object') {
        const nextW = {
          ...(app.wawancara as Record<string, unknown>),
          konfirmasi: 'Reschedule',
          rescheduleReason: alasan,
        };
        await db.from('applications').update({ wawancara: nextW }).eq('id', app.id);
      }
    }

    const prevCount = prevSchedRows?.length || 0;
    const summaryNew =
      conflicts.length > 0
        ? `${cleanSchedules.length} matkul (${conflicts.length} bentrok) — Alasan: ${alasan}`
        : `${cleanSchedules.length} matkul${alasan ? ` — ${alasan}` : ''}`;
    await pushAudit(db, actor, 'Ubah Jadwal Kuliah', `${prevCount} matkul`, summaryNew);

    if (conflicts.length > 0) {
      const topLabels = conflicts
        .slice(0, 2)
        .map((c) => c.label)
        .join(', ');
      const extraCnt = conflicts.length > 2 ? ` (+${conflicts.length - 2} lainnya)` : '';
      await pushNotification(
        db,
        null,
        'koordinator',
        'Perubahan Jadwal Kuliah (Bentrok)',
        `${actor.nama} ubah jadwal kuliah (bentrok: ${topLabels}${extraCnt}). Alasan: ${alasan}`
      );
    }

    const freshMap = await fetchUserSchedulesMap(db, [actor.id]);
    return jsonResponse(origin, {
      schedules: freshMap.get(actor.id) || [],
      updatedAt,
      changeReason: alasan,
      conflicts,
    });
  }

  /* 2. ADMIN: USERS & ACTIVATION */
  if (method === 'GET' && path === '/users') {
    await requireAuth(req, ['admin']);
    const { data, error } = await db
      .from('users')
      .select(
        'id, nim_nip, nama, email, role, status, is_direct_aslab, avatar_path, pending_period_id, tanggal_daftar, schedules_updated_at, schedules_change_reason, created_at, pending_period:periods!pending_period_id ( nama )'
      )
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) throwPgError(error);
    const rows = data || [];
    const [aslabIds, avatarMap] = await Promise.all([
      computeAslabIds(db, rows),
      resolveAvatarUrlMap(
        db,
        rows.map((r) => r.avatar_path)
      ),
    ]);
    return jsonResponse(origin, rows.map((row) => mapUser(row, aslabIds, avatarMap)));
  }

  if (method === 'POST' && path === '/users') {
    const { user: actor } = await requireAuth(req, ['admin']);
    const body = await readJsonBody(req);
    const cleanNim = sanitizeText(body.nimNip, 24);
    const cleanNama = sanitizeText(body.nama, 80);
    const rawEmail = typeof body.email === 'string' ? body.email.trim() : '';
    const cleanEmail = sanitizeText(rawEmail, 100).toLowerCase();
    const role = body.role;
    const password = body.password;

    if (!isValidRole(role)) throw new HttpError('Peran akun tidak valid.', 400);
    const idErr = validateIdentityByRole(role, cleanNim, cleanNama, rawEmail, cleanEmail);
    if (idErr) throw new HttpError(idErr, 400);
    const passErr = validatePasswordStrength(password);
    if (passErr) throw new HttpError(passErr, 400);

    const [{ data: dupNim, error: e1 }, { data: dupEmail, error: e2 }] = await Promise.all([
      db.from('users').select('id').ilike('nim_nip', cleanNim).maybeSingle(),
      db.from('users').select('id').eq('email', cleanEmail).maybeSingle(),
    ]);
    if (e1) throwPgError(e1);
    if (e2) throwPgError(e2);
    if (dupNim || dupEmail) throw new HttpError('NIM/NIP atau email sudah terdaftar.', 409);

    const saltHex = generateSaltHex(16);
    const passwordHash = await hashPasswordPbkdf2(password as string, saltHex);

    // Option A: Admin-created mahasiswa is directly eligible as active Aslab (no OR needed)
    const { data: created, error } = await db
      .from('users')
      .insert({
        nim_nip: cleanNim,
        nama: cleanNama,
        email: cleanEmail,
        role,
        status: 'Aktif',
        is_direct_aslab: role === 'mahasiswa',
        password_salt: saltHex,
        password_hash: passwordHash,
      })
      .select('id, nim_nip, nama, email, role, status, is_direct_aslab')
      .single();
    if (error || !created) throwPgError(error);

    await pushAudit(db, actor, 'Tambah Akun', '—', `${cleanNama} (${role})`);
    return jsonResponse(origin, mapUser(created), 201);
  }

  const userActionMatch = path.match(
    /^\/users\/([^/]+)\/(reset-password|approve|reject|deactivate|reactivate)$/
  );
  if (userActionMatch && method === 'POST') {
    const { user: actor } = await requireAuth(req, ['admin']);
    const targetId = assertUuidParam(userActionMatch[1], 'ID akun');
    const action = userActionMatch[2];

    if (action === 'approve') {
      const { data: activated, error: rpcErr } = await db.rpc('approve_pending_user_atomic', {
        p_target_id: targetId,
        p_actor_id: actor.id,
        p_actor_name: actor.nama,
        p_actor_role: actor.role,
      });
      if (rpcErr) throwPgError(rpcErr);
      return jsonResponse(origin, { ...activated, isAslab: false, avatarUrl: null });
    }

    const { data: target, error: targetErr } = await db
      .from('users')
      .select('id, nim_nip, nama, email, role, status, is_direct_aslab, avatar_path, tanggal_daftar')
      .eq('id', targetId)
      .maybeSingle();
    if (targetErr) throwPgError(targetErr);

    if (action === 'deactivate') {
      if (!target) throw new HttpError('Akun tidak ditemukan.', 404);
      if (targetId === actor.id) {
        throw new HttpError('Tidak dapat menonaktifkan akun yang sedang Anda pakai.', 422);
      }
      if (target.status === 'Pending') {
        throw new HttpError(
          'Akun Pending belum aktif. Gunakan tombol Tolak di antrean aktivasi jika ingin membatalkan.',
          422
        );
      }
      if (target.status === 'Nonaktif') {
        const avatarMap = await resolveAvatarUrlMap(db, [target.avatar_path]);
        return jsonResponse(origin, mapUser(target, new Set(), avatarMap));
      }

      const { data: updated, error: updErr } = await db
        .from('users')
        .update({ status: 'Nonaktif' })
        .eq('id', targetId)
        .eq('status', 'Aktif')
        .select('id, nim_nip, nama, email, role, status, is_direct_aslab, avatar_path, tanggal_daftar')
        .maybeSingle();
      if (updErr) throwPgError(updErr);
      if (!updated) throw new HttpError('Akun tidak ditemukan atau sudah dinonaktifkan.', 409);

      const { error: revErr } = await db.from('user_sessions').delete().eq('user_id', targetId);
      if (revErr) throwPgError(revErr);
      await removeUserFromUnapprovedClasses(db, targetId);
      await cleanupUserFromUnfinalizedInterviews(db, targetId);

      await pushAudit(
        db,
        actor,
        'Nonaktifkan Akun',
        `${target.nama} (${target.role}): Aktif`,
        'Nonaktif'
      );
      const avatarMap = await resolveAvatarUrlMap(db, [updated.avatar_path]);
      return jsonResponse(origin, mapUser(updated, new Set(), avatarMap));
    }

    if (action === 'reactivate') {
      if (!target) throw new HttpError('Akun tidak ditemukan.', 404);
      if (target.status !== 'Nonaktif') {
        throw new HttpError('Hanya akun berstatus Nonaktif yang dapat diaktifkan kembali.', 422);
      }

      const { data: updated, error: updErr } = await db
        .from('users')
        .update({ status: 'Aktif' })
        .eq('id', targetId)
        .eq('status', 'Nonaktif')
        .select('id, nim_nip, nama, email, role, status, is_direct_aslab, avatar_path, tanggal_daftar')
        .maybeSingle();
      if (updErr) throwPgError(updErr);
      if (!updated) throw new HttpError('Akun tidak ditemukan atau sudah aktif.', 409);

      const [isAslab, avatarMap] = await Promise.all([
        isSingleUserAslab(db, targetId),
        resolveAvatarUrlMap(db, [updated.avatar_path]),
      ]);
      await pushAudit(
        db,
        actor,
        'Aktifkan Kembali Akun',
        `${target.nama} (${target.role}): Nonaktif`,
        'Aktif'
      );
      return jsonResponse(
        origin,
        mapUser(updated, isAslab ? new Set([targetId]) : new Set(), avatarMap)
      );
    }

    if (action === 'reset-password') {
      if (!target) throw new HttpError('Akun tidak ditemukan.', 404);
      if (targetId === actor.id) {
        throw new HttpError(
          'Gunakan menu Profil (pojok kiri bawah) untuk mengganti kata sandi akun Anda sendiri.',
          422
        );
      }
      if (target.status === 'Pending') {
        throw new HttpError('Aktifkan akun pendaftar terlebih dahulu sebelum mereset password.', 422);
      }
      const body = await readJsonBody(req);
      const passErr = validatePasswordStrength(body.newPassword);
      if (passErr) throw new HttpError(passErr, 400);

      const nextSalt = generateSaltHex(16);
      const nextHash = await hashPasswordPbkdf2(body.newPassword as string, nextSalt);
      const { data: updated, error: updErr } = await db
        .from('users')
        .update({ password_salt: nextSalt, password_hash: nextHash })
        .eq('id', targetId)
        .in('status', ['Aktif', 'Nonaktif'])
        .select('id');
      if (updErr) throwPgError(updErr);
      if (!updated || updated.length === 0) throw new HttpError('Akun tidak ditemukan.', 404);

      const { error: revErr } = await db.from('user_sessions').delete().eq('user_id', targetId);
      if (revErr) throwPgError(revErr);

      await pushAudit(db, actor, 'Reset Password', target.nama, 'Hash & salt password diperbarui');
      return noContentResponse(origin);
    }

    // action === 'reject' — Verify DELETE actually removed a Pending row BEFORE deleting PDFs (C-02!)
    if (!target) throw new HttpError('Pendaftar tidak ditemukan.', 404);
    if (target.status !== 'Pending') {
      throw new HttpError('Hanya akun berstatus Pending yang dapat ditolak lewat antrean.', 422);
    }

    const { data: orphanApps, error: orphanErr } = await db
      .from('applications')
      .select('cv_storage_path, transkrip_storage_path')
      .eq('user_id', targetId);
    if (orphanErr) throwPgError(orphanErr);

    const paths: string[] = [];
    for (const a of orphanApps || []) {
      if (a.cv_storage_path) paths.push(a.cv_storage_path);
      if (a.transkrip_storage_path) paths.push(a.transkrip_storage_path);
    }

    const { data: deleted, error: delErr } = await db
      .from('users')
      .delete()
      .eq('id', targetId)
      .eq('status', 'Pending')
      .select('id');
    if (delErr) throwPgError(delErr);
    if (!deleted || deleted.length === 0) {
      throw new HttpError('Pendaftar sudah diaktifkan atau telah dihapus.', 409);
    }

    await pushAudit(db, actor, 'Tolak Pendaftar', `${target.nama} (${target.nim_nip})`, 'Ditolak & dihapus');
    await Promise.all([removeStoragePaths(db, paths), removeAvatarPaths(db, [target.avatar_path])]);
    return noContentResponse(origin);
  }

  const userIdMatch = path.match(/^\/users\/([^/]+)$/);
  if (userIdMatch && method === 'PATCH') {
    const { user: actor } = await requireAuth(req, ['admin']);
    const targetId = assertUuidParam(userIdMatch[1], 'ID akun');
    const body = await readJsonBody(req);

    const cleanNim = sanitizeText(body.nimNip, 24);
    const cleanNama = sanitizeText(body.nama, 80);
    const rawEmail = typeof body.email === 'string' ? body.email.trim() : '';
    const cleanEmail = sanitizeText(rawEmail, 100).toLowerCase();
    const role = body.role;

    if (!isValidRole(role)) throw new HttpError('Peran akun tidak valid.', 400);

    const { data: prev, error: prevErr } = await db
      .from('users')
      .select('id, nim_nip, nama, email, role, status, is_direct_aslab')
      .eq('id', targetId)
      .maybeSingle();
    if (prevErr) throwPgError(prevErr);
    if (!prev) throw new HttpError('Akun tidak ditemukan.', 404);
    if (prev.status === 'Pending') {
      throw new HttpError('Aktifkan akun pendaftar terlebih dahulu sebelum mengubah data.', 422);
    }

    const idErr = validateIdentityByRole(role, cleanNim, cleanNama, rawEmail, cleanEmail, {
      allowLegacyNim:
        prev.role === 'mahasiswa' && cleanNim.toLowerCase() === String(prev.nim_nip).toLowerCase(),
      allowLegacyEmail: prev.role === 'mahasiswa' && cleanEmail === String(prev.email).toLowerCase(),
    });
    if (idErr) throw new HttpError(idErr, 400);

    if (prev.role === 'admin' && role !== 'admin' && targetId === actor.id) {
      throw new HttpError('Tidak dapat mengubah peran akun Admin yang sedang dipakai.', 422);
    }

    const wasTeachingRole = prev.role === 'mahasiswa' || prev.role === 'koordinator';
    const isTeachingRole = role === 'mahasiswa' || role === 'koordinator';
    if (wasTeachingRole && !isTeachingRole) {
      await assertNotAssignedInApprovedSemester(
        db,
        targetId,
        'Tidak dapat mengubah peran asisten/koordinator yang tercatat pada jadwal semester yang sudah disahkan.'
      );
    }

    const [{ data: dupNim, error: e1 }, { data: dupEmail, error: e2 }] = await Promise.all([
      db.from('users').select('id').ilike('nim_nip', cleanNim).neq('id', targetId).maybeSingle(),
      db.from('users').select('id').eq('email', cleanEmail).neq('id', targetId).maybeSingle(),
    ]);
    if (e1) throwPgError(e1);
    if (e2) throwPgError(e2);
    if (dupNim || dupEmail) throw new HttpError('NIM/NIP atau email sudah dipakai akun lain.', 409);

    const userUpdatePayload: Record<string, unknown> = {
      nim_nip: cleanNim,
      nama: cleanNama,
      email: cleanEmail,
      role,
    };
    if (prev.role === 'koordinator' && role === 'mahasiswa') {
      userUpdatePayload.is_direct_aslab = true;
    }

    const { data: updated, error: updErr } = await db
      .from('users')
      .update(userUpdatePayload)
      .eq('id', targetId)
      .select('id, nim_nip, nama, email, role, status, is_direct_aslab, avatar_path')
      .maybeSingle();
    if (updErr) throwPgError(updErr);
    if (!updated) throw new HttpError('Akun tidak ditemukan.', 404);

    if (wasTeachingRole && !isTeachingRole) {
      await removeUserFromUnapprovedClasses(db, targetId);
    }

    if (prev.role !== role && targetId !== actor.id) {
      const { error: revErr } = await db.from('user_sessions').delete().eq('user_id', targetId);
      if (revErr) throwPgError(revErr);
    }

    const [isAslab, avatarMap] = await Promise.all([
      updated.status === 'Aktif' ? isSingleUserAslab(db, targetId) : Promise.resolve(false),
      resolveAvatarUrlMap(db, [updated.avatar_path]),
    ]);
    await pushAudit(db, actor, 'Edit Akun', `${prev.nama} (${prev.role})`, `${cleanNama} (${role})`);
    return jsonResponse(
      origin,
      mapUser(updated, isAslab ? new Set([targetId]) : new Set(), avatarMap)
    );
  }

  if (userIdMatch && method === 'DELETE') {
    const { user: actor } = await requireAuth(req, ['admin']);
    const targetId = assertUuidParam(userIdMatch[1], 'ID akun');

    if (targetId === actor.id) {
      throw new HttpError('Tidak dapat menghapus akun sendiri.', 422);
    }

    const { data: target, error: targetErr } = await db
      .from('users')
      .select('id, nama, role, status, avatar_path')
      .eq('id', targetId)
      .maybeSingle();
    if (targetErr) throwPgError(targetErr);
    if (!target) throw new HttpError('Akun tidak ditemukan.', 404);
    if (target.status === 'Pending') {
      throw new HttpError('Gunakan tombol Tolak di antrean aktivasi untuk menghapus pendaftar Pending.', 422);
    }

    await assertNotAssignedInApprovedSemester(
      db,
      targetId,
      'Tidak dapat menghapus asisten yang tercatat pada jadwal semester yang sudah disahkan.'
    );

    const { data: orphanApps, error: orphanErr } = await db
      .from('applications')
      .select('cv_storage_path, transkrip_storage_path')
      .eq('user_id', targetId);
    if (orphanErr) throwPgError(orphanErr);

    const paths: string[] = [];
    for (const a of orphanApps || []) {
      if (a.cv_storage_path) paths.push(a.cv_storage_path);
      if (a.transkrip_storage_path) paths.push(a.transkrip_storage_path);
    }

    // DB triggers guard last active admin (H-08) AND approved class_assistants cascade
    const { data: deleted, error: delErr } = await db
      .from('users')
      .delete()
      .eq('id', targetId)
      .in('status', ['Aktif', 'Nonaktif'])
      .select('id');
    if (delErr) throwPgError(delErr);
    if (!deleted || deleted.length === 0) throw new HttpError('Akun tidak ditemukan.', 404);

    await cleanupUserFromUnfinalizedInterviews(db, targetId);
    await pushAudit(db, actor, 'Hapus Akun', `${target.nama} (${target.role})`, 'Dihapus');
    await Promise.all([removeStoragePaths(db, paths), removeAvatarPaths(db, [target.avatar_path])]);
    return noContentResponse(origin);
  }

  /* 3. PERIODS (OR), SEMESTERS (PRAKTIKUM) & CLASSES */
  if (method === 'GET' && path === '/periods') {
    await requireAuth(req);
    await syncExpiredPeriods(db);
    const { data, error } = await db
      .from('periods')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) throwPgError(error);
    return jsonResponse(origin, (data || []).map((row) => mapPeriod(row)));
  }

  if (method === 'POST' && path === '/periods') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const body = await readJsonBody(req);
    const nama = sanitizeText(body.nama, 60);
    const label = sanitizeText(body.label, 90) || sanitizeText(`Rekrutmen Asisten ${nama}`, 90);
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
    if (body.bukaKembali !== undefined && typeof body.bukaKembali !== 'boolean') {
      throw new HttpError('Parameter bukaKembali harus bernilai boolean.', 400);
    }
    const bukaKembali = body.bukaKembali === undefined ? true : body.bukaKembali;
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

  const periodFinalizeMatch = path.match(/^\/periods\/([^/]+)\/finalize$/);
  if (periodFinalizeMatch && method === 'POST') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const periodId = assertUuidParam(periodFinalizeMatch[1], 'ID periode');
    const { data, error } = await db.rpc('finalize_period_atomic', {
      p_id: periodId,
      p_actor_id: actor.id,
      p_actor_name: actor.nama,
      p_actor_role: actor.role,
    });
    if (error) throwPgError(error);
    const mapped = await fetchPeriodById(db, periodId);
    const pendingCount =
      data && typeof data === 'object' && 'pendingCount' in data
        ? Number((data as Record<string, unknown>).pendingCount) || 0
        : 0;
    return jsonResponse(origin, { ...mapped, pendingCount });
  }

  const periodIdMatch = path.match(/^\/periods\/([^/]+)$/);
  if (periodIdMatch && method === 'PATCH') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const periodId = assertUuidParam(periodIdMatch[1], 'ID periode');
    const body = await readJsonBody(req);
    const nama = sanitizeText(body.nama, 60);
    const label = sanitizeText(body.label, 90) || sanitizeText(`Rekrutmen Asisten ${nama}`, 90);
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

    const { data: target, error: targetErr } = await db
      .from('periods')
      .select('id, nama')
      .eq('id', periodId)
      .maybeSingle();
    if (targetErr) throwPgError(targetErr);
    if (!target) throw new HttpError('Periode tidak ditemukan.', 404);

    if (await isPeriodFinalized(db, periodId)) {
      throw new HttpError('Periode OR yang sudah selesai tidak dapat dihapus.', 422);
    }

    // Lean head/count existence checks instead of loading all application rows (M-12)
    const [{ count: activeAppCount, error: e1 }, { count: pendingAppCount, error: e2 }] =
      await Promise.all([
        db
          .from('applications')
          .select('id, users!inner(id)', { count: 'exact', head: true })
          .eq('periode_id', periodId)
          .in('users.status', ['Aktif', 'Nonaktif']),
        db
          .from('applications')
          .select('id, users!inner(id)', { count: 'exact', head: true })
          .eq('periode_id', periodId)
          .eq('users.status', 'Pending'),
      ]);
    if (e1) throwPgError(e1);
    if (e2) throwPgError(e2);

    if ((activeAppCount || 0) > 0) {
      throw new HttpError(
        'Periode OR yang sudah memiliki pendaftar tidak dapat dihapus (tutup atau tandai selesai).',
        422
      );
    }
    if ((pendingAppCount || 0) > 0) {
      throw new HttpError(
        'Periode OR ini masih memiliki pendaftar menunggu aktivasi di panel Admin. Selesaikan antrean terlebih dahulu.',
        422
      );
    }

    const { data: deleted, error: delErr } = await db
      .from('periods')
      .delete()
      .eq('id', periodId)
      .select('id');
    if (delErr) throwPgError(delErr);
    if (!deleted || deleted.length === 0) throw new HttpError('Periode OR tidak ditemukan.', 404);

    await pushAudit(db, actor, 'Hapus Periode OR', target.nama, 'Dihapus');
    return noContentResponse(origin);
  }

  /* 3A. SEMESTERS (PRAKTIKUM) */
  if (method === 'GET' && path === '/semesters') {
    const { user: actor } = await requireAuth(req);
    const { data, error } = await db
      .from('semesters')
      .select('*, semester_approvals ( status )')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) throwPgError(error);
    const maskRevision = actor.role === 'mahasiswa';
    return jsonResponse(
      origin,
      (data || []).map((row) => mapSemester(row, { maskRevision }))
    );
  }

  if (method === 'POST' && path === '/semesters') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const body = await readJsonBody(req);
    const nama = sanitizeText(body.nama, 60);
    const rawMulai =
      body.tanggalMulai === undefined || body.tanggalMulai === null || body.tanggalMulai === ''
        ? null
        : String(body.tanggalMulai).trim();
    const rawSelesai =
      body.tanggalSelesai === undefined || body.tanggalSelesai === null || body.tanggalSelesai === ''
        ? null
        : String(body.tanggalSelesai).trim();

    if (!nama) throw new HttpError('Nama semester wajib diisi.', 400);
    if (rawMulai !== null && !isValidIsoDate(rawMulai)) {
      throw new HttpError('Format tanggal mulai tidak valid (YYYY-MM-DD).', 400);
    }
    if (rawSelesai !== null && !isValidIsoDate(rawSelesai)) {
      throw new HttpError('Format tanggal selesai tidak valid (YYYY-MM-DD).', 400);
    }
    if (rawMulai && rawSelesai && rawMulai > rawSelesai) {
      throw new HttpError('Tanggal selesai harus sama atau setelah tanggal mulai.', 400);
    }

    const { data: createdId, error } = await db.rpc('save_semester_atomic', {
      p_id: null,
      p_nama: nama,
      p_tanggal_mulai: rawMulai,
      p_tanggal_selesai: rawSelesai,
      p_actor_id: actor.id,
      p_actor_name: actor.nama,
      p_actor_role: actor.role,
    });
    if (error) throwPgError(error);
    return jsonResponse(origin, await fetchSemesterById(db, createdId), 201);
  }

  const semesterIdMatch = path.match(/^\/semesters\/([^/]+)$/);
  if (semesterIdMatch && method === 'PATCH') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const semesterId = assertUuidParam(semesterIdMatch[1], 'ID semester');
    const body = await readJsonBody(req);
    const nama = sanitizeText(body.nama, 60);
    const rawMulai =
      body.tanggalMulai === undefined || body.tanggalMulai === null || body.tanggalMulai === ''
        ? null
        : String(body.tanggalMulai).trim();
    const rawSelesai =
      body.tanggalSelesai === undefined || body.tanggalSelesai === null || body.tanggalSelesai === ''
        ? null
        : String(body.tanggalSelesai).trim();

    if (!nama) throw new HttpError('Nama semester wajib diisi.', 400);
    if (rawMulai !== null && !isValidIsoDate(rawMulai)) {
      throw new HttpError('Format tanggal mulai tidak valid (YYYY-MM-DD).', 400);
    }
    if (rawSelesai !== null && !isValidIsoDate(rawSelesai)) {
      throw new HttpError('Format tanggal selesai tidak valid (YYYY-MM-DD).', 400);
    }
    if (rawMulai && rawSelesai && rawMulai > rawSelesai) {
      throw new HttpError('Tanggal selesai harus sama atau setelah tanggal mulai.', 400);
    }

    const { data: updatedId, error } = await db.rpc('save_semester_atomic', {
      p_id: semesterId,
      p_nama: nama,
      p_tanggal_mulai: rawMulai,
      p_tanggal_selesai: rawSelesai,
      p_actor_id: actor.id,
      p_actor_name: actor.nama,
      p_actor_role: actor.role,
    });
    if (error) throwPgError(error);
    return jsonResponse(origin, await fetchSemesterById(db, updatedId));
  }

  if (semesterIdMatch && method === 'DELETE') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const semesterId = assertUuidParam(semesterIdMatch[1], 'ID semester');

    const { data: target, error: targetErr } = await db
      .from('semesters')
      .select('id, nama')
      .eq('id', semesterId)
      .maybeSingle();
    if (targetErr) throwPgError(targetErr);
    if (!target) throw new HttpError('Semester tidak ditemukan.', 404);

    if (await isSemesterApproved(db, semesterId)) {
      throw new HttpError('Semester yang sudah disahkan Kepala Lab tidak dapat dihapus.', 422);
    }

    const { count: clsCount, error: clsErr } = await db
      .from('classes')
      .select('id', { count: 'exact', head: true })
      .eq('semester_id', semesterId);
    if (clsErr) throwPgError(clsErr);
    if ((clsCount || 0) > 0) {
      throw new HttpError(
        'Hapus kelas praktikum di semester ini terlebih dahulu sebelum menghapus semester.',
        422
      );
    }

    const { data: deleted, error: delErr } = await db
      .from('semesters')
      .delete()
      .eq('id', semesterId)
      .select('id');
    if (delErr) throwPgError(delErr);
    if (!deleted || deleted.length === 0) throw new HttpError('Semester tidak ditemukan.', 404);

    await pushAudit(db, actor, 'Hapus Semester', target.nama, 'Dihapus');
    return noContentResponse(origin);
  }

  if (method === 'GET' && path === '/courses') {
    const { user: actor } = await requireAuth(req, ['mahasiswa', 'koordinator', 'kepala']);
    const requestedSid = url.searchParams.get('semesterId') ?? url.searchParams.get('periodeId');
    const targetSid = await resolveSemesterId(db, requestedSid, actor.role === 'mahasiswa');
    if (!targetSid) return jsonResponse(origin, []);

    const { data, error } = await db
      .from('courses')
      .select('id, semester_id, kode_mk, mata_kuliah, sks, semester_matkul, created_at')
      .eq('semester_id', targetSid)
      .order('kode_mk', { ascending: true })
      .order('mata_kuliah', { ascending: true })
      .limit(200);
    if (error) throwPgError(error);
    return jsonResponse(origin, (data || []).map(mapCourse));
  }

  if (method === 'POST' && path === '/courses') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const body = await readJsonBody(req);
    const kodeMk = sanitizeText(body.kodeMk || '', 16).toUpperCase();
    const mataKuliah = sanitizeText(body.mataKuliah, 80);
    if (!mataKuliah) throw new HttpError('Nama mata kuliah wajib diisi.', 400);
    const sks = parseStrictInt(body.sks ?? 2, 1, 6, 'Bobot SKS harus bilangan bulat antara 1 hingga 6.');
    const semesterMatkul = parseStrictInt(
      body.semesterMatkul ?? 1,
      1,
      8,
      'Semester mata kuliah harus bilangan bulat antara 1 hingga 8.'
    );
    const rawSid = body.semesterId ?? body.periodeId;
    const targetSid = await resolveSemesterId(
      db,
      rawSid === undefined || rawSid === null ? null : String(rawSid)
    );
    if (!targetSid) {
      throw new HttpError('Buat semester praktikum terlebih dahulu sebelum menambah mata kuliah.', 422);
    }

    const { data: createdId, error } = await db.rpc('save_course_atomic', {
      p_id: null,
      p_semester_id: targetSid,
      p_kode_mk: kodeMk,
      p_mata_kuliah: mataKuliah,
      p_sks: sks,
      p_semester_matkul: semesterMatkul,
      p_actor_id: actor.id,
      p_actor_name: actor.nama,
      p_actor_role: actor.role,
    });
    if (error) throwPgError(error);
    const { data: row, error: fetchErr } = await db
      .from('courses')
      .select('id, semester_id, kode_mk, mata_kuliah, sks, semester_matkul, created_at')
      .eq('id', createdId)
      .single();
    if (fetchErr || !row) throwPgError(fetchErr);
    return jsonResponse(origin, mapCourse(row), 201);
  }

  const courseIdMatch = path.match(/^\/courses\/([^/]+)$/);
  if (courseIdMatch && method === 'PATCH') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const courseId = assertUuidParam(courseIdMatch[1], 'ID mata kuliah');
    const body = await readJsonBody(req);
    const kodeMk = sanitizeText(body.kodeMk || '', 16).toUpperCase();
    const mataKuliah = sanitizeText(body.mataKuliah, 80);
    if (!mataKuliah) throw new HttpError('Nama mata kuliah wajib diisi.', 400);
    const sks = parseStrictInt(body.sks ?? 2, 1, 6, 'Bobot SKS harus bilangan bulat antara 1 hingga 6.');
    const semesterMatkul = parseStrictInt(
      body.semesterMatkul ?? 1,
      1,
      8,
      'Semester mata kuliah harus bilangan bulat antara 1 hingga 8.'
    );

    const { data: updatedId, error } = await db.rpc('save_course_atomic', {
      p_id: courseId,
      p_semester_id: null,
      p_kode_mk: kodeMk,
      p_mata_kuliah: mataKuliah,
      p_sks: sks,
      p_semester_matkul: semesterMatkul,
      p_actor_id: actor.id,
      p_actor_name: actor.nama,
      p_actor_role: actor.role,
    });
    if (error) throwPgError(error);
    const { data: row, error: fetchErr } = await db
      .from('courses')
      .select('id, semester_id, kode_mk, mata_kuliah, sks, semester_matkul, created_at')
      .eq('id', updatedId)
      .single();
    if (fetchErr || !row) throwPgError(fetchErr);
    return jsonResponse(origin, mapCourse(row));
  }

  if (courseIdMatch && method === 'DELETE') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const courseId = assertUuidParam(courseIdMatch[1], 'ID mata kuliah');

    const { data: target, error: tErr } = await db
      .from('courses')
      .select('id, semester_id, kode_mk, mata_kuliah')
      .eq('id', courseId)
      .maybeSingle();
    if (tErr) throwPgError(tErr);
    if (!target) throw new HttpError('Mata kuliah tidak ditemukan.', 404);
    if (await isSemesterApproved(db, target.semester_id)) {
      throw new HttpError('Mata kuliah tidak dapat dihapus setelah semester ini disahkan.', 422);
    }

    const cKey = normalizeCourseKey(target.kode_mk || '', target.mata_kuliah || '');
    const { data: appr } = await db
      .from('course_approvals')
      .select('status')
      .eq('semester_id', target.semester_id)
      .eq('course_key', cKey)
      .maybeSingle();
    if (appr?.status === 'Disetujui') {
      throw new HttpError('Mata kuliah ini sudah disetujui Kepala Lab dan terkunci.', 422);
    }

    const { count: classCount, error: cntErr } = await db
      .from('classes')
      .select('id', { count: 'exact', head: true })
      .eq('course_id', courseId);
    if (cntErr) throwPgError(cntErr);
    if ((classCount || 0) > 0) {
      throw new HttpError(
        'Hapus seluruh pertemuan pada mata kuliah ini terlebih dahulu sebelum menghapus mata kuliah.',
        422
      );
    }

    const { data: docs } = await db
      .from('course_documents')
      .select('id, storage_path')
      .eq('semester_id', target.semester_id)
      .eq('course_key', cKey);
    const docPaths = (docs || [])
      .map((d: { storage_path?: string }) => d.storage_path)
      .filter((p): p is string => Boolean(p));
    if (docPaths.length > 0) {
      await db.storage.from(PRAKTIKUM_DOCS_BUCKET).remove(docPaths).catch(() => {});
      await db
        .from('course_documents')
        .delete()
        .eq('semester_id', target.semester_id)
        .eq('course_key', cKey);
    }
    await db
      .from('course_approvals')
      .delete()
      .eq('semester_id', target.semester_id)
      .eq('course_key', cKey);

    const { error: delErr } = await db.from('courses').delete().eq('id', courseId);
    if (delErr) throwPgError(delErr);

    await pushAudit(
      db,
      actor,
      'Hapus Mata Kuliah',
      `${target.kode_mk ? `${target.kode_mk} · ` : ''}${target.mata_kuliah}`,
      'Dihapus'
    );
    return noContentResponse(origin);
  }

  if (method === 'GET' && path === '/classes') {
    const { user: actor } = await requireAuth(req, ['mahasiswa', 'koordinator', 'kepala']);
    const requestedSid = url.searchParams.get('semesterId') ?? url.searchParams.get('periodeId');
    const targetSid = await resolveSemesterId(db, requestedSid, actor.role === 'mahasiswa');
    if (!targetSid) return jsonResponse(origin, []);

    const { data, error } = await db
      .from('classes')
      .select(CLASS_SELECT)
      .eq('semester_id', targetSid)
      .order('tanggal', { ascending: true, nullsFirst: false })
      .order('jam_mulai', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(300);
    if (error) throwPgError(error);
    const rows = data || [];
    const avatarMap = await resolveAvatarUrlMap(db, collectClassAvatarPaths(rows));
    return jsonResponse(origin, rows.map((row) => mapClass(row, avatarMap)));
  }

  if (method === 'POST' && path === '/classes') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const body = await readJsonBody(req);
    const clean = validateClassBody(body, { requireDate: true });
    if (clean.tanggal && clean.tanggal < getTodayIsoWib()) {
      throw new HttpError('Tanggal praktikum tidak boleh sebelum hari ini.', 400);
    }
    const rawSid = body.semesterId ?? body.periodeId;
    const targetSid = await resolveSemesterId(
      db,
      rawSid === undefined || rawSid === null ? null : String(rawSid)
    );
    if (!targetSid && !clean.courseId) {
      throw new HttpError('Buat semester praktikum terlebih dahulu sebelum menambah jadwal.', 422);
    }

    const { data: createdId, error } = await db.rpc('save_class_atomic', {
      p_id: null,
      p_semester_id: targetSid,
      p_course_id: clean.courseId,
      p_kode_mk: clean.kodeMk,
      p_mata_kuliah: clean.mataKuliah,
      p_kelas: clean.kelas,
      p_pertemuan_ke: clean.pertemuanKe,
      p_tanggal: clean.tanggal,
      p_hari: clean.hari,
      p_jam_mulai: clean.jamMulai,
      p_jam_selesai: clean.jamSelesai,
      p_lokasi: clean.lokasi,
      p_min_asisten: clean.minAsisten,
      p_max_asisten: clean.maxAsisten,
      p_sks: clean.sks,
      p_semester_matkul: clean.semesterMatkul,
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
    const classId = assertUuidParam(classIdMatch[1], 'ID jadwal');
    await assertClassCourseNotApproved(db, classId);
    const body = await readJsonBody(req);
    const clean = validateClassBody(body, { requireDate: false });
    if (clean.tanggal) {
      const { data: prevCls } = await db
        .from('classes')
        .select('tanggal')
        .eq('id', classId)
        .maybeSingle();
      const prevTgl = prevCls?.tanggal ? String(prevCls.tanggal).slice(0, 10) : '';
      if (clean.tanggal !== prevTgl && clean.tanggal < getTodayIsoWib()) {
        throw new HttpError('Tanggal praktikum tidak boleh diubah ke tanggal yang sudah lewat.', 400);
      }
    }

    const { data: updatedId, error } = await db.rpc('save_class_atomic', {
      p_id: classId,
      p_semester_id: null,
      p_course_id: clean.courseId,
      p_kode_mk: clean.kodeMk,
      p_mata_kuliah: clean.mataKuliah,
      p_kelas: clean.kelas,
      p_pertemuan_ke: clean.pertemuanKe,
      p_tanggal: clean.tanggal,
      p_hari: clean.hari,
      p_jam_mulai: clean.jamMulai,
      p_jam_selesai: clean.jamSelesai,
      p_lokasi: clean.lokasi,
      p_min_asisten: clean.minAsisten,
      p_max_asisten: clean.maxAsisten,
      p_sks: clean.sks,
      p_semester_matkul: clean.semesterMatkul,
      p_actor_id: actor.id,
      p_actor_name: actor.nama,
      p_actor_role: actor.role,
    });
    if (error) throwPgError(error);
    return jsonResponse(origin, await fetchClassById(db, updatedId));
  }

  if (classIdMatch && method === 'DELETE') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const classId = assertUuidParam(classIdMatch[1], 'ID jadwal');

    const { data: target, error: targetErr } = await db
      .from('classes')
      .select('id, semester_id, mata_kuliah, kelas, tanggal, is_completed')
      .eq('id', classId)
      .maybeSingle();
    if (targetErr) throwPgError(targetErr);
    if (!target) throw new HttpError('Jadwal praktikum tidak ditemukan.', 404);
    if (await isSemesterApproved(db, target.semester_id)) {
      throw new HttpError('Jadwal tidak dapat dihapus setelah semester ini disahkan.', 422);
    }
    if (target.is_completed) {
      throw new HttpError('Buka status Selesai terlebih dahulu sebelum menghapus jadwal praktikum.', 422);
    }

    const { data: deleted, error: delErr } = await db
      .from('classes')
      .delete()
      .eq('id', classId)
      .select('id');
    if (delErr) throwPgError(delErr);
    if (!deleted || deleted.length === 0) throw new HttpError('Jadwal praktikum tidak ditemukan.', 404);

    const tglPart = target.tanggal ? ` (${String(target.tanggal).slice(0, 10)})` : '';
    await pushAudit(
      db,
      actor,
      'Hapus Jadwal Praktikum',
      `${target.mata_kuliah} ${target.kelas}${tglPart}`,
      'Dihapus'
    );
    return noContentResponse(origin);
  }

  const classCompleteMatch = path.match(/^\/classes\/([^/]+)\/complete$/);
  if (classCompleteMatch && method === 'PATCH') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const classId = assertUuidParam(classCompleteMatch[1], 'ID jadwal');
    await assertClassCourseNotApproved(db, classId);
    const body = await readJsonBody(req);
    const completed = body.completed === undefined ? true : Boolean(body.completed);
    const { data: updatedClassId, error } = await db.rpc('set_class_completed', {
      p_class_id: classId,
      p_completed: completed,
      p_actor_id: actor.id,
      p_actor_name: actor.nama,
      p_actor_role: actor.role,
    });
    if (error) throwPgError(error);
    return jsonResponse(origin, await fetchClassById(db, updatedClassId));
  }

  const classCandidatesMatch = path.match(/^\/classes\/([^/]+)\/candidates$/);
  if (classCandidatesMatch && method === 'GET') {
    await requireAuth(req, ['koordinator']);
    const classId = assertUuidParam(classCandidatesMatch[1], 'ID kelas');
    const { data: cls, error: clsErr } = await db
      .from('classes')
      .select(
        'id, semester_id, kode_mk, mata_kuliah, kelas, tanggal, hari, jam_mulai, jam_selesai, lokasi, min_asisten, max_asisten, sks, semester_matkul, is_completed, semesters ( nama )'
      )
      .eq('id', classId)
      .maybeSingle();
    if (clsErr) throwPgError(clsErr);
    if (!cls) throw new HttpError('Jadwal praktikum tidak ditemukan.', 404);

    // deno-lint-ignore no-explicit-any
    const semRel = Array.isArray((cls as any).semesters) ? (cls as any).semesters[0] : (cls as any).semesters;
    const semesterNama = String(semRel?.nama || '');
    const clsSks = Math.max(1, Math.min(6, Number(cls.sks) || 2));
    const clsMin = Math.max(1, Math.min(50, Number(cls.min_asisten) || 1));
    const clsMax =
      cls.max_asisten !== null && cls.max_asisten !== undefined ? Number(cls.max_asisten) : null;
    const clsSemMk =
      cls.semester_matkul !== null && cls.semester_matkul !== undefined
        ? Number(cls.semester_matkul)
        : null;

    const [{ data: userRows, error: uErr }, { data: periodClasses, error: pcErr }, approved] =
      await Promise.all([
        db
          .from('users')
          .select('id, nim_nip, nama, role, status, is_direct_aslab, avatar_path')
          .eq('status', 'Aktif')
          .in('role', ['koordinator', 'mahasiswa'])
          .order('nama', { ascending: true })
          .limit(500),
        db
          .from('classes')
          .select(
            'id, mata_kuliah, kelas, tanggal, hari, jam_mulai, jam_selesai, sks, class_assistants ( user_id, assigned_at, users ( id, nim_nip, nama, role, status, avatar_path ) )'
          )
          .eq('semester_id', cls.semester_id)
          .limit(300),
        isSemesterApproved(db, cls.semester_id),
      ]);
    if (uErr) throwPgError(uErr);
    if (pcErr) throwPgError(pcErr);

    const aslabIds = await computeAslabIds(db, userRows || []);
    // deno-lint-ignore no-explicit-any
    const allPeriodClasses = (periodClasses || []) as any[];
    const loadMap = new Map<
      string,
      {
        classCount: number;
        totalSks: number;
        totalMinutes: number;
        otherClasses: Array<{
          id: string;
          mataKuliah: string;
          kelas: string;
          tanggal: string | null;
          hari: string;
          jamMulai: string;
          jamSelesai: string;
        }>;
      }
    >();
    // deno-lint-ignore no-explicit-any
    const currentAssignedRaw: any[] = [];
    const assignedIdSet = new Set<string>();

    for (const pc of allPeriodClasses) {
      const pcSks = Math.max(1, Math.min(6, Number(pc.sks) || 2));
      const dur = Math.max(
        0,
        timeToMinutes(String(pc.jam_selesai || '00:00')) -
          timeToMinutes(String(pc.jam_mulai || '00:00'))
      );
      const rows = Array.isArray(pc.class_assistants) ? pc.class_assistants : [];
      for (const ca of rows) {
        const u = Array.isArray(ca.users) ? ca.users[0] : ca.users;
        const uid = String(ca.user_id || u?.id || '');
        if (!uid) continue;
        const entry = loadMap.get(uid) || {
          classCount: 0,
          totalSks: 0,
          totalMinutes: 0,
          otherClasses: [],
        };
        entry.classCount += 1;
        entry.totalSks += pcSks;
        entry.totalMinutes += dur;
        if (pc.id === cls.id) {
          assignedIdSet.add(uid);
          if (u) {
            currentAssignedRaw.push({
              assigned_at: ca.assigned_at || '',
              u,
            });
          }
        } else {
          entry.otherClasses.push({
            id: pc.id,
            mataKuliah: pc.mata_kuliah,
            kelas: pc.kelas,
            tanggal: pc.tanggal ? String(pc.tanggal).slice(0, 10) : null,
            hari: pc.hari,
            jamMulai: pc.jam_mulai,
            jamSelesai: pc.jam_selesai,
          });
        }
        loadMap.set(uid, entry);
      }
    }

    currentAssignedRaw.sort((a, b) => String(a.assigned_at).localeCompare(String(b.assigned_at)));
    const relevantIds = Array.from(new Set([...aslabIds, ...assignedIdSet]));
    const candidateAvatarPaths = [
      ...currentAssignedRaw.map(({ u }) => u?.avatar_path),
      ...(userRows || []).filter((r) => aslabIds.has(r.id)).map((r) => r.avatar_path),
    ];
    const [liveSchedMap, avatarMap] = await Promise.all([
      fetchUserSchedulesMap(db, relevantIds),
      resolveAvatarUrlMap(db, candidateAvatarPaths),
    ]);
    const missingLiveIds = relevantIds.filter((uid) => (liveSchedMap.get(uid)?.length || 0) === 0);
    const fallbackSchedMap = new Map<
      string,
      Array<{ mataKuliah: string; hari: string; jamMulai: string; jamSelesai: string }>
    >();
    if (missingLiveIds.length > 0) {
      const { data: appRows, error: appErr } = await db
        .from('applications')
        .select('user_id, created_at, student_schedules ( mata_kuliah, hari, jam_mulai, jam_selesai )')
        .in('user_id', missingLiveIds)
        .order('created_at', { ascending: false })
        .limit(1000);
      if (appErr) throwPgError(appErr);
      for (const ar of appRows || []) {
        if (fallbackSchedMap.has(ar.user_id)) continue;
        // deno-lint-ignore no-explicit-any
        const ss = Array.isArray((ar as any).student_schedules) ? (ar as any).student_schedules : [];
        fallbackSchedMap.set(
          ar.user_id,
          // deno-lint-ignore no-explicit-any
          ss.map((s: any) => ({
            mataKuliah: s.mata_kuliah,
            hari: s.hari,
            jamMulai: s.jam_mulai,
            jamSelesai: s.jam_selesai,
          }))
        );
      }
    }

    const evalKrs = (uid: string) => {
      const live = liveSchedMap.get(uid);
      const list = live && live.length > 0 ? live : fallbackSchedMap.get(uid) || [];
      const hits = list.filter(
        (s) =>
          s.hari === cls.hari &&
          isTimeOverlap(s.jamMulai, s.jamSelesai, cls.jam_mulai, cls.jam_selesai)
      );
      const detail =
        hits.length > 0
          ? `Bentrok kuliah: ${hits
              .map(
                (k) =>
                  `"${k.mataKuliah}" (${String(k.jamMulai).replace(':', '.')}–${String(k.jamSelesai).replace(':', '.')})`
              )
              .join(', ')}`
          : '';
      return { scheduleCount: list.length, hasKuliahConflict: hits.length > 0, detail };
    };

    const assigned = currentAssignedRaw.map(({ u }) => {
      const load = loadMap.get(u.id) || {
        classCount: 1,
        totalSks: clsSks,
        totalMinutes: 0,
        otherClasses: [],
      };
      const krs = evalKrs(u.id);
      return {
        id: u.id,
        nim: u.nim_nip,
        nama: u.nama,
        avatarUrl:
          typeof u.avatar_path === 'string' && u.avatar_path
            ? avatarMap.get(u.avatar_path) || null
            : null,
        angkatan: getCohortYearFromNim(u.nim_nip),
        studentSemester: computeStudentSemester(u.nim_nip, semesterNama),
        role: u.role || 'mahasiswa',
        roleLabel: u.role === 'koordinator' ? 'Koordinator Lab' : 'Asisten Lab',
        status: u.status || 'Aktif',
        classCount: load.classCount,
        totalSks: load.totalSks,
        totalMinutes: load.totalMinutes,
        scheduleCount: krs.scheduleCount,
        hasKuliahConflict: krs.hasKuliahConflict,
        conflictDetail: krs.detail,
      };
    });

    const clsTanggal = cls.tanggal ? String(cls.tanggal).slice(0, 10) : null;
    const rankOf = (st: string) =>
      st === 'available' ? 0 : st === 'kuliah_conflict' ? 1 : st === 'praktikum_conflict' ? 2 : 3;
    const candidates = (userRows || [])
      .filter((r) => aslabIds.has(r.id) && !assignedIdSet.has(r.id))
      .map((r) => {
        const load = loadMap.get(r.id) || {
          classCount: 0,
          totalSks: 0,
          totalMinutes: 0,
          otherClasses: [],
        };
        const angkatan = getCohortYearFromNim(r.nim_nip);
        const studentSemester = computeStudentSemester(r.nim_nip, semesterNama);
        const isCohortBlocked =
          clsSemMk !== null && studentSemester !== null && studentSemester <= clsSemMk;

        const teachHit = load.otherClasses.find((oc) => {
          const sameDay =
            clsTanggal && oc.tanggal ? clsTanggal === oc.tanggal : oc.hari === cls.hari;
          return sameDay && isTimeOverlap(oc.jamMulai, oc.jamSelesai, cls.jam_mulai, cls.jam_selesai);
        });
        const krs = evalKrs(r.id);
        let status: 'available' | 'kuliah_conflict' | 'praktikum_conflict' | 'cohort_blocked' =
          'available';
        let conflictDetail = '';
        let overridable = false;
        if (isCohortBlocked) {
          status = 'cohort_blocked';
          conflictDetail = `Semester ${studentSemester}${angkatan ? ` (akt. ${String(angkatan).slice(-2)})` : ''} — wajib di atas semester ${clsSemMk}`;
        } else if (teachHit) {
          status = 'praktikum_conflict';
          const dtPart = teachHit.tanggal ? `${teachHit.tanggal} · ` : '';
          conflictDetail = `Bentrok mengajar ${teachHit.mataKuliah} Kelas ${teachHit.kelas} (${dtPart}${formatJamRangeWib(
            teachHit.jamMulai,
            teachHit.jamSelesai
          )})`;
        } else if (krs.hasKuliahConflict) {
          status = 'kuliah_conflict';
          conflictDetail = krs.detail;
          overridable = true;
        }
        return {
          id: r.id,
          nim: r.nim_nip,
          nama: r.nama,
          avatarUrl:
            typeof r.avatar_path === 'string' && r.avatar_path
              ? avatarMap.get(r.avatar_path) || null
              : null,
          angkatan,
          studentSemester,
          role: r.role,
          roleLabel: r.role === 'koordinator' ? 'Koordinator Lab' : 'Asisten Lab',
          classCount: load.classCount,
          totalSks: load.totalSks,
          totalMinutes: load.totalMinutes,
          scheduleCount: krs.scheduleCount,
          status,
          conflictDetail,
          overridable,
        };
      })
      .sort((a, b) => {
        const rd = rankOf(a.status) - rankOf(b.status);
        if (rd !== 0) return rd;
        if (a.totalSks !== b.totalSks) return a.totalSks - b.totalSks;
        if (a.classCount !== b.classCount) return a.classCount - b.classCount;
        if (a.totalMinutes !== b.totalMinutes) return a.totalMinutes - b.totalMinutes;
        return a.nama.localeCompare(b.nama, 'id');
      });

    return jsonResponse(origin, {
      classId: cls.id,
      semesterId: cls.semester_id,
      semesterNama,
      sks: clsSks,
      minAsisten: clsMin,
      maxAsisten: clsMax,
      semesterMatkul: clsSemMk,
      isApproved: approved,
      isCompleted: Boolean(cls.is_completed),
      isFull: clsMax !== null && assigned.length >= clsMax,
      assigned,
      candidates,
    });
  }

  const classAssistantsMatch = path.match(/^\/classes\/([^/]+)\/assistants$/);
  if (classAssistantsMatch && method === 'POST') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const classId = assertUuidParam(classAssistantsMatch[1], 'ID kelas');
    await assertClassCourseNotApproved(db, classId);
    const body = await readJsonBody(req);
    const targetUserId = assertUuidParam(String(body.userId || ''), 'ID asisten');
    const confirmConflict = body.confirmConflict === true;
    const { data: updatedClassId, error } = await db.rpc('assign_class_assistant', {
      p_class_id: classId,
      p_user_id: targetUserId,
      p_confirm_conflict: confirmConflict,
      p_actor_id: actor.id,
      p_actor_name: actor.nama,
      p_actor_role: actor.role,
    });
    if (error) throwPgError(error);
    return jsonResponse(origin, await fetchClassById(db, updatedClassId), 201);
  }

  const classAssistantUserMatch = path.match(/^\/classes\/([^/]+)\/assistants\/([^/]+)$/);
  if (classAssistantUserMatch && method === 'DELETE') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const classId = assertUuidParam(classAssistantUserMatch[1], 'ID kelas');
    await assertClassCourseNotApproved(db, classId);
    const targetUserId = assertUuidParam(classAssistantUserMatch[2], 'ID asisten');
    const { data: updatedClassId, error } = await db.rpc('remove_class_assistant', {
      p_class_id: classId,
      p_user_id: targetUserId,
      p_actor_id: actor.id,
      p_actor_name: actor.nama,
      p_actor_role: actor.role,
    });
    if (error) throwPgError(error);
    return jsonResponse(origin, await fetchClassById(db, updatedClassId));
  }

  /* 3B. INTERVIEWERS & MASS PERIOD UPGRADING SCHEDULES */
  if (method === 'GET' && path === '/interviewers') {
    await requireAuth(req, ['koordinator']);
    const { data: rows, error } = await db
      .from('users')
      .select('id, nama, role, status, is_direct_aslab, avatar_path')
      .eq('status', 'Aktif')
      .in('role', ['koordinator', 'mahasiswa'])
      .order('nama', { ascending: true })
      .limit(500);
    if (error) throwPgError(error);
    const aslabIds = await computeAslabIds(db, rows || []);
    const eligible = (rows || []).filter((r) => aslabIds.has(r.id));
    const avatarMap = await resolveAvatarUrlMap(
      db,
      eligible.map((r) => r.avatar_path)
    );
    const list = eligible
      .map((r) => ({
        id: r.id,
        nama: r.nama,
        role: r.role,
        roleLabel: r.role === 'koordinator' ? 'Koordinator Lab' : 'Asisten Lab',
        avatarUrl:
          typeof r.avatar_path === 'string' && r.avatar_path
            ? avatarMap.get(r.avatar_path) || null
            : null,
      }))
      .sort((a, b) => {
        if (a.role !== b.role) return a.role === 'koordinator' ? -1 : 1;
        return a.nama.localeCompare(b.nama, 'id');
      });
    return jsonResponse(origin, list);
  }

  if (method === 'GET' && path === '/upgrading-schedules') {
    const { user: actor } = await requireAuth(req, ['mahasiswa', 'koordinator', 'kepala']);
    const targetPid = await resolvePeriodId(
      db,
      url.searchParams.get('periodeId'),
      actor.role === 'mahasiswa'
    );
    if (!targetPid) return jsonResponse(origin, []);

    const { data, error } = await db
      .from('period_upgrading_schedules')
      .select('*')
      .eq('periode_id', targetPid)
      .order('tanggal', { ascending: true })
      .order('jam_mulai', { ascending: true })
      .limit(100);
    if (error) throwPgError(error);
    return jsonResponse(origin, (data || []).map(mapUpgradingSchedule));
  }

  if (method === 'POST' && path === '/upgrading-schedules/preview-conflicts') {
    await requireAuth(req, ['koordinator']);
    const body = await readJsonBody(req);
    const targetPid = await resolvePeriodId(
      db,
      body.periodeId === undefined || body.periodeId === null ? null : String(body.periodeId)
    );
    if (!targetPid) throw new HttpError('Periode tidak ditemukan.', 404);
    const tanggal = String(body.tanggal || '').trim();
    const jamMulai = String(body.jamMulai || '').trim();
    const jamSelesai = String(body.jamSelesai || '').trim();
    const ruang = sanitizeText(body.ruang || 'Lab System Development', 50) || 'Lab System Development';
    const excludeId = body.excludeId ? assertUuidParam(String(body.excludeId), 'ID sesi') : null;

    if (!isValidIsoDate(tanggal)) throw new HttpError('Format tanggal tidak valid (YYYY-MM-DD).', 400);
    if (!isValidTime24(jamMulai) || !isValidTime24(jamSelesai)) {
      throw new HttpError('Format jam tidak valid (HH:MM).', 400);
    }
    if (timeToMinutes(jamMulai) >= timeToMinutes(jamSelesai)) {
      throw new HttpError('Jam selesai harus setelah jam mulai.', 400);
    }

    let publishedAt: string | null = null;
    if (excludeId) {
      const { data: existingRow } = await db
        .from('period_upgrading_schedules')
        .select('created_at')
        .eq('id', excludeId)
        .maybeSingle();
      publishedAt = existingRow?.created_at || null;
    }

    const preview = await checkUpgradingConflicts(db, {
      periodeId: targetPid,
      tanggal,
      jamMulai,
      jamSelesai,
      ruang,
      excludeId,
      publishedAt,
    });
    return jsonResponse(origin, preview);
  }

  if (method === 'POST' && path === '/upgrading-schedules') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const body = await readJsonBody(req);
    const targetPid = await resolvePeriodId(
      db,
      body.periodeId === undefined || body.periodeId === null ? null : String(body.periodeId)
    );
    if (!targetPid) {
      throw new HttpError('Buat periode rekrutmen terlebih dahulu sebelum menjadwalkan upgrading.', 422);
    }
    if (await isPeriodFinalized(db, targetPid)) {
      throw new HttpError('Jadwal upgrading terkunci karena periode OR ini sudah selesai.', 422);
    }

    const judul = sanitizeText(body.judul || 'Upgrading & Magang', 80) || 'Upgrading & Magang';
    const tanggal = String(body.tanggal || '').trim();
    const jamMulai = String(body.jamMulai || '').trim();
    const jamSelesai = String(body.jamSelesai || '').trim();
    const ruang = sanitizeText(body.ruang || 'Lab System Development', 50) || 'Lab System Development';
    const catatan = sanitizeText(body.catatan || '', 200);
    const confirmConflict = body.confirmConflict === true;
    const overrideReason = sanitizeText(body.overrideReason || '', 200);

    if (!isValidIsoDate(tanggal)) throw new HttpError('Format tanggal tidak valid (YYYY-MM-DD).', 400);
    const todayWib = getTodayIsoWib();
    if (tanggal < todayWib) {
      throw new HttpError(`Tanggal upgrading tidak boleh sebelum hari ini (${todayWib}).`, 400);
    }
    if (!isValidTime24(jamMulai) || !isValidTime24(jamSelesai)) {
      throw new HttpError('Format jam tidak valid (HH:MM).', 400);
    }
    if (timeToMinutes(jamMulai) >= timeToMinutes(jamSelesai)) {
      throw new HttpError('Jam selesai harus setelah jam mulai.', 400);
    }

    const check = await checkUpgradingConflicts(db, {
      periodeId: targetPid,
      tanggal,
      jamMulai,
      jamSelesai,
      ruang,
      excludeId: null,
      publishedAt: null,
    });
    if (check.conflicts.length > 0 && !confirmConflict && !overrideReason) {
      throw new HttpError(
        `Terdeteksi ${check.conflicts.length} potensi bentrok pada slot ini. Konfirmasi jika tetap ingin menerbitkan.`,
        422,
        check.conflicts,
        undefined,
        'OVERRIDE_REASON_REQUIRED'
      );
    }

    const { data: created, error } = await db
      .from('period_upgrading_schedules')
      .insert({
        periode_id: targetPid,
        judul,
        tanggal,
        jam_mulai: jamMulai,
        jam_selesai: jamSelesai,
        ruang,
        catatan,
        override_reason: '',
        created_by: actor.id,
      })
      .select('*')
      .single();
    if (error || !created) throwPgError(error);

    const jamLabel = formatJamRangeWib(jamMulai, jamSelesai);
    const hariLabel = getIndonesianDayFromIso(tanggal);
    await pushAudit(
      db,
      actor,
      'Tambah Jadwal Upgrading',
      check.conflicts.length > 0 ? `${check.conflicts.length} potensi bentrok` : '—',
      `${judul} · ${hariLabel}, ${tanggal} ${jamLabel} (${ruang})`
    );
    await pushNotification(
      db,
      null,
      'mahasiswa',
      `Jadwal Upgrading: ${judul}`,
      `${hariLabel}, ${tanggal} · ${jamLabel} (${ruang})`
    );
    return jsonResponse(origin, mapUpgradingSchedule(created), 201);
  }

  const upgradingIdMatch = path.match(/^\/upgrading-schedules\/([^/]+)$/);
  if (upgradingIdMatch && method === 'PATCH') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const upgId = assertUuidParam(upgradingIdMatch[1], 'ID jadwal upgrading');
    const body = await readJsonBody(req);

    const { data: prev, error: prevErr } = await db
      .from('period_upgrading_schedules')
      .select('*')
      .eq('id', upgId)
      .maybeSingle();
    if (prevErr) throwPgError(prevErr);
    if (!prev) throw new HttpError('Jadwal upgrading tidak ditemukan.', 404);
    if (await isPeriodFinalized(db, prev.periode_id)) {
      throw new HttpError('Jadwal upgrading terkunci karena periode OR ini sudah selesai.', 422);
    }

    const judul = sanitizeText(body.judul || prev.judul || 'Upgrading & Magang', 80) || 'Upgrading & Magang';
    const tanggal = String(body.tanggal || prev.tanggal || '').slice(0, 10).trim();
    const jamMulai = String(body.jamMulai || prev.jam_mulai || '').trim();
    const jamSelesai = String(body.jamSelesai || prev.jam_selesai || '').trim();
    const ruang = sanitizeText(body.ruang || prev.ruang || 'Lab System Development', 50) || 'Lab System Development';
    const catatan = sanitizeText(body.catatan !== undefined ? body.catatan : prev.catatan || '', 200);
    const confirmConflict = body.confirmConflict === true;
    const overrideReason = sanitizeText(body.overrideReason || '', 200);

    if (!isValidIsoDate(tanggal)) throw new HttpError('Format tanggal tidak valid (YYYY-MM-DD).', 400);
    const prevTanggal = String(prev.tanggal || '').slice(0, 10);
    const todayWib = getTodayIsoWib();
    if (tanggal !== prevTanggal && tanggal < todayWib) {
      throw new HttpError(`Tanggal upgrading tidak boleh sebelum hari ini (${todayWib}).`, 400);
    }
    if (!isValidTime24(jamMulai) || !isValidTime24(jamSelesai)) {
      throw new HttpError('Format jam tidak valid (HH:MM).', 400);
    }
    if (timeToMinutes(jamMulai) >= timeToMinutes(jamSelesai)) {
      throw new HttpError('Jam selesai harus setelah jam mulai.', 400);
    }

    const check = await checkUpgradingConflicts(db, {
      periodeId: prev.periode_id,
      tanggal,
      jamMulai,
      jamSelesai,
      ruang,
      excludeId: upgId,
      publishedAt: prev.created_at,
    });
    const slotSame =
      tanggal === prevTanggal &&
      jamMulai === prev.jam_mulai &&
      jamSelesai === prev.jam_selesai &&
      normalizeRoomKey(ruang) === normalizeRoomKey(prev.ruang);

    if (check.conflicts.length > 0 && !confirmConflict && !overrideReason && !slotSame) {
      throw new HttpError(
        `Terdeteksi ${check.conflicts.length} potensi bentrok pada slot ini. Konfirmasi jika tetap ingin menyimpan.`,
        422,
        check.conflicts,
        undefined,
        'OVERRIDE_REASON_REQUIRED'
      );
    }

    const { data: updated, error: updErr } = await db
      .from('period_upgrading_schedules')
      .update({
        judul,
        tanggal,
        jam_mulai: jamMulai,
        jam_selesai: jamSelesai,
        ruang,
        catatan,
        override_reason: '',
      })
      .eq('id', upgId)
      .select('*')
      .single();
    if (updErr || !updated) throwPgError(updErr);

    const jamLabel = formatJamRangeWib(jamMulai, jamSelesai);
    const hariLabel = getIndonesianDayFromIso(tanggal);
    await pushAudit(
      db,
      actor,
      'Ubah Jadwal Upgrading',
      `${prev.judul} (${prevTanggal})`,
      `${judul} · ${hariLabel}, ${tanggal} ${jamLabel} (${ruang})`
    );
    await pushNotification(
      db,
      null,
      'mahasiswa',
      `Perubahan Upgrading: ${judul}`,
      `${hariLabel}, ${tanggal} · ${jamLabel} (${ruang})`
    );
    return jsonResponse(origin, mapUpgradingSchedule(updated));
  }

  if (upgradingIdMatch && method === 'DELETE') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const upgId = assertUuidParam(upgradingIdMatch[1], 'ID jadwal upgrading');

    const { data: prev, error: prevErr } = await db
      .from('period_upgrading_schedules')
      .select('id, periode_id, judul, tanggal')
      .eq('id', upgId)
      .maybeSingle();
    if (prevErr) throwPgError(prevErr);
    if (!prev) throw new HttpError('Jadwal upgrading tidak ditemukan.', 404);
    if (await isPeriodFinalized(db, prev.periode_id)) {
      throw new HttpError('Jadwal upgrading terkunci karena periode OR ini sudah selesai.', 422);
    }

    const { error: delErr } = await db
      .from('period_upgrading_schedules')
      .delete()
      .eq('id', upgId);
    if (delErr) throwPgError(delErr);

    await pushAudit(
      db,
      actor,
      'Hapus Jadwal Upgrading',
      `${prev.judul} (${String(prev.tanggal).slice(0, 10)})`,
      'Dihapus'
    );
    return noContentResponse(origin);
  }

  /* 3C. SPK (SAW) CRITERIA PER PERIOD */
  if (method === 'GET' && path === '/criteria') {
    await requireAuth(req, ['koordinator', 'kepala']);
    const targetPid = await resolvePeriodId(db, url.searchParams.get('periodeId'));
    if (!targetPid) return jsonResponse(origin, []);
    const { data, error } = await db
      .from('period_criteria')
      .select('id, periode_id, kode, nama, tipe, bobot, nilai_maks, urutan')
      .eq('periode_id', targetPid)
      .order('urutan', { ascending: true })
      .limit(20);
    if (error) throwPgError(error);
    return jsonResponse(origin, (data || []).map(mapCriterion));
  }

  if (method === 'PUT' && path === '/criteria') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const body = await readJsonBody(req);
    const targetPid = await resolvePeriodId(
      db,
      body.periodeId === undefined || body.periodeId === null ? null : String(body.periodeId)
    );
    if (!targetPid) {
      throw new HttpError('Buat periode rekrutmen terlebih dahulu.', 422);
    }
    if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 10) {
      throw new HttpError('Jumlah kriteria harus antara 1 hingga 10.', 400);
    }
    let totalBobot = 0;
    const seenNames = new Set<string>();
    const cleanItems = body.items.map((raw, idx) => {
      const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
      const id = obj.id ? assertUuidParam(String(obj.id), `ID kriteria baris ${idx + 1}`) : '';
      const nama = sanitizeText(obj.nama, 50);
      if (!nama) throw new HttpError(`Nama kriteria baris ${idx + 1} wajib diisi.`, 400);
      const lower = nama.toLowerCase();
      if (seenNames.has(lower)) {
        throw new HttpError(`Nama kriteria "${nama}" tidak boleh duplikat.`, 409);
      }
      seenNames.add(lower);
      const tipe = String(obj.tipe || 'benefit').trim().toLowerCase();
      if (tipe !== 'benefit' && tipe !== 'cost') {
        throw new HttpError(`Tipe kriteria "${nama}" harus benefit atau cost.`, 400);
      }
      const bobot = parseStrictInt(
        obj.bobot,
        1,
        100,
        `Bobot kriteria "${nama}" harus bilangan bulat antara 1 hingga 100.`
      );
      totalBobot += bobot;
      const rawMax =
        obj.nilaiMaks === undefined || obj.nilaiMaks === null || obj.nilaiMaks === ''
          ? 100
          : obj.nilaiMaks;
      const numMax =
        typeof rawMax === 'number' ? rawMax : Number(String(rawMax).trim().replace(',', '.'));
      if (!Number.isFinite(numMax) || numMax <= 0 || numMax > 100000) {
        throw new HttpError(
          `Nilai maksimum kriteria "${nama}" harus antara 0,01 hingga 100000.`,
          400
        );
      }
      const nilaiMaks = Math.round(numMax * 100) / 100;
      return { ...(id ? { id } : {}), nama, tipe, bobot, nilaiMaks };
    });
    if (totalBobot !== 100) {
      throw new HttpError(
        `Total bobot seluruh kriteria harus tepat 100% (saat ini ${totalBobot}%).`,
        422
      );
    }
    const { data, error } = await db.rpc('save_period_criteria_atomic', {
      p_periode_id: targetPid,
      p_items: cleanItems,
      p_actor_id: actor.id,
      p_actor_name: actor.nama,
      p_actor_role: actor.role,
    });
    if (error) throwPgError(error);
    return jsonResponse(origin, Array.isArray(data) ? data : []);
  }

  /* 4. APPLICATIONS & PDF STREAMING */
  if (method === 'GET' && path === '/applications/me') {
    const { user: actor } = await requireAuth(req, ['mahasiswa']);
    const [{ data, error }, liveMap, finalizedIds] = await Promise.all([
      db
        .from('applications')
        .select(APPLICATION_SELECT)
        .eq('user_id', actor.id)
        .order('created_at', { ascending: false })
        .limit(100),
      fetchUserSchedulesMap(db, [actor.id]),
      fetchFinalizedPeriodIdSet(db),
    ]);
    if (error) throwPgError(error);
    const rows = data || [];
    const avatarMap = await resolveAvatarUrlMap(db, collectApplicationAvatarPaths(rows));
    return jsonResponse(
      origin,
      rows.map((row) =>
        mapApplication(row, {
          maskUnannounced: true,
          isFinalizedPeriod: finalizedIds.has(row.periode_id),
          liveSchedulesByUser: liveMap,
          avatarMap,
        })
      )
    );
  }

  if (method === 'GET' && path === '/applications') {
    const { user: actor } = await requireAuth(req, ['koordinator', 'kepala']);
    const requestedPid = url.searchParams.get('periodeId');
    const targetPid = await resolvePeriodId(db, requestedPid);
    if (!targetPid) return jsonResponse(origin, []);

    const finalized = await isPeriodFinalized(db, targetPid);
    const { data, error } = await db
      .from('applications')
      .select(APPLICATION_SELECT)
      .eq('periode_id', targetPid)
      .eq('users.role', 'mahasiswa')
      .eq('users.status', 'Aktif')
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) throwPgError(error);

    const rows = data || [];
    const [liveMap, avatarMap] = await Promise.all([
      finalized
        ? Promise.resolve(undefined)
        : fetchUserSchedulesMap(
            db,
            rows.map((r) => r.user_id)
          ),
      resolveAvatarUrlMap(db, collectApplicationAvatarPaths(rows)),
    ]);
    return jsonResponse(
      origin,
      rows.map((row) =>
        mapApplication(row, {
          isFinalizedPeriod: finalized,
          includeInternalFeedback: actor.role === 'koordinator',
          liveSchedulesByUser: liveMap,
          avatarMap,
        })
      )
    );
  }

  if (method === 'POST' && path === '/applications') {
    const { user: actor } = await requireAuth(req, ['mahasiswa']);
    await enforceRateLimit(
      db,
      `apply:u:${actor.id}`,
      6,
      60,
      'Terlalu banyak percobaan pengiriman pendaftaran.'
    );

    const fd = await parseMultipartForm(req);
    const periodeIdRaw = String(fd.get('periode_id') || '').trim();
    if (!isValidUuid(periodeIdRaw)) {
      throw new HttpError('Periode pendaftaran tidak valid.', 400);
    }

    const cleanSchedules = parseAndValidateSchedules(fd.get('jadwal_kuliah'));

    // Pre-check Option A eligibility, period & duplicate BEFORE buffering PDF bytes (L-06)
    if (actor.isAslab) {
      throw new HttpError(
        'Anda sudah berstatus Aslab aktif dan otomatis dapat memilih jadwal mengajar tanpa mendaftar ulang.',
        422
      );
    }

    await syncExpiredPeriods(db);
    const { data: periodRow, error: perErr } = await db
      .from('periods')
      .select('id, nama, tanggal_mulai, status, tanggal_tutup, is_finalized')
      .eq('id', periodeIdRaw)
      .maybeSingle();
    if (perErr) throwPgError(perErr);
    if (
      !periodRow ||
      periodRow.is_finalized ||
      periodRow.status !== 'Dibuka' ||
      String(periodRow.tanggal_tutup).slice(0, 10) < getTodayIsoWib()
    ) {
      throw new HttpError('Periode pendaftaran sedang ditutup.', 422);
    }
    const nimSemErr = validateApplicantNimSemester(actor.nimNip, periodRow.nama, periodRow.tanggal_mulai);
    if (nimSemErr) throw new HttpError(nimSemErr, 422);

    const { data: dupApp, error: dupErr } = await db
      .from('applications')
      .select('id')
      .eq('user_id', actor.id)
      .eq('periode_id', periodeIdRaw)
      .maybeSingle();
    if (dupErr) throwPgError(dupErr);
    if (dupApp) throw new HttpError('Anda sudah mendaftar pada periode ini.', 409);

    const cv = await validateUploadedPdf(fd.get('cv'), 'CV');
    const tr = await validateUploadedPdf(fd.get('transkrip'), 'Transkrip');

    const batchKey = crypto.randomUUID();
    const cvPath = `${periodeIdRaw}/${batchKey}/cv-${crypto.randomUUID()}.pdf`;
    const trPath = `${periodeIdRaw}/${batchKey}/transkrip-${crypto.randomUUID()}.pdf`;
    const uploaded: string[] = [];

    let createdAppId = '';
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

      // Committed — clear rollback list BEFORE post-commit sync & read (M-05)
      uploaded.length = 0;
      createdAppId = appId;
    } catch (err) {
      await removeStoragePaths(db, uploaded);
      throw err;
    }

    await db.from('user_schedules').delete().eq('user_id', actor.id);
    if (cleanSchedules.length > 0) {
      await db.from('user_schedules').insert(
        cleanSchedules.map((s) => ({
          user_id: actor.id,
          mata_kuliah: s.mataKuliah,
          hari: s.hari,
          jam_mulai: s.jamMulai,
          jam_selesai: s.jamSelesai,
        }))
      );
    }

    const liveMap = await fetchUserSchedulesMap(db, [actor.id]);
    return jsonResponse(
      origin,
      await fetchApplicationById(db, createdAppId, {
        maskUnannounced: true,
        isFinalizedPeriod: false,
        liveSchedulesByUser: liveMap,
      }),
      201
    );
  }

  if (method === 'POST' && path === '/applications/announce') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const body = await readJsonBody(req);
    const targetPid = await resolvePeriodId(
      db,
      body.periodeId === undefined || body.periodeId === null ? null : String(body.periodeId)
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

  const fileMatch = path.match(/^\/applications\/([^/]+)\/files\/([^/]+)$/);
  if (fileMatch && method === 'GET') {
    const { user: actor } = await requireAuth(req, ['mahasiswa', 'koordinator', 'kepala']);
    await enforceRateLimit(
      db,
      `pdf:u:${actor.id}`,
      30,
      60,
      'Terlalu banyak permintaan pratinjau dokumen.'
    );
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

    // Check authorization FIRST (403) before revealing owner Pending status (422) (L-01)
    const canReadAll = actor.role === 'koordinator' || actor.role === 'kepala';
    const isOwner = actor.role === 'mahasiswa' && appRow.user_id === actor.id;
    if (!canReadAll && !isOwner) {
      throw new HttpError('Anda tidak memiliki izin mengakses dokumen ini.', 403);
    }

    // deno-lint-ignore no-explicit-any
    const owner = Array.isArray((appRow as any).users) ? (appRow as any).users[0] : (appRow as any).users;
    if (!owner || owner.status === 'Pending') {
      throw new HttpError('Akun pendaftar belum diaktifkan Admin.', 422);
    }

    const storagePath = docType === 'cv' ? appRow.cv_storage_path : appRow.transkrip_storage_path;
    const downloadName = toHeaderSafeFilename(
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
      'Content-Disposition': `inline; filename="${downloadName}"`,
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    return new Response(bytes, { status: 200, headers });
  }

  const appActionMatch = path.match(
    /^\/applications\/([^/]+)\/(verify|interview-schedule|interview-status|upgrading-schedule|interview-confirm|grades|feedback)$/
  );
  if (appActionMatch && method === 'PATCH') {
    const appId = assertUuidParam(appActionMatch[1], 'ID pendaftaran');
    const action = appActionMatch[2];

    if (action === 'interview-confirm') {
      const { user: actor } = await requireAuth(req, ['mahasiswa']);
      await enforceRateLimit(
        db,
        `icnf:u:${actor.id}`,
        10,
        60,
        'Terlalu banyak permintaan konfirmasi wawancara.'
      );

      const body = await readJsonBody(req);
      const konfirmasi = body.konfirmasi;
      if (
        typeof konfirmasi !== 'string' ||
        !(ALLOWED_KONFIRMASI as readonly string[]).includes(konfirmasi)
      ) {
        throw new HttpError('Pilihan konfirmasi tidak valid.', 400);
      }

      const { data: appRow, error: appErr } = await db
        .from('applications')
        .select('id, user_id, periode_id, status_berkas, wawancara, diumumkan')
        .eq('id', appId)
        .eq('user_id', actor.id)
        .maybeSingle();
      if (appErr) throwPgError(appErr);

      if (!appRow || !appRow.wawancara) {
        throw new HttpError('Jadwal wawancara tidak ditemukan.', 404);
      }
      if (appRow.status_berkas !== 'Terverifikasi') {
        throw new HttpError('Konfirmasi hanya berlaku untuk berkas yang terverifikasi.', 422);
      }
      const w = appRow.wawancara as Record<string, string>;
      if (
        w.status !== 'Dijadwalkan' ||
        appRow.diumumkan ||
        (await isPeriodFinalized(db, appRow.periode_id))
      ) {
        throw new HttpError('Tahap wawancara sudah selesai.', 422);
      }
      if (w.konfirmasi === konfirmasi) {
        return jsonResponse(origin, await fetchApplicationById(db, appId, { maskUnannounced: true }));
      }

      const prevKonf = w.konfirmasi || 'Menunggu';
      const nextW = { ...w, konfirmasi };
      const { error: updErr } = await db
        .from('applications')
        .update({ wawancara: nextW })
        .eq('id', appId)
        .eq('status_berkas', 'Terverifikasi');
      if (updErr) throwPgError(updErr);

      await pushAudit(db, actor, 'Konfirmasi Wawancara', prevKonf, konfirmasi);
      await pushNotification(
        db,
        null,
        'koordinator',
        konfirmasi === 'Hadir' ? 'Konfirmasi Wawancara' : 'Permintaan Reschedule',
        `${actor.nama}: ${konfirmasi}.`
      );
      return jsonResponse(origin, await fetchApplicationById(db, appId, { maskUnannounced: true }));
    }

    const { user: actor } = await requireAuth(req, ['koordinator']);
    const body = await readJsonBody(req);

    const { data: prev, error: prevErr } = await db
      .from('applications')
      .select(
        'id, user_id, periode_id, status_berkas, catatan_berkas, feedback_berkas, feedback_wawancara, wawancara, upgrading, status_kelulusan, last_announced_status, diumumkan, users!inner ( nama, role, status )'
      )
      .eq('id', appId)
      .maybeSingle();
    if (prevErr) throwPgError(prevErr);

    if (!prev) throw new HttpError('Data pendaftar tidak ditemukan.', 404);
    if (prev.user_id === actor.id) {
      throw new HttpError('Tidak dapat memproses lamaran milik akun Anda sendiri.', 403);
    }
    // deno-lint-ignore no-explicit-any
    const owner = Array.isArray((prev as any).users) ? (prev as any).users[0] : (prev as any).users;
    if (!owner || owner.status !== 'Aktif') {
      throw new HttpError(
        owner?.status === 'Nonaktif'
          ? 'Akun pendaftar sedang dinonaktifkan oleh Admin.'
          : 'Akun pendaftar belum diaktifkan Admin.',
        422
      );
    }

    const finalized = await isPeriodFinalized(db, prev.periode_id);

    if (action === 'verify') {
      const statusBerkas = body.statusBerkas;
      if (
        typeof statusBerkas !== 'string' ||
        !(ALLOWED_BERKAS_STATUS_INPUT as readonly string[]).includes(statusBerkas)
      ) {
        throw new HttpError('Status verifikasi harus Terverifikasi atau Tidak Lolos.', 400);
      }
      if (finalized) {
        throw new HttpError('Verifikasi berkas terkunci karena periode OR ini sudah selesai.', 422);
      }
      const cleanNote = statusBerkas === 'Terverifikasi' ? '' : sanitizeText(body.catatanBerkas || '', 200);
      const hasFeedbackField = Object.prototype.hasOwnProperty.call(body, 'feedbackBerkas');
      const cleanFeedback = hasFeedbackField
        ? sanitizeText(body.feedbackBerkas || '', 500)
        : prev.feedback_berkas || '';

      // Idempotent no-op guard (prevents duplicate notifications/audit rows)
      if (
        prev.status_berkas === statusBerkas &&
        (prev.catatan_berkas || '') === cleanNote &&
        (prev.feedback_berkas || '') === cleanFeedback
      ) {
        return jsonResponse(
          origin,
          await fetchApplicationById(db, appId, { includeInternalFeedback: true })
        );
      }

      let nextKelulusan = prev.status_kelulusan;
      let nextLastAnnounced = prev.last_announced_status || '';
      let nextDiumumkan = prev.diumumkan;
      let nextUpgrading = prev.upgrading;

      if (statusBerkas === 'Tidak Lolos') {
        nextKelulusan = 'Tidak Lulus';
        nextDiumumkan = false;
        nextLastAnnounced = '';
        if (nextUpgrading && typeof nextUpgrading === 'object') {
          nextUpgrading = { ...(nextUpgrading as Record<string, unknown>), status: 'Tidak Lolos' };
        }
      } else if (statusBerkas === 'Terverifikasi' && prev.status_berkas === 'Tidak Lolos') {
        nextKelulusan = '';
        nextDiumumkan = false;
        nextLastAnnounced = '';
        if (nextUpgrading && typeof nextUpgrading === 'object') {
          nextUpgrading = { ...(nextUpgrading as Record<string, unknown>), status: 'Dijadwalkan' };
        }
      }

      // Update application FIRST (guarded by trg_guard_approved_application_update),
      // THEN remove class assignments so student cannot re-pick mid-transition (C-03)
      const { error: updErr } = await db
        .from('applications')
        .update({
          status_berkas: statusBerkas,
          catatan_berkas: cleanNote,
          feedback_berkas: cleanFeedback,
          status_kelulusan: nextKelulusan,
          last_announced_status: nextLastAnnounced,
          diumumkan: nextDiumumkan,
          upgrading: nextUpgrading,
        })
        .eq('id', appId);
      if (updErr) throwPgError(updErr);

      if (statusBerkas === 'Tidak Lolos' && !(await isSingleUserAslab(db, prev.user_id))) {
        await removeUserFromUnapprovedClasses(db, prev.user_id);
      }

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
      return jsonResponse(
        origin,
        await fetchApplicationById(db, appId, { includeInternalFeedback: true })
      );
    }

    if (action === 'feedback') {
      if (finalized) {
        throw new HttpError('Feedback terkunci karena periode OR ini sudah selesai.', 422);
      }
      const updates: Record<string, unknown> = {};
      if (Object.prototype.hasOwnProperty.call(body, 'feedbackBerkas')) {
        updates.feedback_berkas = sanitizeText(body.feedbackBerkas || '', 500);
      }
      if (Object.prototype.hasOwnProperty.call(body, 'feedbackWawancara')) {
        updates.feedback_wawancara = sanitizeText(body.feedbackWawancara || '', 500);
      }
      if (Object.keys(updates).length > 0) {
        const { error: fbErr } = await db
          .from('applications')
          .update(updates)
          .eq('id', appId);
        if (fbErr) throwPgError(fbErr);
      }
      return jsonResponse(
        origin,
        await fetchApplicationById(db, appId, { includeInternalFeedback: true })
      );
    }

    if (action === 'interview-schedule') {
      if (finalized) {
        throw new HttpError('Jadwal wawancara terkunci karena periode OR ini sudah selesai.', 422);
      }
      if (prev.status_berkas !== 'Terverifikasi') {
        throw new HttpError('Verifikasi berkas terlebih dahulu sebelum menjadwalkan wawancara.', 422);
      }
      if (prev.diumumkan) {
        throw new HttpError('Jadwal wawancara tidak dapat diubah setelah hasil diumumkan.', 422);
      }

      const prevW = (prev.wawancara && typeof prev.wawancara === 'object'
        ? prev.wawancara
        : null) as Record<string, unknown> | null;

      const tanggal = String(body.tanggal || '').trim();
      const jamMulai = String(body.jamMulai || '').trim();
      const jamSelesai = String(body.jamSelesai || '').trim();
      const ruang = sanitizeText(body.ruang, 50);
      const confirmConflict = body.confirmConflict === true;
      const overrideReason = sanitizeText(body.overrideReason || '', 200);

      if (!isValidIsoDate(tanggal)) {
        throw new HttpError('Format tanggal wawancara tidak valid (YYYY-MM-DD).', 400);
      }
      const prevTanggal = typeof prevW?.tanggal === 'string' ? prevW.tanggal.slice(0, 10) : '';
      const todayWib = getTodayIsoWib();
      if (tanggal !== prevTanggal && tanggal < todayWib) {
        throw new HttpError(`Tanggal wawancara tidak boleh sebelum hari ini (${todayWib}).`, 400);
      }
      if (!isValidTime24(jamMulai) || !isValidTime24(jamSelesai)) {
        throw new HttpError('Format jam mulai/selesai wawancara tidak valid (HH:MM).', 400);
      }
      if (timeToMinutes(jamMulai) >= timeToMinutes(jamSelesai)) {
        throw new HttpError('Jam selesai wawancara harus setelah jam mulai.', 400);
      }
      if (!ruang) {
        throw new HttpError('Ruangan wawancara wajib diisi.', 400);
      }

      const rawIds: unknown[] = Array.isArray(body.pewawancaraIds) ? body.pewawancaraIds : [];
      const pewawancaraIds = Array.from(
        new Set(rawIds.map((v: unknown) => String(v || '').trim()).filter(Boolean))
      );
      if (pewawancaraIds.length === 0) {
        throw new HttpError('Pilih minimal 1 pewawancara (Koordinator Lab atau Asisten Lab aktif).', 400);
      }
      if (pewawancaraIds.length > 10) {
        throw new HttpError('Maksimal 10 pewawancara per sesi wawancara.', 400);
      }
      for (const pid of pewawancaraIds) {
        if (!isValidUuid(pid)) throw new HttpError('ID pewawancara tidak valid.', 400);
        if (pid === prev.user_id) {
          throw new HttpError('Peserta tidak dapat menjadi pewawancara bagi dirinya sendiri.', 422);
        }
      }

      const { data: intRows, error: intErr } = await db
        .from('users')
        .select('id, nama, role, status, is_direct_aslab')
        .in('id', pewawancaraIds);
      if (intErr) throwPgError(intErr);

      const eligibleAslabIds = await computeAslabIds(db, intRows || []);
      const validById = new Map<string, { id: string; nama: string; role: string }>();
      for (const r of intRows || []) {
        if (
          r.status === 'Aktif' &&
          (r.role === 'koordinator' || r.role === 'mahasiswa') &&
          eligibleAslabIds.has(r.id)
        ) {
          validById.set(r.id, r);
        }
      }
      if (validById.size !== pewawancaraIds.length) {
        throw new HttpError(
          'Salah satu pewawancara tidak aktif atau bukan Koordinator/Asisten Lab.',
          422
        );
      }
      const orderedInterviewers = pewawancaraIds.map((id) => validById.get(id)!);

      const conflicts = await checkInterviewConflicts(db, {
        appId,
        candidateUserId: prev.user_id,
        candidateName: owner.nama,
        periodeId: prev.periode_id,
        tanggal,
        jamMulai,
        jamSelesai,
        ruang,
        interviewers: orderedInterviewers,
      });

      const jam = formatJamRangeWib(jamMulai, jamSelesai);
      const hari = getIndonesianDayFromIso(tanggal);
      const slotUnchanged =
        prevW &&
        prevW.tanggal === tanggal &&
        prevW.jamMulai === jamMulai &&
        prevW.jamSelesai === jamSelesai &&
        normalizeRoomKey(String(prevW.ruang || '')) === normalizeRoomKey(ruang);

      if (conflicts.length > 0 && !confirmConflict && !overrideReason && !slotUnchanged) {
        throw new HttpError(
          `Terdeteksi ${conflicts.length} bentrok jadwal wawancara. Konfirmasi jika tetap ingin menyimpan.`,
          422,
          conflicts,
          undefined,
          'OVERRIDE_REASON_REQUIRED'
        );
      }

      const status =
        body.status === 'Lolos'
          ? 'Lolos'
          : body.status === 'Dijadwalkan'
          ? 'Dijadwalkan'
          : prevW?.status === 'Lolos'
          ? 'Lolos'
          : 'Dijadwalkan';
      const konfirmasi = slotUnchanged ? String(prevW?.konfirmasi || 'Menunggu') : 'Menunggu';
      const pewawancara = orderedInterviewers.map((x) => x.nama).join(', ');

      const wawancara: Record<string, unknown> = {
        tanggal,
        hari,
        jamMulai,
        jamSelesai,
        jam,
        ruang,
        pewawancaraIds,
        pewawancara,
        status,
        konfirmasi,
        overrideReason: '',
        conflictsSummary: conflicts.map((c) => c.detail),
      };
      if (slotUnchanged && typeof prevW?.rescheduleReason === 'string' && prevW.rescheduleReason) {
        wawancara.rescheduleReason = prevW.rescheduleReason;
      }

      const hasIvFeedback = Object.prototype.hasOwnProperty.call(body, 'feedbackWawancara');
      const ivFeedbackVal = hasIvFeedback
        ? sanitizeText(body.feedbackWawancara || '', 500)
        : prev.feedback_wawancara || '';

      const { error: updErr } = await db
        .from('applications')
        .update({ wawancara, feedback_wawancara: ivFeedbackVal })
        .eq('id', appId);
      if (updErr) throwPgError(updErr);

      await pushAudit(
        db,
        actor,
        'Atur Jadwal Wawancara',
        conflicts.length > 0 ? `${owner.nama} (${conflicts.length} bentrok)` : owner.nama,
        `${hari}, ${tanggal} ${jam} (${pewawancara})`
      );
      await pushNotification(
        db,
        prev.user_id,
        null,
        'Jadwal Wawancara',
        `${hari}, ${tanggal} · ${jam} (${ruang})`
      );
      for (const iv of orderedInterviewers) {
        if (iv.id !== actor.id) {
          await pushNotification(
            db,
            iv.id,
            null,
            'Tugas Pewawancara',
            `Wawancara ${owner.nama}: ${hari}, ${tanggal} · ${jam} (${ruang})`
          );
        }
      }

      const liveMap = await fetchUserSchedulesMap(db, [prev.user_id]);
      return jsonResponse(
        origin,
        await fetchApplicationById(db, appId, { isFinalizedPeriod: false, liveSchedulesByUser: liveMap })
      );
    }

    if (action === 'interview-status') {
      if (finalized) {
        throw new HttpError('Status wawancara terkunci karena periode OR ini sudah selesai.', 422);
      }
      if (prev.status_berkas !== 'Terverifikasi') {
        throw new HttpError('Verifikasi berkas terlebih dahulu.', 422);
      }
      if (prev.diumumkan) {
        throw new HttpError('Status wawancara tidak dapat diubah setelah hasil diumumkan.', 422);
      }
      if (!prev.wawancara || typeof prev.wawancara !== 'object') {
        throw new HttpError(
          'Atur jadwal wawancara terlebih dahulu sebelum menandai kelulusan wawancara.',
          422
        );
      }
      const nextStatus = body.status;
      if (nextStatus !== 'Lolos' && nextStatus !== 'Dijadwalkan') {
        throw new HttpError('Status wawancara harus Dijadwalkan atau Lolos.', 400);
      }
      const prevW = prev.wawancara as Record<string, unknown>;
      const prevStatus = String(prevW.status || 'Dijadwalkan');
      if (prevStatus === nextStatus) {
        const liveMap = await fetchUserSchedulesMap(db, [prev.user_id]);
        return jsonResponse(
          origin,
          await fetchApplicationById(db, appId, { isFinalizedPeriod: false, liveSchedulesByUser: liveMap })
        );
      }

      const nextW = { ...prevW, status: nextStatus };
      const { error: updErr } = await db
        .from('applications')
        .update({ wawancara: nextW })
        .eq('id', appId);
      if (updErr) throwPgError(updErr);

      await pushAudit(db, actor, 'Status Wawancara', `${owner.nama}: ${prevStatus}`, nextStatus);
      if (nextStatus === 'Lolos') {
        await pushNotification(
          db,
          prev.user_id,
          null,
          'Lolos Wawancara',
          'Selamat! Anda dinyatakan lolos tahap wawancara. Pantau jadwal upgrading di Status Seleksi.'
        );
      }
      const liveMap = await fetchUserSchedulesMap(db, [prev.user_id]);
      return jsonResponse(
        origin,
        await fetchApplicationById(db, appId, { isFinalizedPeriod: false, liveSchedulesByUser: liveMap })
      );
    }

    if (action === 'upgrading-schedule') {
      if (finalized) {
        throw new HttpError('Jadwal upgrading terkunci karena periode OR ini sudah selesai.', 422);
      }
      if (prev.status_berkas !== 'Terverifikasi') {
        throw new HttpError('Verifikasi berkas terlebih dahulu sebelum menjadwalkan upgrading.', 422);
      }
      if (prev.diumumkan) {
        throw new HttpError('Jadwal upgrading tidak dapat diubah setelah hasil diumumkan.', 422);
      }
      const tanggal = sanitizeText(body.tanggal, 40);
      const jam = sanitizeText(body.jam, 30);
      const ruang = sanitizeText(body.ruang, 50);
      if (!tanggal || !jam || !ruang) {
        throw new HttpError('Tanggal, waktu, dan ruangan upgrading wajib diisi.', 400);
      }

      const prevU = (prev.upgrading && typeof prev.upgrading === 'object'
        ? prev.upgrading
        : null) as Record<string, string> | null;
      const status =
        body.status === 'Lolos'
          ? 'Lolos'
          : body.status === 'Dijadwalkan'
          ? 'Dijadwalkan'
          : prevU?.status === 'Lolos'
          ? 'Lolos'
          : 'Dijadwalkan';

      const upgrading = { tanggal, jam, ruang, status };
      const { error: updErr } = await db.from('applications').update({ upgrading }).eq('id', appId);
      if (updErr) throwPgError(updErr);

      await pushAudit(db, actor, 'Atur Jadwal Upgrading', owner.nama, `${tanggal} ${jam}`);
      await pushNotification(
        db,
        prev.user_id,
        null,
        'Jadwal Upgrading',
        `${tanggal} · ${jam} (${ruang})`
      );
      const liveMap = await fetchUserSchedulesMap(db, [prev.user_id]);
      return jsonResponse(
        origin,
        await fetchApplicationById(db, appId, { isFinalizedPeriod: false, liveSchedulesByUser: liveMap })
      );
    }

    // action === 'grades'
    if (finalized) {
      throw new HttpError('Nilai & kelulusan terkunci karena periode OR ini sudah selesai.', 422);
    }
    if (prev.status_berkas !== 'Terverifikasi') {
      throw new HttpError('Hanya peserta terverifikasi yang dapat dinilai.', 422);
    }

    const keys = Object.keys(body);
    if (keys.length === 0) {
      return jsonResponse(origin, await fetchApplicationById(db, appId));
    }

    const dbUpdates: Record<string, unknown> = {};
    const auditPayload: Record<string, number | string> = {};
    const deleteScoreIds: string[] = [];
    const upsertScoreRows: Array<{
      application_id: string;
      criterion_id: string;
      nilai: number;
      updated_at: string;
    }> = [];

    for (const key of keys) {
      if (key === 'scores') {
        const val = body.scores;
        if (!val || typeof val !== 'object' || Array.isArray(val)) {
          throw new HttpError('Format skor kriteria tidak valid.', 400);
        }
        const entries = Object.entries(val as Record<string, unknown>);
        if (entries.length > 20) {
          throw new HttpError('Jumlah skor melebihi batas maksimum.', 400);
        }
        if (entries.length === 0) continue;
        const { data: critRows, error: critErr } = await db
          .from('period_criteria')
          .select('id, kode, nama, nilai_maks, legacy_field')
          .eq('periode_id', prev.periode_id);
        if (critErr) throwPgError(critErr);
        const critById = new Map<
          string,
          { id: string; kode: string; nama: string; nilai_maks: number | string; legacy_field: string | null }
        >();
        // deno-lint-ignore no-explicit-any
        for (const c of (critRows || []) as any[]) {
          critById.set(String(c.id), c);
        }
        const nowIso = new Date().toISOString();
        for (const [rawCid, rawScore] of entries) {
          const cid = assertUuidParam(rawCid, 'ID kriteria');
          const crit = critById.get(cid);
          if (!crit) {
            throw new HttpError('Kriteria penilaian tidak ditemukan pada periode ini.', 404);
          }
          const legacyCol =
            crit.legacy_field === 'nilaiWawancara'
              ? 'nilai_wawancara'
              : crit.legacy_field === 'nilaiLatihan'
              ? 'nilai_latihan'
              : crit.legacy_field === 'nilaiTB'
              ? 'nilai_tb'
              : null;
          if (
            rawScore === '' ||
            rawScore === null ||
            rawScore === undefined ||
            (typeof rawScore === 'string' && rawScore.trim() === '')
          ) {
            deleteScoreIds.push(cid);
            auditPayload[String(crit.kode)] = '';
            if (legacyCol) dbUpdates[legacyCol] = null;
          } else {
            const maxVal = Number(crit.nilai_maks) || 100;
            const parsedNum =
              typeof rawScore === 'number'
                ? rawScore
                : Number(String(rawScore).trim().replace(',', '.'));
            if (!Number.isFinite(parsedNum) || parsedNum < 0 || parsedNum > maxVal) {
              throw new HttpError(
                `Nilai "${crit.nama}" harus antara 0 hingga ${maxVal}.`,
                400
              );
            }
            const rounded = Math.round(parsedNum * 100) / 100;
            upsertScoreRows.push({
              application_id: appId,
              criterion_id: cid,
              nilai: rounded,
              updated_at: nowIso,
            });
            auditPayload[String(crit.kode)] = rounded;
            if (legacyCol) dbUpdates[legacyCol] = Math.min(100, Math.max(0, Math.round(rounded)));
          }
        }
        continue;
      }

      if (!(ALLOWED_GRADE_FIELDS as readonly string[]).includes(key)) {
        const safeKey = sanitizeText(key, 40) || 'unknown';
        throw new HttpError(`Field "${safeKey}" tidak diizinkan diubah.`, 400);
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
        if (val === '' || val === null || val === undefined || (typeof val === 'string' && val.trim() === '')) {
          dbUpdates[col] = null;
          auditPayload[key] = '';
        } else {
          const parsed = parseStrictInt(val, 0, 100, 'Nilai harus bilangan bulat antara 0 hingga 100.');
          dbUpdates[col] = parsed;
          auditPayload[key] = parsed;
        }
      }
    }

    // M-01: Whenever status_kelulusan changes, reset diumumkan so student can't pick schedules before announce
    const statusChanged =
      'status_kelulusan' in dbUpdates && dbUpdates.status_kelulusan !== prev.status_kelulusan;
    if (statusChanged) {
      dbUpdates.diumumkan = false;
      if (dbUpdates.status_kelulusan === '') {
        dbUpdates.last_announced_status = '';
        if (prev.upgrading && typeof prev.upgrading === 'object') {
          dbUpdates.upgrading = { ...(prev.upgrading as Record<string, unknown>), status: 'Dijadwalkan' };
        }
      }
    }

    if (deleteScoreIds.length > 0) {
      const { error: delScErr } = await db
        .from('application_scores')
        .delete()
        .eq('application_id', appId)
        .in('criterion_id', deleteScoreIds);
      if (delScErr) throwPgError(delScErr);
    }
    if (upsertScoreRows.length > 0) {
      const { error: upsScErr } = await db
        .from('application_scores')
        .upsert(upsertScoreRows, { onConflict: 'application_id,criterion_id' });
      if (upsScErr) throwPgError(upsScErr);
    }

    // Update application FIRST (C-03), THEN remove teaching schedules if demoted from Lulus
    if (Object.keys(dbUpdates).length > 0) {
      const { error: updErr } = await db.from('applications').update(dbUpdates).eq('id', appId);
      if (updErr) throwPgError(updErr);
    }

    if (
      prev.status_kelulusan === 'Lulus' &&
      'status_kelulusan' in dbUpdates &&
      dbUpdates.status_kelulusan !== 'Lulus' &&
      !(await isSingleUserAslab(db, prev.user_id))
    ) {
      await removeUserFromUnapprovedClasses(db, prev.user_id);
    }

    await pushAudit(
      db,
      actor,
      `Ubah Nilai (${keys.join(', ')})`,
      owner.nama,
      JSON.stringify(auditPayload)
    );
    return jsonResponse(origin, await fetchApplicationById(db, appId));
  }

  /* 5. SCHEDULES (mahasiswa aslab & koordinator) */
  if (method === 'POST' && path === '/schedules/select') {
    const { user: actor } = await requireAuth(req, ['mahasiswa', 'koordinator']);
    const body = await readJsonBody(req);
    const classId = assertUuidParam(String(body.classId || ''), 'ID kelas');
    const confirmConflict = body.confirmConflict === true;
    await assertClassCourseNotApproved(db, classId);
    const overrideReason = sanitizeText(body.overrideReason || '', 200);

    const { data: selectedClassId, error } = await db.rpc('select_teaching_schedule', {
      p_class_id: classId,
      p_user_id: actor.id,
      p_override_reason: confirmConflict ? 'CONFIRMED' : overrideReason,
    });
    if (error) throwPgError(error);
    return jsonResponse(origin, await fetchClassById(db, selectedClassId));
  }

  const schedMatch = path.match(/^\/schedules\/([^/]+)$/);
  if (schedMatch && method === 'DELETE') {
    const { user: actor } = await requireAuth(req, ['mahasiswa', 'koordinator']);
    const classId = assertUuidParam(schedMatch[1], 'ID jadwal');
    await assertClassCourseNotApproved(db, classId);
    const { error } = await db.rpc('cancel_teaching_schedule', {
      p_class_id: classId,
      p_user_id: actor.id,
    });
    if (error) throwPgError(error);
    return noContentResponse(origin);
  }

  /* 6. APPROVALS (SEMESTER-SCOPED) */
  if (method === 'GET' && path === '/approvals/current') {
    const { user: actor } = await requireAuth(req);
    const requestedSid = url.searchParams.get('semesterId') ?? url.searchParams.get('periodeId');
    const targetSid = await resolveSemesterId(db, requestedSid, actor.role === 'mahasiswa');
    if (!targetSid) return jsonResponse(origin, { ...DEFAULT_APPROVAL });

    const { data, error } = await db
      .from('semester_approvals')
      .select('status, tanggal, catatan_revisi, disahkan_oleh')
      .eq('semester_id', targetSid)
      .maybeSingle();
    if (error) throwPgError(error);
    const mapped = mapApproval(data);
    if (actor.role === 'mahasiswa' && mapped.status === 'Perlu Revisi') {
      return jsonResponse(origin, { ...mapped, status: 'Menunggu Pengesahan', catatanRevisi: '' });
    }
    return jsonResponse(origin, mapped);
  }

  /* 7. NOTIFICATIONS & AUDIT LOGS */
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
      const { data: reads, error: readErr } = await db
        .from('notification_reads')
        .select('notification_id')
        .eq('user_id', actor.id)
        .in('notification_id', ids);
      if (readErr) throwPgError(readErr);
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

  // ============================================================================
  // COURSE DOCUMENTS (3 docs per Mata Kuliah per Semester) & PER-COURSE APPROVAL
  // ============================================================================
  if (method === 'GET' && path === '/course-documents') {
    await requireAuth(req, ['koordinator', 'kepala']);
    const requestedSid = url.searchParams.get('semesterId');
    const targetSid = await resolveSemesterId(db, requestedSid);
    if (!targetSid) return jsonResponse(origin, []);

    const { data, error } = await db
      .from('course_documents')
      .select(
        'id, semester_id, course_key, kode_mk, mata_kuliah, doc_type, file_name, file_size, size_label, mime_type, uploaded_by_user_id, created_at, updated_at'
      )
      .eq('semester_id', targetSid)
      .order('mata_kuliah', { ascending: true });
    if (error) throwPgError(error);
    return jsonResponse(origin, (data || []).map(mapCourseDocument));
  }

  if (method === 'POST' && path === '/course-documents') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const fd = await parseMultipartForm(
      req,
      MAX_PRAKTIKUM_DOC_MULTIPART_BYTES,
      'Ukuran file dokumen praktikum maksimal 20 MB.'
    );
    const requestedSid = String(fd.get('semesterId') || '').trim();
    const targetSid = await resolveSemesterId(db, requestedSid || null);
    if (!targetSid) {
      throw new HttpError('Semester praktikum tidak ditemukan.', 404);
    }

    const kodeMk = sanitizeText(fd.get('kodeMk') || '', 24);
    const mataKuliah = sanitizeText(fd.get('mataKuliah') || '', 80);
    const docType = String(fd.get('docType') || '').trim();
    if (!mataKuliah) throw new HttpError('Nama mata kuliah wajib diisi.', 400);
    if (!['laporan', 'absensi', 'modul'].includes(docType)) {
      throw new HttpError('Jenis dokumen harus laporan, absensi, atau modul.', 400);
    }

    const courseKey = normalizeCourseKey(kodeMk, mataKuliah);

    const { data: approvalRow } = await db
      .from('course_approvals')
      .select('status')
      .eq('semester_id', targetSid)
      .eq('course_key', courseKey)
      .maybeSingle();
    if (approvalRow?.status === 'Disetujui') {
      throw new HttpError('Mata kuliah ini sudah disetujui Kepala Lab dan terkunci.', 422);
    }

    const fileEntry = fd.get('file');
    if (!(fileEntry instanceof File)) {
      throw new HttpError('File dokumen wajib diunggah.', 400);
    }
    const bytes = new Uint8Array(await fileEntry.arrayBuffer());
    const valid = validatePraktikumDocFile(fileEntry.name || 'dokumen.pdf', bytes);
    if (valid.ok === false) {
      throw new HttpError(valid.error, 400);
    }

    const safeName = sanitizeText(fileEntry.name || `dokumen.${valid.ext}`, 160);
    const sizeLabel =
      bytes.byteLength >= 1024 * 1024
        ? `${(bytes.byteLength / (1024 * 1024)).toFixed(2)} MB`
        : `${Math.max(1, Math.round(bytes.byteLength / 1024))} KB`;

    const storagePath = `${targetSid}/${crypto.randomUUID()}.${valid.ext}`;
    const { error: upErr } = await db.storage
      .from(PRAKTIKUM_DOCS_BUCKET)
      .upload(storagePath, bytes, {
        contentType: valid.mime,
        upsert: false,
        cacheControl: '0',
      });
    if (upErr) throw new HttpError('Gagal mengunggah dokumen praktikum.', 500);

    const { data: prevDoc } = await db
      .from('course_documents')
      .select('id, storage_path')
      .eq('semester_id', targetSid)
      .eq('course_key', courseKey)
      .eq('doc_type', docType)
      .maybeSingle();

    const { data: savedRow, error: saveErr } = await db
      .from('course_documents')
      .upsert(
        {
          semester_id: targetSid,
          course_key: courseKey,
          kode_mk: kodeMk,
          mata_kuliah: mataKuliah,
          doc_type: docType,
          storage_path: storagePath,
          file_name: safeName,
          file_size: bytes.byteLength,
          size_label: sizeLabel,
          mime_type: valid.mime,
          uploaded_by_user_id: actor.id,
        },
        { onConflict: 'semester_id,course_key,doc_type' }
      )
      .select(
        'id, semester_id, course_key, kode_mk, mata_kuliah, doc_type, file_name, file_size, size_label, mime_type, uploaded_by_user_id, created_at, updated_at'
      )
      .single();
    if (saveErr) {
      await db.storage.from(PRAKTIKUM_DOCS_BUCKET).remove([storagePath]).catch(() => {});
      throwPgError(saveErr);
    }

    if (prevDoc?.storage_path && prevDoc.storage_path !== storagePath) {
      await db.storage.from(PRAKTIKUM_DOCS_BUCKET).remove([prevDoc.storage_path]).catch(() => {});
    }

    await pushAudit(
      db,
      actor,
      'Unggah Dokumen Praktikum',
      `${mataKuliah} (${docType})`,
      safeName
    );
    return jsonResponse(origin, mapCourseDocument(savedRow), 201);
  }

  const courseDocFileMatch = path.match(/^\/course-documents\/([^/]+)\/file$/);
  if (courseDocFileMatch && method === 'GET') {
    await requireAuth(req, ['koordinator', 'kepala']);
    const docId = assertUuidParam(courseDocFileMatch[1], 'ID dokumen');
    const { data: docRow, error: docErr } = await db
      .from('course_documents')
      .select('id, storage_path, file_name, mime_type')
      .eq('id', docId)
      .maybeSingle();
    if (docErr) throwPgError(docErr);
    if (!docRow) throw new HttpError('Dokumen praktikum tidak ditemukan.', 404);

    const { data: blob, error: dlErr } = await db.storage
      .from(PRAKTIKUM_DOCS_BUCKET)
      .download(docRow.storage_path);
    if (dlErr || !blob) throw new HttpError('Gagal mengunduh file dokumen.', 404);

    const fileBytes = new Uint8Array(await blob.arrayBuffer());
    const safeFilename = toHeaderSafeFilename(docRow.file_name || 'dokumen');
    const headers = new Headers(buildCorsAndSecurityHeaders(origin));
    headers.set('Content-Type', docRow.mime_type || 'application/octet-stream');
    headers.set(
      'Content-Disposition',
      docRow.mime_type === 'application/pdf'
        ? `inline; filename="${safeFilename}"`
        : `attachment; filename="${safeFilename}"`
    );
    headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
    return new Response(fileBytes, { status: 200, headers });
  }

  const courseDocIdMatch = path.match(/^\/course-documents\/([^/]+)$/);
  if (courseDocIdMatch && method === 'DELETE') {
    const { user: actor } = await requireAuth(req, ['koordinator']);
    const docId = assertUuidParam(courseDocIdMatch[1], 'ID dokumen');
    const { data: docRow, error: docErr } = await db
      .from('course_documents')
      .select('id, semester_id, course_key, mata_kuliah, doc_type, storage_path, file_name')
      .eq('id', docId)
      .maybeSingle();
    if (docErr) throwPgError(docErr);
    if (!docRow) throw new HttpError('Dokumen praktikum tidak ditemukan.', 404);

    const { data: approvalRow } = await db
      .from('course_approvals')
      .select('status')
      .eq('semester_id', docRow.semester_id)
      .eq('course_key', docRow.course_key)
      .maybeSingle();
    if (approvalRow?.status === 'Disetujui') {
      throw new HttpError('Mata kuliah sudah disetujui Kepala Lab dan terkunci.', 422);
    }

    const { error: delErr } = await db.from('course_documents').delete().eq('id', docId);
    if (delErr) throwPgError(delErr);
    await db.storage.from(PRAKTIKUM_DOCS_BUCKET).remove([docRow.storage_path]).catch(() => {});
    await pushAudit(
      db,
      actor,
      'Hapus Dokumen Praktikum',
      `${docRow.mata_kuliah} (${docRow.doc_type}): ${docRow.file_name}`,
      'Dihapus'
    );
    return jsonResponse(origin, { ok: true });
  }

  if (method === 'GET' && path === '/course-approvals') {
    await requireAuth(req, ['koordinator', 'kepala']);
    const requestedSid = url.searchParams.get('semesterId');
    const targetSid = await resolveSemesterId(db, requestedSid);
    if (!targetSid) return jsonResponse(origin, []);

    const { data, error } = await db
      .from('course_approvals')
      .select(
        'id, semester_id, course_key, kode_mk, mata_kuliah, status, catatan_revisi, approved_by_user_id, approved_by_name, approved_at, created_at, updated_at'
      )
      .eq('semester_id', targetSid)
      .order('mata_kuliah', { ascending: true });
    if (error) throwPgError(error);
    return jsonResponse(origin, (data || []).map(mapCourseApproval));
  }

  if (method === 'POST' && path === '/course-approvals/approve') {
    const { user: actor } = await requireAuth(req, ['kepala']);
    const body = await readJsonBody(req);
    const targetSid = await resolveSemesterId(db, body.semesterId ? String(body.semesterId) : null);
    if (!targetSid) throw new HttpError('Semester praktikum tidak ditemukan.', 404);

    const kodeMk = sanitizeText(body.kodeMk || '', 24);
    const mataKuliah = sanitizeText(body.mataKuliah || '', 80);
    if (!mataKuliah) throw new HttpError('Mata kuliah wajib diisi.', 400);
    const courseKey = normalizeCourseKey(kodeMk, mataKuliah);

    // 1. Check all classes in this course (within semester)
    const { data: clsRows, error: clsErr } = await db
      .from('classes')
      .select('id, kode_mk, mata_kuliah, min_asisten, is_completed, class_assistants ( user_id )')
      .eq('semester_id', targetSid);
    if (clsErr) throwPgError(clsErr);

    const matchingClasses = (clsRows || []).filter(
      (c) => normalizeCourseKey(c.kode_mk, c.mata_kuliah) === courseKey
    );
    if (matchingClasses.length === 0) {
      throw new HttpError(`Tidak ada pertemuan untuk mata kuliah ${mataKuliah}.`, 422);
    }

    const uncompleted = matchingClasses.filter((c) => !c.is_completed).length;
    if (uncompleted > 0) {
      throw new HttpError(
        `${uncompleted} pertemuan pada mata kuliah ${mataKuliah} belum ditandai Selesai oleh Koordinator Lab.`,
        422
      );
    }

    const underMin = matchingClasses.filter((c) => {
      const cnt = Array.isArray(c.class_assistants) ? c.class_assistants.length : 0;
      return cnt < (Number(c.min_asisten) || 1);
    }).length;
    if (underMin > 0) {
      throw new HttpError(
        `${underMin} pertemuan pada mata kuliah ${mataKuliah} belum memenuhi kuota minimal asisten.`,
        422
      );
    }

    // 2. Check all 3 documents uploaded
    const { data: docRows, error: docErr } = await db
      .from('course_documents')
      .select('doc_type')
      .eq('semester_id', targetSid)
      .eq('course_key', courseKey);
    if (docErr) throwPgError(docErr);
    const docTypes = new Set((docRows || []).map((d) => d.doc_type));
    const missing = ['laporan', 'absensi', 'modul'].filter((t) => !docTypes.has(t));
    if (missing.length > 0) {
      throw new HttpError(
        `3 dokumen praktikum wajib lengkap sebelum disetujui (kurang: ${missing.join(', ')}).`,
        422
      );
    }

    const { data: savedRow, error: saveErr } = await db
      .from('course_approvals')
      .upsert(
        {
          semester_id: targetSid,
          course_key: courseKey,
          kode_mk: kodeMk,
          mata_kuliah: mataKuliah,
          status: 'Disetujui',
          catatan_revisi: '',
          approved_by_user_id: actor.id,
          approved_by_name: actor.nama,
          approved_at: new Date().toISOString(),
        },
        { onConflict: 'semester_id,course_key' }
      )
      .select(
        'id, semester_id, course_key, kode_mk, mata_kuliah, status, catatan_revisi, approved_by_user_id, approved_by_name, approved_at, created_at, updated_at'
      )
      .single();
    if (saveErr) throwPgError(saveErr);

    await pushAudit(db, actor, 'Verifikasi Mata Kuliah', mataKuliah, 'Disetujui');
    await pushNotification(
      db,
      null,
      'koordinator',
      `Mata Kuliah Disetujui`,
      `${mataKuliah} telah diverifikasi & disetujui oleh Kepala Lab.`
    );

    // If all distinct courses in this semester are now Disetujui, mark semester as completed/Disahkan
    const { data: allSemCls } = await db
      .from('classes')
      .select('kode_mk, mata_kuliah')
      .eq('semester_id', targetSid);
    const allCourseKeys = Array.from(
      new Set((allSemCls || []).map((c) => normalizeCourseKey(c.kode_mk, c.mata_kuliah)))
    );
    if (allCourseKeys.length > 0) {
      const { data: allApprovals } = await db
        .from('course_approvals')
        .select('course_key, status')
        .eq('semester_id', targetSid);
      const approvedSet = new Set(
        (allApprovals || []).filter((a) => a.status === 'Disetujui').map((a) => a.course_key)
      );
      if (allCourseKeys.every((k) => approvedSet.has(k))) {
        await db.from('semester_approvals').upsert(
          {
            semester_id: targetSid,
            status: 'Disahkan',
            tanggal: formatDateId(),
            catatan_revisi: '',
            disahkan_oleh: actor.nama,
            disahkan_oleh_user_id: actor.id,
          },
          { onConflict: 'semester_id' }
        );
      }
    }

    return jsonResponse(origin, mapCourseApproval(savedRow));
  }

  if (method === 'POST' && path === '/course-approvals/revise') {
    const { user: actor } = await requireAuth(req, ['kepala']);
    const body = await readJsonBody(req);
    const targetSid = await resolveSemesterId(db, body.semesterId ? String(body.semesterId) : null);
    if (!targetSid) throw new HttpError('Semester praktikum tidak ditemukan.', 404);

    const kodeMk = sanitizeText(body.kodeMk || '', 24);
    const mataKuliah = sanitizeText(body.mataKuliah || '', 80);
    const catatan = sanitizeText(body.catatanRevisi || '', 500);
    if (!mataKuliah) throw new HttpError('Mata kuliah wajib diisi.', 400);
    if (!catatan) throw new HttpError('Catatan revisi wajib diisi.', 400);
    const courseKey = normalizeCourseKey(kodeMk, mataKuliah);

    const { data: prev } = await db
      .from('course_approvals')
      .select('status')
      .eq('semester_id', targetSid)
      .eq('course_key', courseKey)
      .maybeSingle();
    if (prev?.status === 'Disetujui') {
      throw new HttpError('Mata kuliah sudah disetujui Kepala Lab.', 422);
    }

    const { data: savedRow, error: saveErr } = await db
      .from('course_approvals')
      .upsert(
        {
          semester_id: targetSid,
          course_key: courseKey,
          kode_mk: kodeMk,
          mata_kuliah: mataKuliah,
          status: 'Perlu Revisi',
          catatan_revisi: catatan,
          approved_by_user_id: null,
          approved_by_name: '',
          approved_at: null,
        },
        { onConflict: 'semester_id,course_key' }
      )
      .select(
        'id, semester_id, course_key, kode_mk, mata_kuliah, status, catatan_revisi, approved_by_user_id, approved_by_name, approved_at, created_at, updated_at'
      )
      .single();
    if (saveErr) throwPgError(saveErr);

    await pushAudit(db, actor, 'Revisi Mata Kuliah', mataKuliah, `Perlu Revisi: ${catatan}`);
    await pushNotification(
      db,
      null,
      'koordinator',
      `Revisi ${mataKuliah}`,
      `Kepala Lab meminta revisi ${mataKuliah}: ${catatan}`
    );
    return jsonResponse(origin, mapCourseApproval(savedRow));
  }

  if (method === 'POST' && path === '/course-approvals/clear-revision') {
    const { user: actor } = await requireAuth(req, ['kepala']);
    const body = await readJsonBody(req);
    const targetSid = await resolveSemesterId(db, body.semesterId ? String(body.semesterId) : null);
    if (!targetSid) throw new HttpError('Semester praktikum tidak ditemukan.', 404);

    const kodeMk = sanitizeText(body.kodeMk || '', 24);
    const mataKuliah = sanitizeText(body.mataKuliah || '', 80);
    const courseKey = normalizeCourseKey(kodeMk, mataKuliah);

    const { data: savedRow, error: saveErr } = await db
      .from('course_approvals')
      .update({ status: 'Menunggu Verifikasi', catatan_revisi: '' })
      .eq('semester_id', targetSid)
      .eq('course_key', courseKey)
      .eq('status', 'Perlu Revisi')
      .select(
        'id, semester_id, course_key, kode_mk, mata_kuliah, status, catatan_revisi, approved_by_user_id, approved_by_name, approved_at, created_at, updated_at'
      )
      .maybeSingle();
    if (saveErr) throwPgError(saveErr);
    if (savedRow) {
      await pushAudit(db, actor, 'Batalkan Revisi Mata Kuliah', mataKuliah, 'Menunggu Verifikasi');
      return jsonResponse(origin, mapCourseApproval(savedRow));
    }
    return jsonResponse(origin, { ok: true });
  }

  // ============================================================================
  // OCR KRS (Gemini Vision / Multimodal API — Gambar, PDF, Word .docx)
  // ============================================================================
  if (method === 'POST' && path === '/ocr/krs') {
    const ip = getClientIp(req);
    await enforceRateLimit(db, `ocr:ip:${ip}`, 10, 60, 'Terlalu banyak permintaan scan KRS. Coba lagi sebentar.');

    const geminiKey = Deno.env.get('GEMINI_API_KEY') || '';
    if (!geminiKey) {
      throw new HttpError('Layanan OCR KRS belum dikonfigurasi (GEMINI_API_KEY belum dipasang).', 503);
    }

    const fd = await parseMultipartForm(
      req,
      MAX_OCR_MULTIPART_BYTES,
      'Ukuran file KRS maksimal 10 MB.'
    );
    const fileEntry = fd.get('file');
    if (!(fileEntry instanceof File)) {
      throw new HttpError('Pilih file KRS (Gambar, PDF, atau Word .docx).', 400);
    }
    const bytes = new Uint8Array(await fileEntry.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_OCR_FILE_BYTES) {
      throw new HttpError('Ukuran file KRS harus antara 1 byte hingga 10 MB.', 400);
    }

    const fileName = (fileEntry.name || '').toLowerCase();
    const mimeRaw = (fileEntry.type || '').toLowerCase();
    const isPdf = fileName.endsWith('.pdf') || mimeRaw === 'application/pdf';
    const isDocx =
      fileName.endsWith('.docx') ||
      mimeRaw === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const isJpeg = fileName.endsWith('.jpg') || fileName.endsWith('.jpeg') || mimeRaw === 'image/jpeg';
    const isPng = fileName.endsWith('.png') || mimeRaw === 'image/png';
    const isWebp = fileName.endsWith('.webp') || mimeRaw === 'image/webp';

    if (!isPdf && !isDocx && !isJpeg && !isPng && !isWebp) {
      throw new HttpError('Format file KRS harus JPG, PNG, WebP, PDF, atau Word (.docx).', 400);
    }

    const schedules = await parseKrsWithGemini(geminiKey, bytes, {
      isPdf,
      isDocx,
      mimeType: isPdf
        ? 'application/pdf'
        : isJpeg
        ? 'image/jpeg'
        : isPng
        ? 'image/png'
        : isWebp
        ? 'image/webp'
        : 'application/octet-stream',
    });

    return jsonResponse(origin, { schedules });
  }

  throw new HttpError('Endpoint tidak ditemukan.', 404);
}

function validateClassBody(
  body: Record<string, unknown>,
  opts: { requireDate?: boolean } = {}
) {
  const minAsisten =
    body.minAsisten === undefined || body.minAsisten === null || body.minAsisten === ''
      ? 1
      : parseStrictInt(
          body.minAsisten,
          1,
          50,
          'Minimal asisten harus bilangan bulat antara 1 hingga 50 orang.'
        );
  const maxAsisten =
    body.maxAsisten === undefined || body.maxAsisten === null || body.maxAsisten === ''
      ? null
      : parseStrictInt(
          body.maxAsisten,
          1,
          50,
          'Maksimal asisten harus bilangan bulat antara 1 hingga 50 orang.'
        );
  if (maxAsisten !== null && maxAsisten < minAsisten) {
    throw new HttpError('Maksimal asisten harus sama atau lebih besar dari minimal asisten.', 400);
  }
  const sks =
    body.sks === undefined || body.sks === null || body.sks === ''
      ? 2
      : parseStrictInt(
          body.sks,
          1,
          6,
          'Bobot SKS pertemuan harus bilangan bulat antara 1 hingga 6.'
        );
  const semesterMatkul =
    body.semesterMatkul === undefined || body.semesterMatkul === null || body.semesterMatkul === ''
      ? null
      : parseStrictInt(
          body.semesterMatkul,
          1,
          8,
          'Semester mata kuliah harus bilangan bulat antara 1 hingga 8.'
        );
  const rawCourseId =
    body.courseId === undefined || body.courseId === null || body.courseId === ''
      ? null
      : assertUuidParam(String(body.courseId).trim(), 'ID mata kuliah');
  const pertemuanKe =
    body.pertemuanKe === undefined || body.pertemuanKe === null || body.pertemuanKe === ''
      ? 1
      : parseStrictInt(
          body.pertemuanKe,
          1,
          32,
          'Nomor pertemuan harus bilangan bulat antara 1 hingga 32.'
        );
  const kodeMk = sanitizeText(body.kodeMk || '', 16).toUpperCase();
  const mataKuliah = sanitizeText(body.mataKuliah, 80);
  const kelas = sanitizeText(body.kelas, 10).toUpperCase();
  const rawTanggal =
    body.tanggal === undefined || body.tanggal === null || body.tanggal === ''
      ? null
      : String(body.tanggal).trim();
  const jamMulai = body.jamMulai;
  const jamSelesai = body.jamSelesai;
  const lokasi = sanitizeText(body.lokasi || 'Lab System Development', 50) || 'Lab System Development';

  if ((!rawCourseId && !mataKuliah) || !kelas) {
    throw new HttpError('Mata kuliah dan kelas wajib diisi.', 400);
  }

  let tanggal: string | null = null;
  let hari = '';
  if (rawTanggal !== null) {
    if (!isValidIsoDate(rawTanggal)) {
      throw new HttpError('Format tanggal praktikum tidak valid (YYYY-MM-DD).', 400);
    }
    tanggal = rawTanggal;
    hari = getIndonesianDayFromIso(rawTanggal);
  } else {
    if (opts.requireDate) {
      throw new HttpError('Tanggal pelaksanaan praktikum wajib diisi.', 400);
    }
    const rawHari = body.hari;
    if (rawHari !== 'Minggu' && !isValidDay(rawHari)) {
      throw new HttpError('Hari atau tanggal praktikum tidak valid.', 400);
    }
    hari = rawHari as string;
  }

  if (!isValidTime24(jamMulai) || !isValidTime24(jamSelesai)) {
    throw new HttpError('Format jam tidak valid (HH:MM).', 400);
  }
  if (timeToMinutes(jamMulai) >= timeToMinutes(jamSelesai)) {
    throw new HttpError('Jam selesai harus lebih besar dari jam mulai.', 400);
  }

  return {
    courseId: rawCourseId,
    kodeMk,
    mataKuliah,
    kelas,
    pertemuanKe,
    tanggal,
    hari,
    jamMulai,
    jamSelesai,
    lokasi,
    minAsisten,
    maxAsisten,
    sks,
    semesterMatkul,
  };
}

// deno-lint-ignore no-explicit-any
async function assertNotAssignedInApprovedSemester(db: any, userId: string, errMsg: string) {
  const { data: assignments, error: aErr } = await db
    .from('class_assistants')
    .select('classes!inner ( semester_id )')
    .eq('user_id', userId);
  if (aErr) throwPgError(aErr);

  const assignedSemesterIds = Array.from(
    new Set(
      // deno-lint-ignore no-explicit-any
      (assignments || []).map((r: any) => {
        const c = Array.isArray(r.classes) ? r.classes[0] : r.classes;
        return c?.semester_id;
      }).filter(Boolean)
    )
  );

  if (assignedSemesterIds.length > 0) {
    const { data: approvedHits, error: hitErr } = await db
      .from('semester_approvals')
      .select('semester_id')
      .in('semester_id', assignedSemesterIds)
      .eq('status', 'Disahkan')
      .limit(1);
    if (hitErr) throwPgError(hitErr);
    if (approvedHits && approvedHits.length > 0) {
      throw new HttpError(errMsg, 422);
    }
  }
}

// deno-lint-ignore no-explicit-any
async function removeUserFromUnapprovedClasses(db: any, userId: string) {
  const [{ data: assignments, error: aErr }, approvedIds] = await Promise.all([
    db.from('class_assistants').select('class_id, classes!inner ( semester_id )').eq('user_id', userId),
    fetchApprovedSemesterIdSet(db),
  ]);
  if (aErr) throwPgError(aErr);
  const removableClassIds = (assignments || [])
    // deno-lint-ignore no-explicit-any
    .filter((r: any) => {
      const c = Array.isArray(r.classes) ? r.classes[0] : r.classes;
      return c?.semester_id && !approvedIds.has(c.semester_id);
    })
    // deno-lint-ignore no-explicit-any
    .map((r: any) => r.class_id);
  if (removableClassIds.length > 0) {
    const { error: delErr } = await db
      .from('class_assistants')
      .delete()
      .eq('user_id', userId)
      .in('class_id', removableClassIds);
    if (delErr) throwPgError(delErr);
  }
}

interface ConflictDetail {
  type: string;
  label: string;
  detail: string;
  userId?: string;
  userName?: string;
  diubahSetelahTerbit?: boolean;
  jadwalUpdatedAt?: string | null;
  jadwalChangeReason?: string;
}

function extractInterviewTimeRange(
  w: Record<string, unknown> | null | undefined
): { tanggal: string; jamMulai: string; jamSelesai: string } | null {
  if (!w || typeof w !== 'object') return null;
  const tanggal = typeof w.tanggal === 'string' ? w.tanggal.slice(0, 10).trim() : '';
  if (!isValidIsoDate(tanggal)) return null;
  if (isValidTime24(w.jamMulai) && isValidTime24(w.jamSelesai)) {
    return { tanggal, jamMulai: w.jamMulai, jamSelesai: w.jamSelesai };
  }
  const rawJam = typeof w.jam === 'string' ? w.jam : '';
  const m = rawJam.match(/(\d{1,2})[.:](\d{2})\s*[–\-]\s*(\d{1,2})[.:](\d{2})/);
  if (!m) return null;
  const s = `${m[1].padStart(2, '0')}:${m[2]}`;
  const e = `${m[3].padStart(2, '0')}:${m[4]}`;
  if (isValidTime24(s) && isValidTime24(e) && s < e) {
    return { tanggal, jamMulai: s, jamSelesai: e };
  }
  return null;
}

async function detectPersonalScheduleConflicts(
  // deno-lint-ignore no-explicit-any
  db: any,
  userId: string,
  newSchedules: CleanScheduleItem[],
  approvedSemesterIds: Set<string>,
  finalizedPeriodIds: Set<string>,
  // deno-lint-ignore no-explicit-any
  unapprovedApps: any[]
) {
  const conflicts: ConflictDetail[] = [];
  const conflictingClassIds = new Set<string>();
  const conflictingCandidateAppIds = new Set<string>();
  const allMyUnapprovedClassIds: string[] = [];

  // 1. Overlapping upcoming/undated unapproved class_assistants (teaching sessions)
  const todayWib = getTodayIsoWib();
  const { data: myCa, error: caErr } = await db
    .from('class_assistants')
    .select('class_id, classes!inner ( id, semester_id, mata_kuliah, kelas, tanggal, hari, jam_mulai, jam_selesai )')
    .eq('user_id', userId);
  if (caErr) throwPgError(caErr);

  for (const row of myCa || []) {
    const c = Array.isArray(row.classes) ? row.classes[0] : row.classes;
    if (!c || approvedSemesterIds.has(c.semester_id)) continue;
    allMyUnapprovedClassIds.push(c.id);
    const cTgl = c.tanggal ? String(c.tanggal).slice(0, 10) : null;
    if (cTgl && cTgl < todayWib) continue;
    for (const s of newSchedules) {
      if (s.hari === c.hari && isTimeOverlap(s.jamMulai, s.jamSelesai, c.jam_mulai, c.jam_selesai)) {
        conflictingClassIds.add(c.id);
        conflicts.push({
          type: 'praktikum',
          label: `Mengajar ${c.mata_kuliah} ${c.kelas}`,
          detail: `Kuliah "${s.mataKuliah}" (${s.hari} ${s.jamMulai}–${s.jamSelesai}) bentrok dengan jadwal mengajar ${c.mata_kuliah} Kelas ${c.kelas} (${c.jam_mulai}–${c.jam_selesai}).`,
        });
      }
    }
  }

  // 2. Overlapping Dijadwalkan interviews as candidate
  for (const app of unapprovedApps) {
    if (app.status_berkas !== 'Terverifikasi' || app.diumumkan || !app.wawancara) continue;
    const w = app.wawancara as Record<string, unknown>;
    if (w.status !== 'Dijadwalkan') continue;
    const range = extractInterviewTimeRange(w);
    if (!range) continue;
    const hari = getIndonesianDayFromIso(range.tanggal);
    if (!hari || hari === 'Minggu') continue;
    for (const s of newSchedules) {
      if (s.hari === hari && isTimeOverlap(s.jamMulai, s.jamSelesai, range.jamMulai, range.jamSelesai)) {
        conflictingCandidateAppIds.add(app.id);
        conflicts.push({
          type: 'wawancara_peserta',
          label: `Wawancara (${range.tanggal})`,
          detail: `Kuliah "${s.mataKuliah}" (${s.hari} ${s.jamMulai}–${s.jamSelesai}) bentrok dengan jadwal wawancara Anda (${hari}, ${range.tanggal} ${range.jamMulai}–${range.jamSelesai}). Status wawancara akan otomatis ditandai Reschedule.`,
        });
      }
    }
  }

  // 3. Overlapping Dijadwalkan interviews as interviewer
  const { data: activeApps, error: actErr } = await db
    .from('applications')
    .select('id, periode_id, wawancara, users!inner ( nama, status )')
    .eq('status_berkas', 'Terverifikasi')
    .eq('diumumkan', false)
    .eq('users.status', 'Aktif')
    .not('wawancara', 'is', null)
    .limit(500);
  if (actErr) throwPgError(actErr);

  for (const app of activeApps || []) {
    if (finalizedPeriodIds.has(app.periode_id)) continue;
    const w = app.wawancara as Record<string, unknown>;
    if (!w || w.status !== 'Dijadwalkan') continue;
    const ids = Array.isArray(w.pewawancaraIds) ? w.pewawancaraIds : [];
    if (!ids.includes(userId)) continue;
    const range = extractInterviewTimeRange(w);
    if (!range) continue;
    const hari = getIndonesianDayFromIso(range.tanggal);
    if (!hari || hari === 'Minggu') continue;
    const cand = Array.isArray(app.users) ? app.users[0] : app.users;
    for (const s of newSchedules) {
      if (s.hari === hari && isTimeOverlap(s.jamMulai, s.jamSelesai, range.jamMulai, range.jamSelesai)) {
        conflicts.push({
          type: 'wawancara_pewawancara',
          label: `Pewawancara ${cand?.nama || 'Peserta'} (${range.tanggal})`,
          detail: `Kuliah "${s.mataKuliah}" (${s.hari} ${s.jamMulai}–${s.jamSelesai}) bentrok dengan tugas mewawancarai ${cand?.nama || 'peserta'} (${hari}, ${range.tanggal} ${range.jamMulai}–${range.jamSelesai}).`,
        });
      }
    }
  }

  // 4. Overlapping published period_upgrading_schedules (for verified unannounced applicants)
  const verifiedUnannouncedPids = Array.from(
    new Set(
      unapprovedApps
        .filter((a) => a.status_berkas === 'Terverifikasi' && !a.diumumkan)
        .map((a) => a.periode_id)
    )
  );
  if (verifiedUnannouncedPids.length > 0) {
    const { data: upgRows, error: upgErr } = await db
      .from('period_upgrading_schedules')
      .select('id, judul, tanggal, jam_mulai, jam_selesai, ruang')
      .in('periode_id', verifiedUnannouncedPids);
    if (upgErr) throwPgError(upgErr);

    for (const upg of upgRows || []) {
      const tgl = String(upg.tanggal || '').slice(0, 10);
      const hari = getIndonesianDayFromIso(tgl);
      if (!hari || hari === 'Minggu') continue;
      for (const s of newSchedules) {
        if (s.hari === hari && isTimeOverlap(s.jamMulai, s.jamSelesai, upg.jam_mulai, upg.jam_selesai)) {
          conflicts.push({
            type: 'upgrading',
            label: `Upgrading ${upg.judul} (${tgl})`,
            detail: `Kuliah "${s.mataKuliah}" (${s.hari} ${s.jamMulai}–${s.jamSelesai}) bentrok dengan ${upg.judul} (${hari}, ${tgl} ${upg.jam_mulai}–${upg.jam_selesai}).`,
          });
        }
      }
    }
  }

  return { conflicts, conflictingClassIds, conflictingCandidateAppIds, allMyUnapprovedClassIds };
}

async function checkInterviewConflicts(
  // deno-lint-ignore no-explicit-any
  db: any,
  params: {
    appId: string;
    candidateUserId: string;
    candidateName: string;
    periodeId: string;
    tanggal: string;
    jamMulai: string;
    jamSelesai: string;
    ruang: string;
    interviewers: Array<{ id: string; nama: string; role: string }>;
  }
): Promise<ConflictDetail[]> {
  const conflicts: ConflictDetail[] = [];
  const hari = getIndonesianDayFromIso(params.tanggal);
  const isSunday = hari === 'Minggu';
  const virtual = isVirtualRoom(params.ruang);
  const roomKey = normalizeRoomKey(params.ruang);
  const allUserIds = [params.candidateUserId, ...params.interviewers.map((i) => i.id)];

  const activeSemesterIds = await fetchActiveSemesterIds(db);
  const activeSemSet = new Set(activeSemesterIds);

  const [
    schedMap,
    finalizedPeriodIds,
    { data: candSs },
    { data: ivClasses },
    { data: otherApps },
    { data: upgRows },
    { data: semesterClasses },
  ] = await Promise.all([
    isSunday
      ? Promise.resolve(new Map<string, MappedSchedule[]>())
      : fetchUserSchedulesMap(db, allUserIds),
    fetchFinalizedPeriodIdSet(db),
    isSunday
      ? Promise.resolve({ data: [] })
      : db
          .from('student_schedules')
          .select('mata_kuliah, hari, jam_mulai, jam_selesai')
          .eq('application_id', params.appId),
    activeSemesterIds.length === 0
      ? Promise.resolve({ data: [] })
      : db
          .from('class_assistants')
          .select('user_id, classes!inner ( semester_id, mata_kuliah, kelas, tanggal, hari, jam_mulai, jam_selesai )')
          .in('user_id', params.interviewers.map((i) => i.id)),
    db
      .from('applications')
      .select('id, periode_id, wawancara, users!inner ( nama, status )')
      .neq('id', params.appId)
      .eq('status_berkas', 'Terverifikasi')
      .eq('diumumkan', false)
      .eq('users.status', 'Aktif')
      .not('wawancara', 'is', null)
      .limit(500),
    db
      .from('period_upgrading_schedules')
      .select('id, judul, tanggal, jam_mulai, jam_selesai, ruang')
      .eq('periode_id', params.periodeId)
      .eq('tanggal', params.tanggal),
    virtual || activeSemesterIds.length === 0
      ? Promise.resolve({ data: [] })
      : db
          .from('classes')
          .select('id, mata_kuliah, kelas, tanggal, hari, jam_mulai, jam_selesai, lokasi')
          .in('semester_id', activeSemesterIds)
          .eq('hari', hari),
  ]);

  if (!isSunday) {
    const candLive = schedMap.get(params.candidateUserId);
    const candList =
      candLive && candLive.length > 0
        ? candLive
        : // deno-lint-ignore no-explicit-any
          (candSs || []).map((s: any) => ({
            mataKuliah: s.mata_kuliah,
            hari: s.hari,
            jamMulai: s.jam_mulai,
            jamSelesai: s.jam_selesai,
          }));
    for (const s of candList) {
      if (s.hari === hari && isTimeOverlap(s.jamMulai, s.jamSelesai, params.jamMulai, params.jamSelesai)) {
        conflicts.push({
          type: 'kuliah_peserta',
          label: `Kuliah peserta: ${s.mataKuliah}`,
          detail: `Peserta ${params.candidateName} ada kuliah "${s.mataKuliah}" (${hari} ${s.jamMulai}–${s.jamSelesai}).`,
        });
      }
    }

    for (const iv of params.interviewers) {
      const ivScheds = schedMap.get(iv.id) || [];
      for (const s of ivScheds) {
        if (s.hari === hari && isTimeOverlap(s.jamMulai, s.jamSelesai, params.jamMulai, params.jamSelesai)) {
          conflicts.push({
            type: 'kuliah_pewawancara',
            label: `Kuliah ${iv.nama}: ${s.mataKuliah}`,
            detail: `Pewawancara ${iv.nama} ada kuliah "${s.mataKuliah}" (${hari} ${s.jamMulai}–${s.jamSelesai}).`,
          });
        }
      }
    }
  }

  const ivNameById = new Map(params.interviewers.map((i) => [i.id, i.nama]));
  for (const row of ivClasses || []) {
    const c = Array.isArray(row.classes) ? row.classes[0] : row.classes;
    if (!c || !activeSemSet.has(c.semester_id)) continue;
    const cTgl = c.tanggal ? String(c.tanggal).slice(0, 10) : null;
    const sameDay = cTgl ? cTgl === params.tanggal : c.hari === hari;
    if (sameDay && isTimeOverlap(c.jam_mulai, c.jam_selesai, params.jamMulai, params.jamSelesai)) {
      const ivNama = ivNameById.get(row.user_id) || 'Pewawancara';
      conflicts.push({
        type: 'mengajar_pewawancara',
        label: `Mengajar ${ivNama}: ${c.mata_kuliah} ${c.kelas}`,
        detail: `Pewawancara ${ivNama} mengajar ${c.mata_kuliah} Kelas ${c.kelas} (${hari} ${c.jam_mulai}–${c.jam_selesai}).`,
      });
    }
  }

  for (const app of otherApps || []) {
    if (app.periode_id !== params.periodeId && finalizedPeriodIds.has(app.periode_id)) continue;
    const w = app.wawancara as Record<string, unknown>;
    if (!w || w.status !== 'Dijadwalkan') continue;
    const range = extractInterviewTimeRange(w);
    if (!range || range.tanggal !== params.tanggal) continue;
    if (!isTimeOverlap(range.jamMulai, range.jamSelesai, params.jamMulai, params.jamSelesai)) continue;

    const otherCand = Array.isArray(app.users) ? app.users[0] : app.users;
    const otherNama = otherCand?.nama || 'peserta lain';
    const otherIvIds = Array.isArray(w.pewawancaraIds) ? w.pewawancaraIds : [];
    for (const id of otherIvIds) {
      if (ivNameById.has(id)) {
        const ivNama = ivNameById.get(id)!;
        conflicts.push({
          type: 'wawancara_pewawancara',
          label: `${ivNama} mewawancarai ${otherNama}`,
          detail: `Pewawancara ${ivNama} sudah terjadwal mewawancarai ${otherNama} (${range.jamMulai}–${range.jamSelesai}).`,
        });
      }
    }
    const otherRoom = String(w.ruang || '');
    if (!virtual && !isVirtualRoom(otherRoom) && normalizeRoomKey(otherRoom) === roomKey) {
      conflicts.push({
        type: 'ruang_wawancara',
        label: `Ruang ${params.ruang} dipakai (${otherNama})`,
        detail: `Ruangan "${params.ruang}" sudah dipakai wawancara ${otherNama} (${range.jamMulai}–${range.jamSelesai}).`,
      });
    }
  }

  for (const upg of upgRows || []) {
    if (isTimeOverlap(upg.jam_mulai, upg.jam_selesai, params.jamMulai, params.jamSelesai)) {
      conflicts.push({
        type: 'upgrading',
        label: `Upgrading: ${upg.judul}`,
        detail: `Bentrok dengan jadwal ${upg.judul} (${params.tanggal} ${upg.jam_mulai}–${upg.jam_selesai}, ${upg.ruang}).`,
      });
    }
  }

  if (!virtual) {
    for (const c of semesterClasses || []) {
      const cTgl = c.tanggal ? String(c.tanggal).slice(0, 10) : null;
      if (cTgl && cTgl !== params.tanggal) continue;
      if (
        !isVirtualRoom(c.lokasi || '') &&
        normalizeRoomKey(c.lokasi || '') === roomKey &&
        isTimeOverlap(c.jam_mulai, c.jam_selesai, params.jamMulai, params.jamSelesai)
      ) {
        conflicts.push({
          type: 'ruang_praktikum',
          label: `Ruang ${params.ruang}: ${c.mata_kuliah} ${c.kelas}`,
          detail: `Ruangan "${params.ruang}" dipakai praktikum ${c.mata_kuliah} Kelas ${c.kelas} (${hari} ${c.jam_mulai}–${c.jam_selesai}).`,
        });
      }
    }
  }

  return conflicts;
}

async function checkUpgradingConflicts(
  // deno-lint-ignore no-explicit-any
  db: any,
  params: {
    periodeId: string;
    tanggal: string;
    jamMulai: string;
    jamSelesai: string;
    ruang: string;
    excludeId: string | null;
    publishedAt: string | null;
  }
) {
  const conflicts: ConflictDetail[] = [];
  const hari = getIndonesianDayFromIso(params.tanggal);
  const isSunday = hari === 'Minggu';
  const virtual = isVirtualRoom(params.ruang);
  const roomKey = normalizeRoomKey(params.ruang);

  const activeSemesterIds = virtual ? [] : await fetchActiveSemesterIds(db);

  const [{ data: otherUpg }, { data: verifiedApps }, { data: semesterClasses }] = await Promise.all([
    db
      .from('period_upgrading_schedules')
      .select('id, judul, tanggal, jam_mulai, jam_selesai, ruang')
      .eq('periode_id', params.periodeId)
      .eq('tanggal', params.tanggal),
    db
      .from('applications')
      .select(
        'id, user_id, wawancara, diumumkan, users!inner ( id, nama, status, role, schedules_updated_at, schedules_change_reason ), student_schedules ( mata_kuliah, hari, jam_mulai, jam_selesai )'
      )
      .eq('periode_id', params.periodeId)
      .eq('status_berkas', 'Terverifikasi')
      .eq('users.status', 'Aktif')
      .eq('users.role', 'mahasiswa')
      .limit(500),
    virtual || activeSemesterIds.length === 0
      ? Promise.resolve({ data: [] })
      : db
          .from('classes')
          .select('id, mata_kuliah, kelas, tanggal, hari, jam_mulai, jam_selesai, lokasi')
          .in('semester_id', activeSemesterIds)
          .eq('hari', hari),
  ]);

  for (const u of otherUpg || []) {
    if (params.excludeId && u.id === params.excludeId) continue;
    if (!isTimeOverlap(u.jam_mulai, u.jam_selesai, params.jamMulai, params.jamSelesai)) continue;
    if (!virtual && !isVirtualRoom(u.ruang || '') && normalizeRoomKey(u.ruang || '') === roomKey) {
      conflicts.push({
        type: 'ruang_upgrading',
        label: `Sesi lain: ${u.judul}`,
        detail: `Ruangan "${params.ruang}" sudah dipakai sesi "${u.judul}" (${u.jam_mulai}–${u.jam_selesai}).`,
      });
    }
  }

  const apps = verifiedApps || [];
  for (const a of apps) {
    if (a.diumumkan || !a.wawancara) continue;
    const w = a.wawancara as Record<string, unknown>;
    if (w.status !== 'Dijadwalkan') continue;
    const range = extractInterviewTimeRange(w);
    if (!range || range.tanggal !== params.tanggal) continue;
    if (isTimeOverlap(range.jamMulai, range.jamSelesai, params.jamMulai, params.jamSelesai)) {
      const u = Array.isArray(a.users) ? a.users[0] : a.users;
      conflicts.push({
        type: 'wawancara',
        label: `Wawancara ${u?.nama || 'peserta'}`,
        detail: `Bentrok dengan jadwal wawancara ${u?.nama || 'peserta'} (${range.jamMulai}–${range.jamSelesai}, ${String(w.ruang || '')}).`,
        userId: a.user_id,
        userName: u?.nama || '',
      });
    }
  }

  let modifiedAfterPublishedCount = 0;
  if (!isSunday && apps.length > 0) {
    // deno-lint-ignore no-explicit-any
    const userIds = apps.map((a: any) => a.user_id);
    const liveMap = await fetchUserSchedulesMap(db, userIds);
    const publishedMs = params.publishedAt ? Date.parse(params.publishedAt) : NaN;

    for (const a of apps) {
      const u = Array.isArray(a.users) ? a.users[0] : a.users;
      const live = liveMap.get(a.user_id);
      const scheds =
        live && live.length > 0
          ? live
          : // deno-lint-ignore no-explicit-any
            (a.student_schedules || []).map((s: any) => ({
              mataKuliah: s.mata_kuliah,
              hari: s.hari,
              jamMulai: s.jam_mulai,
              jamSelesai: s.jam_selesai,
            }));
      const updatedMs = u?.schedules_updated_at ? Date.parse(u.schedules_updated_at) : NaN;
      const diubahSetelahTerbit =
        Number.isFinite(publishedMs) && Number.isFinite(updatedMs) && updatedMs > publishedMs;

      for (const s of scheds) {
        if (s.hari === hari && isTimeOverlap(s.jamMulai, s.jamSelesai, params.jamMulai, params.jamSelesai)) {
          if (diubahSetelahTerbit) modifiedAfterPublishedCount += 1;
          conflicts.push({
            type: 'kuliah_peserta',
            label: `${u?.nama || 'Peserta'}: ${s.mataKuliah}`,
            detail: `${u?.nama || 'Peserta'} ada kuliah "${s.mataKuliah}" (${hari} ${s.jamMulai}–${s.jamSelesai}).${
              diubahSetelahTerbit ? ' [Diubah setelah jadwal terbit]' : ''
            }`,
            userId: a.user_id,
            userName: u?.nama || '',
            diubahSetelahTerbit,
            jadwalUpdatedAt: u?.schedules_updated_at || null,
            jadwalChangeReason: u?.schedules_change_reason || '',
          });
        }
      }
    }
  }

  if (!virtual) {
    for (const c of semesterClasses || []) {
      const cTgl = c.tanggal ? String(c.tanggal).slice(0, 10) : null;
      if (cTgl && cTgl !== params.tanggal) continue;
      if (
        !isVirtualRoom(c.lokasi || '') &&
        normalizeRoomKey(c.lokasi || '') === roomKey &&
        isTimeOverlap(c.jam_mulai, c.jam_selesai, params.jamMulai, params.jamSelesai)
      ) {
        conflicts.push({
          type: 'ruang_praktikum',
          label: `Ruang ${params.ruang}: ${c.mata_kuliah} ${c.kelas}`,
          detail: `Ruangan "${params.ruang}" dipakai praktikum ${c.mata_kuliah} Kelas ${c.kelas} (${hari} ${c.jam_mulai}–${c.jam_selesai}).`,
        });
      }
    }
  }

  return {
    hari,
    conflicts,
    totalVerifiedApplicants: apps.length,
    modifiedAfterPublishedCount,
  };
}

Deno.serve(async (req: Request): Promise<Response> => {
  const origin = req.headers.get('origin');
  try {
    return await handleRequest(req);
  } catch (err) {
    if (err instanceof HttpError) {
      const extra: Record<string, string> = {};
      if (err.status === 429 && err.retryAfter) {
        extra['Retry-After'] = String(err.retryAfter);
      }
      return jsonResponse(
        origin,
        {
          message: err.message,
          ...(err.code ? { code: err.code } : {}),
          ...(err.details ? { errors: err.details } : {}),
        },
        err.status,
        extra
      );
    }
    console.error('[UNHANDLED_ERR]', err instanceof Error ? err.message : String(err));
    return jsonResponse(origin, { message: 'Terjadi kesalahan internal server.' }, 500);
  }
});

async function assertClassCourseNotApproved(
  db: ReturnType<typeof getAdminClient>,
  classId: string
): Promise<void> {
  const { data: cls } = await db
    .from('classes')
    .select('semester_id, kode_mk, mata_kuliah')
    .eq('id', classId)
    .maybeSingle();
  if (!cls) return;
  const courseKey = normalizeCourseKey(cls.kode_mk, cls.mata_kuliah);
  const { data: approval } = await db
    .from('course_approvals')
    .select('status')
    .eq('semester_id', cls.semester_id)
    .eq('course_key', courseKey)
    .maybeSingle();
  if (approval?.status === 'Disetujui') {
    throw new HttpError('Mata kuliah ini sudah disetujui Kepala Lab dan terkunci.', 422);
  }
}

async function cleanupUserFromUnfinalizedInterviews(
  db: ReturnType<typeof getAdminClient>,
  targetUserId: string
): Promise<void> {
  const { data: periodsRows } = await db
    .from('periods')
    .select('id')
    .eq('is_finalized', false);
  const openPeriodIds = (periodsRows || []).map((p) => p.id);
  if (openPeriodIds.length === 0) return;

  const { data: appRows } = await db
    .from('applications')
    .select('id, wawancara')
    .in('periode_id', openPeriodIds)
    .not('wawancara', 'is', null);

  for (const row of appRows || []) {
    const w = row.wawancara as Record<string, unknown> | null;
    if (!w || !Array.isArray(w.pewawancaraIds)) continue;
    const ids = w.pewawancaraIds.map(String);
    if (!ids.includes(targetUserId)) continue;

    const nextIds = ids.filter((id) => id !== targetUserId);
    let nextNames = '';
    if (nextIds.length > 0) {
      const { data: remUsers } = await db
        .from('users')
        .select('id, nama')
        .in('id', nextIds)
        .eq('status', 'Aktif');
      const byId = new Map((remUsers || []).map((u) => [u.id, u.nama]));
      nextNames = nextIds.map((id) => byId.get(id)).filter(Boolean).join(', ');
    }
    const nextW = {
      ...w,
      pewawancaraIds: nextIds,
      pewawancara: nextNames,
    };
    await db.from('applications').update({ wawancara: nextW }).eq('id', row.id);
  }
}

async function extractDocxTextFromZipBytes(zipBytes: Uint8Array): Promise<string> {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  let offset = 0;
  const decoder = new TextDecoder('utf-8', { fatal: false });

  while (offset + 30 <= zipBytes.length) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034b50) break;
    const compression = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const dataStart = offset + 30 + nameLen + extraLen;
    if (dataStart + compSize > zipBytes.length) break;

    const fileName = decoder.decode(zipBytes.subarray(offset + 30, offset + 30 + nameLen));
    if (fileName === 'word/document.xml') {
      const payload = zipBytes.subarray(dataStart, dataStart + compSize);
      let xmlText = '';
      if (compression === 0) {
        xmlText = decoder.decode(payload);
      } else if (compression === 8) {
        const stream = new Blob([new Uint8Array(payload)])
          .stream()
          .pipeThrough(new DecompressionStream('deflate-raw'));
        const outBuf = await new Response(stream).arrayBuffer();
        xmlText = decoder.decode(outBuf);
      }
      return xmlText
        .replace(/<\/w:tr>/g, '\n')
        .replace(/<\/w:tc>/g, ' | ')
        .replace(/<\/w:p>/g, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+\n/g, '\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim()
        .slice(0, 30000);
    }
    offset = dataStart + compSize;
  }
  throw new HttpError('Gagal membaca isi dokumen Word (.docx). Pastikan file tidak korup.', 400);
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function parseKrsWithGemini(
  apiKey: string,
  bytes: Uint8Array,
  meta: { isPdf: boolean; isDocx: boolean; mimeType: string }
): Promise<Array<{ mataKuliah: string; hari: string; jamMulai: string; jamSelesai: string }>> {
  const prompt = [
    'Ekstrak seluruh daftar jadwal kuliah dari dokumen KRS ini ke dalam JSON array.',
    'Setiap objek wajib memiliki field persis:',
    '- "mataKuliah": string (nama mata kuliah, tanpa kode/sks berlebih jika tidak perlu, maks 80 karakter)',
    '- "hari": salah satu dari ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"]',
    '- "jamMulai": format "HH:MM" 24-jam (mis. "08:00")',
    '- "jamSelesai": format "HH:MM" 24-jam (mis. "10:30")',
    'Abaikan baris tanpa jam/hari kuliah yang jelas. Balas HANYA dengan JSON array valid tanpa markdown.',
  ].join('\n');

  const parts: Array<Record<string, unknown>> = [{ text: prompt }];
  if (meta.isDocx) {
    const docxText = await extractDocxTextFromZipBytes(bytes);
    parts.push({ text: `Isi dokumen KRS:\n${docxText}` });
  } else {
    parts.push({
      inline_data: {
        mime_type: meta.mimeType,
        data: uint8ToBase64(bytes),
      },
    });
  }

  const resp = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1,
        },
      }),
    }
  );

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    console.error('[GEMINI_OCR_ERR]', resp.status, errText.slice(0, 300));
    throw new HttpError('Gagal memproses scan KRS melalui layanan OCR.', 502);
  }

  const payload = await resp.json();
  const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new HttpError('Hasil OCR tidak dapat dibaca. Coba unggah gambar/PDF yang lebih jelas.', 422);
  }
  if (!Array.isArray(parsed)) return [];

  const validDays = new Set(['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu']);
  const out: Array<{ mataKuliah: string; hari: string; jamMulai: string; jamSelesai: string }> = [];
  for (const item of parsed.slice(0, 30)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const mk = sanitizeText(obj.mataKuliah || '', 80);
    const hariRaw = String(obj.hari || '').trim();
    const hari = validDays.has(hariRaw) ? hariRaw : 'Senin';
    const jm = String(obj.jamMulai || '').trim().slice(0, 5);
    const js = String(obj.jamSelesai || '').trim().slice(0, 5);
    if (!mk) continue;
    if (!isValidTime24(jm) || !isValidTime24(js) || timeToMinutes(jm) >= timeToMinutes(js)) {
      out.push({ mataKuliah: mk, hari, jamMulai: '08:00', jamSelesai: '10:00' });
    } else {
      out.push({ mataKuliah: mk, hari, jamMulai: jm, jamSelesai: js });
    }
  }
  return out;
}
