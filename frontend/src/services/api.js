/**
 * RekrutAslab API Service Layer (100% Backend-Ready, Multi-Period Isolated, Security-Hardened).
 * - If VITE_API_BASE_URL is defined: dispatches real REST API requests via httpClient (passing ?periodeId=...).
 * - If VITE_API_BASE_URL is empty: executes against persistent browser storage
 *   (localStorage + IndexedDB for authentic binary PDF files) with strict per-period isolation,
 *   service-layer RBAC, ownership (IDOR), Mass Assignment, state-machine, and PDF magic-byte guards.
 */

import { ApiError, http, IS_REMOTE_API, getAuthToken, setAuthToken } from './httpClient';
import { savePdfBlob, getPdfRecord, deletePdfBlob } from './fileStorage';
import {
  VALID_DAYS,
  ID_WEEKDAYS,
  VALID_DOC_TYPES,
  MAX_AVATAR_BYTES,
  generateId,
  generateSalt,
  getIndonesianDayFromIso,
  getSessionTimeState,
  getCohortYearFromNim,
  computeStudentSemester,
  hashPassword,
  verifyPassword,
  validateAvatarSourceFile,
  validatePasswordStrength,
  validatePdfFile,
  hasValidPdfSignature,
  sanitizeText,
  isValidEmail,
  isValidHumanName,
  isValidNimNip,
  isValidRole,
  isValidTime24,
  isValidIsoDate,
  isSafeApiPath,
  hasPermission,
  validateIdentityByRole,
} from '../utils/security';

const STORAGE_KEY = 'rekrutaslab_db_v2';
const SESSION_USER_KEY = 'rekrutaslab_session_user_v2';
const SEED_VERSION = 2;

const DEFAULT_APPROVAL = {
  status: 'Menunggu Pengesahan',
  tanggal: null,
  catatanRevisi: '',
  disahkanOleh: null,
};

const DEFAULT_HONOR = {
  tarifPerSks: 50000,
  tarifPerPertemuan: 50000,
  tarifPerJam: 50000,
  pertemuanPerSemester: 1,
};

const ALLOWED_BERKAS_STATUS_INPUT = ['Terverifikasi', 'Tidak Lolos'];
const ALLOWED_KELULUSAN = ['', 'Lulus', 'Tidak Lulus'];
const ALLOWED_PERIOD_STATUS = ['Dibuka', 'Ditutup'];
const ALLOWED_KONFIRMASI = ['Hadir', 'Reschedule'];
const ALLOWED_GRADE_FIELDS = ['nilaiWawancara', 'nilaiLatihan', 'nilaiTB', 'statusKelulusan'];
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const REMOTE_PDF_PATH_RE = /^\/applications\/[^/?#]+\/files\/(cv|transkrip)$/;

// Dev-only offline seed (never bundled into production builds when VITE_API_BASE_URL is used)
const DEV_SEED_ACCOUNTS = import.meta.env.DEV
  ? [
      {
        id: 'u-admin',
        nimNip: 'devadmin',
        nama: 'Admin Lokal',
        email: 'admin.local@lsd.ac.id',
        role: 'admin',
        salt: 'lsd-dev-adm',
      },
    ]
  : [];

export function timeToMinutes(t) {
  if (!isValidTime24(t)) return NaN;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

export function isTimeOverlap(aStart, aEnd, bStart, bEnd) {
  const s1 = timeToMinutes(aStart);
  const e1 = timeToMinutes(aEnd);
  const s2 = timeToMinutes(bStart);
  const e2 = timeToMinutes(bEnd);
  if ([s1, e1, s2, e2].some(Number.isNaN)) return false;
  return s1 < e2 && s2 < e1;
}

export function sameSessionDay(a, b) {
  return a?.tanggal && b?.tanggal ? a.tanggal === b.tanggal : a?.hari === b?.hari;
}

function stripCreds(u) {
  if (!u || typeof u !== 'object') return null;
  const { passwordHash, salt, ...safe } = u;
  return safe;
}

function enc(segment) {
  return encodeURIComponent(String(segment ?? ''));
}

function sanitizeHonor(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_HONOR };
  const tarif = Math.max(
    1,
    Math.min(
      10_000_000,
      Math.round(
        Number(raw.tarifPerSks ?? raw.tarifPerPertemuan ?? raw.tarifPerJam) ||
          DEFAULT_HONOR.tarifPerSks
      )
    )
  );
  return {
    tarifPerSks: tarif,
    tarifPerPertemuan: tarif,
    tarifPerJam: tarif,
    pertemuanPerSemester: 1,
  };
}

function getDefaultPeriodId(periods = []) {
  const open = periods.find((p) => p.status === 'Dibuka' && !p.isFinalized);
  const running = periods.find((p) => !p.isFinalized);
  return (open || running || periods[0])?.id || '';
}

function getDefaultSemesterId(semesters = []) {
  const running = semesters.find((s) => !s.isApproved);
  return (running || semesters[0])?.id || '';
}

function resolvePeriodId(db, requestedId) {
  if (requestedId && db.periods.some((p) => p.id === requestedId)) {
    return requestedId;
  }
  return getDefaultPeriodId(db.periods);
}

function resolveSemesterId(db, requestedId) {
  const list = Array.isArray(db.semesters) ? db.semesters : [];
  if (requestedId && list.some((s) => s.id === requestedId)) {
    return requestedId;
  }
  return getDefaultSemesterId(
    list.map((s) => ({ ...s, isApproved: isPeriodApproved(db, s.id) }))
  );
}

function getPeriodApproval(db, periodeId) {
  if (!periodeId) return { ...DEFAULT_APPROVAL };
  const entry = db.pengesahanByPeriod?.[periodeId];
  return entry && typeof entry === 'object'
    ? { ...DEFAULT_APPROVAL, ...entry }
    : { ...DEFAULT_APPROVAL };
}

function getPeriodHonor(db, periodeId) {
  if (!periodeId) return { ...DEFAULT_HONOR };
  return sanitizeHonor(db.honorariumByPeriod?.[periodeId]);
}

function isPeriodApproved(db, periodeId) {
  return getPeriodApproval(db, periodeId).status === 'Disahkan';
}

function normalizeDb(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!Array.isArray(raw.users) || raw.users.length === 0) return null;
  const validUsers = raw.users
    .filter(
      (u) => u && typeof u.id === 'string' && typeof u.email === 'string' && isValidRole(u.role)
    )
    .map((u) => ({
      ...u,
      status: u.status === 'Pending' ? 'Pending' : u.status === 'Nonaktif' ? 'Nonaktif' : 'Aktif',
    }));
  if (validUsers.length === 0) return null;

  const periods = Array.isArray(raw.periods)
    ? raw.periods.map((p) => ({
        ...p,
        isFinalized: Boolean(p?.isFinalized),
        finalizedAt: p?.finalizedAt || null,
      }))
    : [];
  const defaultPeriodId = getDefaultPeriodId(periods);

  const semesters =
    Array.isArray(raw.semesters) && raw.semesters.length > 0
      ? raw.semesters
      : periods.map((p) => ({
          id: p.id,
          nama: p.nama,
          tanggalMulai: p.tanggalMulai || null,
          tanggalSelesai: p.tanggalTutup || null,
        }));
  const defaultSemesterId = semesters[0]?.id || defaultPeriodId;

  // Backfill legacy global classes into default semester
  const classes = Array.isArray(raw.classes)
    ? raw.classes.map((c) => {
        const minA = Math.max(1, Math.min(50, Math.round(Number(c?.minAsisten) || 1)));
        const rawMax =
          c?.maxAsisten === null || c?.maxAsisten === undefined || c?.maxAsisten === ''
            ? null
            : Math.round(Number(c.maxAsisten));
        const maxA =
          rawMax !== null && Number.isFinite(rawMax) ? Math.max(minA, Math.min(50, rawMax)) : null;
        const sks = Math.max(1, Math.min(6, Math.round(Number(c?.sks) || 2)));
        const rawSmt =
          c?.semesterMatkul === null || c?.semesterMatkul === undefined || c?.semesterMatkul === ''
            ? null
            : Math.round(Number(c.semesterMatkul));
        const semesterMatkul =
          rawSmt !== null && Number.isFinite(rawSmt) && rawSmt >= 1 && rawSmt <= 8 ? rawSmt : null;
        return {
          ...c,
          semesterId: c?.semesterId || c?.periodeId || defaultSemesterId,
          periodeId: c?.semesterId || c?.periodeId || defaultSemesterId,
          tanggal: c?.tanggal ? String(c.tanggal).slice(0, 10) : null,
          minAsisten: minA,
          maxAsisten: maxA,
          sks,
          semesterMatkul,
          isCompleted: Boolean(c?.isCompleted),
          completedAt: c?.completedAt || null,
          asisten: Array.isArray(c?.asisten) ? c.asisten : [],
        };
      })
    : [];

  // Backfill per-period approval map from legacy global raw.pengesahan (guard prototype keys)
  const pengesahanByPeriod = {};
  if (raw.pengesahanByPeriod && typeof raw.pengesahanByPeriod === 'object') {
    Object.entries(raw.pengesahanByPeriod).forEach(([pid, val]) => {
      if (!UNSAFE_KEYS.has(pid) && val && typeof val === 'object') {
        pengesahanByPeriod[pid] = { ...DEFAULT_APPROVAL, ...val };
      }
    });
  }
  if (defaultPeriodId && !UNSAFE_KEYS.has(defaultPeriodId) && !pengesahanByPeriod[defaultPeriodId] && raw.pengesahan) {
    pengesahanByPeriod[defaultPeriodId] = { ...DEFAULT_APPROVAL, ...raw.pengesahan };
  }

  // Backfill per-period honorarium config map from legacy global raw.honorariumConfig (guard prototype keys)
  const honorariumByPeriod = {};
  if (raw.honorariumByPeriod && typeof raw.honorariumByPeriod === 'object') {
    Object.entries(raw.honorariumByPeriod).forEach(([pid, val]) => {
      if (!UNSAFE_KEYS.has(pid)) {
        honorariumByPeriod[pid] = sanitizeHonor(val);
      }
    });
  }
  if (defaultPeriodId && !UNSAFE_KEYS.has(defaultPeriodId) && !honorariumByPeriod[defaultPeriodId] && raw.honorariumConfig) {
    honorariumByPeriod[defaultPeriodId] = sanitizeHonor(raw.honorariumConfig);
  }

  const applications = Array.isArray(raw.applications)
    ? raw.applications.map((a) => ({
        ...a,
        periodeId: a?.periodeId || defaultPeriodId,
      }))
    : [];

  return {
    seedVersion: Number(raw.seedVersion) || 1,
    users: validUsers,
    periods,
    semesters,
    classes,
    applications,
    pengesahanByPeriod,
    honorariumByPeriod,
    notifications: Array.isArray(raw.notifications) ? raw.notifications : [],
    auditLogs: Array.isArray(raw.auditLogs) ? raw.auditLogs : [],
  };
}

async function buildSeedUsers() {
  if (!import.meta.env.DEV) return [];
  const devPass = import.meta.env.VITE_DEV_SEED_PASSWORD || 'devadmin123';
  return Promise.all(
    DEV_SEED_ACCOUNTS.map(async (u) => ({
      ...u,
      status: 'Aktif',
      passwordHash: await hashPassword(devPass, u.salt),
    }))
  );
}

async function createInitialLocalDb() {
  // Temporary bootstrap accounts (1 per role) for standalone frontend testing before backend exists.
  // No fake PDF files, no fake grades, no fake submitted applications.
  const users = await buildSeedUsers();
  const initialPeriodId = 'per-2026-genap';

  const db = {
    seedVersion: SEED_VERSION,
    users,
    periods: [
      {
        id: initialPeriodId,
        nama: 'Genap 2026/2027',
        label: 'Rekrutmen Asisten Genap 2026/2027',
        tanggalMulai: '2026-12-01',
        tanggalTutup: '2026-12-20',
        status: 'Dibuka',
        isFinalized: false,
        finalizedAt: null,
      },
    ],
    semesters: [
      {
        id: initialPeriodId,
        nama: 'Genap 2026/2027',
        tanggalMulai: '2026-12-01',
        tanggalSelesai: '2026-12-20',
      },
    ],
    classes: [],
    applications: [],
    pengesahanByPeriod: {
      [initialPeriodId]: { ...DEFAULT_APPROVAL },
    },
    honorariumByPeriod: {
      [initialPeriodId]: { ...DEFAULT_HONOR },
    },
    notifications: [],
    auditLogs: [],
  };
  writeLocalDb(db);
  return db;
}

function readLocalDbSync() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return normalizeDb(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeLocalDb(db) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch (err) {
    if (err?.name === 'QuotaExceededError') {
      throw new Error('Penyimpanan browser penuh. Bersihkan cache browser lalu coba lagi.');
    }
    throw new Error('Gagal menyimpan data lokal di browser.');
  }
}

async function getDb() {
  if (!IS_REMOTE_API && import.meta.env.PROD) {
    throw new ApiError('Konfigurasi server backend (VITE_API_BASE_URL) belum diatur.', 503);
  }
  const existing = readLocalDbSync();
  if (existing) {
    // One-time migration preserving existing passwordHash & salt if user already changed password
    if (existing.seedVersion !== SEED_VERSION) {
      const freshSeeds = await buildSeedUsers();
      const seedMap = new Map(freshSeeds.map((u) => [u.id, u]));
      existing.users = existing.users.map((u) => {
        const s = seedMap.get(u.id);
        if (!s) return u;
        return {
          ...s,
          nama: u.nama || s.nama,
          email: u.email || s.email,
          nimNip: u.nimNip || s.nimNip,
          passwordHash: u.passwordHash || s.passwordHash,
          salt: u.salt || s.salt,
        };
      });
      freshSeeds.forEach((s) => {
        if (!existing.users.some((u) => u.id === s.id || u.email.toLowerCase() === s.email)) {
          existing.users.push(s);
        }
      });
      existing.seedVersion = SEED_VERSION;
      writeLocalDb(existing);
    }
    return existing;
  }
  return createInitialLocalDb();
}

function getSessionUserSync() {
  try {
    const raw = window.sessionStorage.getItem(SESSION_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.id !== 'string' || !isValidRole(parsed.role)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function setSessionUserSync(user) {
  try {
    if (user && isValidRole(user.role)) {
      window.sessionStorage.setItem(SESSION_USER_KEY, JSON.stringify(stripCreds(user)));
    } else {
      window.sessionStorage.removeItem(SESSION_USER_KEY);
    }
  } catch {
    // Ignore storage restriction
  }
}

/**
 * Resolve authoritative user from DB (prevents sessionStorage role tampering in standalone mode)
 */
function resolveActor(db, actor) {
  const session = getSessionUserSync();
  const lookupId = session?.id || actor?.id;
  if (!lookupId) throw new Error('Sesi tidak valid. Silakan login kembali.');
  const realUser = db.users.find((u) => u.id === lookupId);
  if (!realUser || realUser.status === 'Pending') {
    setSessionUserSync(null);
    throw new Error('Akun tidak aktif atau telah dihapus.');
  }
  return stripCreds(realUser);
}

function assertPerm(actor, perm) {
  if (!hasPermission(actor, perm)) {
    throw new Error('Akses ditolak untuk peran Anda.');
  }
}

function assertActiveOwner(db, userId) {
  const owner = db.users.find((u) => u.id === userId);
  if (!owner || owner.status === 'Pending') {
    throw new Error('Akun pendaftar belum diaktifkan Admin.');
  }
  return owner;
}

function cascadeUserIdentity(db, updatedUser) {
  const nextAvatar = updatedUser.avatarUrl ?? null;
  db.applications = db.applications.map((a) =>
    a.userId === updatedUser.id
      ? {
          ...a,
          nim: updatedUser.nimNip,
          nama: updatedUser.nama,
          email: updatedUser.email,
          avatarUrl: nextAvatar,
        }
      : a
  );
  db.classes = db.classes.map((c) => ({
    ...c,
    asisten: c.asisten.map((as) =>
      as.id === updatedUser.id
        ? { ...as, nim: updatedUser.nimNip, nama: updatedUser.nama, avatarUrl: nextAvatar }
        : as
    ),
  }));
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca file foto profil.'));
    reader.readAsDataURL(blob);
  });
}

function pushAudit(db, actor, action, oldValue, newValue) {
  db.auditLogs.unshift({
    id: generateId('log'),
    timestamp: new Date().toISOString(),
    time: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
    user: actor?.nama || 'Sistem',
    role: actor?.role || 'system',
    action: sanitizeText(action, 80),
    oldValue: sanitizeText(String(oldValue ?? '—'), 160) || '—',
    newValue: sanitizeText(String(newValue ?? '—'), 160) || '—',
  });
  db.auditLogs = db.auditLogs.slice(0, 200);
}

function pushNotification(db, targetUserId, targetRole, title, message) {
  db.notifications.unshift({
    id: generateId('notif'),
    targetUserId: targetUserId || null,
    targetRole: targetRole || null,
    title: sanitizeText(title, 80),
    message: sanitizeText(message, 200),
    read: false,
    createdAt: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
  });
  db.notifications = db.notifications.slice(0, 100);
}

export const api = {
  isRemote: IS_REMOTE_API,

  /* ---------------- PUBLIC (UNAUTHENTICATED INFO OR & REGISTER) ---------------- */
  async getPublicOpenPeriod() {
    if (IS_REMOTE_API) {
      const res = await http.get('/periods/public', { skipAuthHandler: true, omitAuth: true });
      return res?.data ?? res ?? null;
    }
    const db = await getDb();
    const p = db.periods.find((x) => x.status === 'Dibuka') || db.periods[0] || null;
    if (!p) return null;
    // Return only safe non-PII period metadata
    return {
      id: p.id,
      nama: p.nama,
      label: p.label,
      tanggalMulai: p.tanggalMulai,
      tanggalTutup: p.tanggalTutup,
      status: p.status,
    };
  },

  async submitPublicRegistration({
    nim,
    nama,
    email,
    password,
    periodeId,
    jadwalKuliah,
    cvFileObj,
    transkripFileObj,
  }) {
    const cleanNim = sanitizeText(nim, 24);
    const cleanNama = sanitizeText(nama, 80);
    const cleanEmail = sanitizeText(email, 100).toLowerCase();
    const idErr = validateIdentityByRole('mahasiswa', { nimNip: cleanNim, nama: cleanNama, email });
    if (idErr) throw new Error(idErr);
    const passErr = validatePasswordStrength(password);
    if (passErr) throw new Error(passErr);

    if (!Array.isArray(jadwalKuliah) || jadwalKuliah.length === 0) {
      throw new Error('Minimal 1 jadwal kuliah wajib diisi.');
    }
    if (jadwalKuliah.length > 30) {
      throw new Error('Maksimal 30 baris jadwal kuliah.');
    }

    const cleanSchedules = jadwalKuliah.map((j, idx) => {
      const mk = sanitizeText(j?.mataKuliah, 80);
      if (!mk) throw new Error(`Mata kuliah baris ${idx + 1} belum diisi.`);
      if (!VALID_DAYS.includes(j?.hari)) throw new Error(`Hari baris ${idx + 1} tidak valid.`);
      if (!isValidTime24(j?.jamMulai) || !isValidTime24(j?.jamSelesai)) {
        throw new Error(`Format jam baris ${idx + 1} tidak valid.`);
      }
      if (timeToMinutes(j.jamMulai) >= timeToMinutes(j.jamSelesai)) {
        throw new Error(`Jam selesai baris ${idx + 1} harus setelah jam mulai.`);
      }
      return {
        id: j?.id ? sanitizeText(String(j.id), 48) : generateId('jk'),
        mataKuliah: mk,
        hari: j.hari,
        jamMulai: j.jamMulai,
        jamSelesai: j.jamSelesai,
      };
    });

    for (let i = 0; i < cleanSchedules.length; i += 1) {
      for (let j = i + 1; j < cleanSchedules.length; j += 1) {
        const a = cleanSchedules[i];
        const b = cleanSchedules[j];
        if (a.hari === b.hari && isTimeOverlap(a.jamMulai, a.jamSelesai, b.jamMulai, b.jamSelesai)) {
          throw new Error(`"${a.mataKuliah}" bentrok dengan "${b.mataKuliah}" (${a.hari}).`);
        }
      }
    }

    const verifiedCv = await validatePdfFile(cvFileObj);
    if (!verifiedCv.valid) throw new Error(`CV: ${verifiedCv.error}`);
    const verifiedTr = await validatePdfFile(transkripFileObj);
    if (!verifiedTr.valid) throw new Error(`Transkrip: ${verifiedTr.error}`);

    if (IS_REMOTE_API) {
      const fd = new FormData();
      fd.append('nim', cleanNim);
      fd.append('nama', cleanNama);
      fd.append('email', cleanEmail);
      fd.append('password', password);
      fd.append('periode_id', String(periodeId));
      fd.append('jadwal_kuliah', JSON.stringify(cleanSchedules));
      fd.append('cv', cvFileObj, verifiedCv.name);
      fd.append('transkrip', transkripFileObj, verifiedTr.name);
      const res = await http.post('/public/register', fd, {
        skipAuthHandler: true,
        omitAuth: true,
        timeout: 60000,
      });
      return res?.data ?? res;
    }

    const db = await getDb();
    const period = db.periods.find((p) => p.id === periodeId);
    if (!period || period.status !== 'Dibuka') {
      throw new Error('Periode pendaftaran sedang ditutup.');
    }

    // Neutral duplicate message to avoid revealing pending vs active account state (anti-enumeration)
    const exists = db.users.some(
      (u) =>
        u.nimNip.toLowerCase() === cleanNim.toLowerCase() ||
        u.email.toLowerCase() === cleanEmail
    );
    if (exists) {
      throw new Error('NIM atau email sudah terdaftar. Jika sudah memiliki akun, silakan masuk.');
    }

    const userId = generateId('u');
    const appId = generateId('app');
    const cvBlobId = `${appId}-cv`;
    const trBlobId = `${appId}-transkrip`;
    const salt = generateSalt();
    const passwordHash = await hashPassword(password, salt);
    const tanggalDaftar = new Date().toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });

    let savedCv = false;
    let savedTr = false;
    try {
      await savePdfBlob(cvBlobId, cvFileObj, { name: verifiedCv.name, sizeLabel: verifiedCv.size });
      savedCv = true;
      await savePdfBlob(trBlobId, transkripFileObj, {
        name: verifiedTr.name,
        sizeLabel: verifiedTr.size,
      });
      savedTr = true;

      // Role is ALWAYS hardcoded to 'mahasiswa' and status to 'Pending' (prevents privilege escalation)
      const pendingUser = {
        id: userId,
        nimNip: cleanNim,
        nama: cleanNama,
        email: cleanEmail,
        role: 'mahasiswa',
        status: 'Pending',
        pendingPeriodId: period.id,
        pendingPeriodNama: period.nama,
        tanggalDaftar,
        salt,
        passwordHash,
      };

      const createdApp = {
        id: appId,
        userId,
        nim: cleanNim,
        nama: cleanNama,
        email: cleanEmail,
        periodeId: period.id,
        periodeNama: period.nama,
        statusBerkas: 'Menunggu Verifikasi',
        catatanBerkas: '',
        cvFile: {
          id: cvBlobId,
          name: verifiedCv.name,
          size: verifiedCv.size,
          mime: 'application/pdf',
          uploadedAt: new Date().toISOString(),
        },
        transkripFile: {
          id: trBlobId,
          name: verifiedTr.name,
          size: verifiedTr.size,
          mime: 'application/pdf',
          uploadedAt: new Date().toISOString(),
        },
        jadwalKuliah: cleanSchedules,
        wawancara: null,
        upgrading: null,
        nilaiWawancara: '',
        nilaiLatihan: '',
        nilaiTB: '',
        statusKelulusan: '',
        lastAnnouncedStatus: '',
        diumumkan: false,
        tanggalDaftar,
      };

      db.users.unshift(pendingUser);
      db.applications.unshift(createdApp);
      pushAudit(
        db,
        { nama: cleanNama, role: 'mahasiswa' },
        'Pendaftaran Publik',
        '—',
        `${cleanNama} (${cleanNim}) · Pending`
      );
      pushNotification(
        db,
        null,
        'admin',
        'Pendaftar Baru (Pending)',
        `${cleanNama} (${cleanNim}) menunggu aktivasi akun.`
      );
      writeLocalDb(db);

      return {
        nim: cleanNim,
        nama: cleanNama,
        email: cleanEmail,
        periodeNama: period.nama,
        tanggalDaftar,
        status: 'Pending',
      };
    } catch (err) {
      if (savedCv) await deletePdfBlob(cvBlobId);
      if (savedTr) await deletePdfBlob(trBlobId);
      throw err;
    }
  },

  /* ---------------- AUTH ---------------- */
  async getSession() {
    if (IS_REMOTE_API) {
      if (!getAuthToken()) return null;
      try {
        const res = await http.get('/auth/me', { skipAuthHandler: true });
        const user = res?.data ?? res;
        if (!user || !isValidRole(user.role) || user.status !== 'Aktif') {
          setAuthToken('');
          return null;
        }
        return user;
      } catch (err) {
        if (err?.status === 401 || err?.status === 403) {
          setAuthToken('');
        }
        return null;
      }
    }
    const db = await getDb();
    const stored = getSessionUserSync();
    if (!stored) return null;
    const real = db.users.find((u) => u.id === stored.id);
    if (!real || !isValidRole(real.role) || real.status === 'Pending') {
      setSessionUserSync(null);
      return null;
    }
    const safe = stripCreds(real);
    setSessionUserSync(safe);
    return safe;
  },

  async login({ identifier, password }) {
    if (IS_REMOTE_API) {
      const res = await http.post(
        '/auth/login',
        { identifier: sanitizeText(identifier, 100), password },
        { skipAuthHandler: true, omitAuth: true }
      );
      const payload = res?.data ?? res;
      const user = payload?.user ?? payload;
      if (!user || !isValidRole(user.role)) {
        setAuthToken('');
        throw new ApiError('Respons akun server tidak valid.', 502);
      }
      if (user.status === 'Pending') {
        setAuthToken('');
        throw new ApiError('Akun Anda masih menunggu aktivasi dari Admin.', 403);
      }
      if (user.status === 'Nonaktif') {
        setAuthToken('');
        throw new ApiError(
          'Akun Anda sedang dinonaktifkan oleh Admin. Hubungi pengelola lab untuk mengaktifkan kembali.',
          403
        );
      }
      if (typeof payload?.token === 'string' && payload.token) {
        setAuthToken(payload.token);
      } else {
        setAuthToken('');
        throw new ApiError('Token sesi server tidak ditemukan.', 502);
      }
      return user;
    }

    const db = await getDb();
    const clean = sanitizeText(identifier, 100).toLowerCase();
    if (!clean || typeof password !== 'string' || !password) {
      throw new ApiError('NIM/Email dan kata sandi wajib diisi.', 400);
    }
    const user = db.users.find(
      (u) => u.email.toLowerCase() === clean || u.nimNip.toLowerCase() === clean
    );
    if (!user) throw new ApiError('NIM/Email atau kata sandi salah.', 401);

    // Verify password hash FIRST before revealing Pending status (prevents account enumeration)
    const ok = await verifyPassword(password, user.passwordHash, user.salt);
    if (!ok) throw new ApiError('NIM/Email atau kata sandi salah.', 401);
    if (user.status === 'Pending') {
      throw new ApiError('Akun Anda masih menunggu aktivasi dari Admin.', 403);
    }

    const safe = stripCreds(user);
    setSessionUserSync(safe);
    return safe;
  },

  async logout() {
    if (IS_REMOTE_API) {
      try {
        await http.post('/auth/logout', undefined, { skipAuthHandler: true, timeout: 5000 });
      } catch {
        // Non-fatal network/timeout error on logout; clear local token anyway
      } finally {
        setAuthToken('');
      }
      return;
    }
    setSessionUserSync(null);
  },

  async updateProfile({ nama, email, currentPassword, newPassword }) {
    const cleanNama = sanitizeText(nama, 80);
    const cleanEmail = sanitizeText(email, 100).toLowerCase();
    if (!isValidHumanName(cleanNama)) {
      throw new Error(
        'Nama lengkap minimal 2 huruf dan hanya boleh berisi huruf, spasi, titik, koma, tanda kutip, atau strip.'
      );
    }
    if (!isValidEmail(cleanEmail)) throw new Error('Format email tidak valid.');
    if (newPassword) {
      if (!currentPassword) throw new Error('Masukkan kata sandi saat ini.');
      const passErr = validatePasswordStrength(newPassword);
      if (passErr) throw new Error(passErr);
      if (newPassword === currentPassword) {
        throw new Error('Kata sandi baru harus berbeda dari kata sandi saat ini.');
      }
    }

    if (IS_REMOTE_API) {
      const res = await http.patch('/auth/profile', {
        nama: cleanNama,
        email: cleanEmail,
        currentPassword: newPassword ? currentPassword : undefined,
        newPassword: newPassword || undefined,
      });
      const updated = res?.data ?? res;
      if (!updated || !isValidRole(updated.role)) {
        throw new ApiError('Respons profil server tidak valid.', 502);
      }
      return updated;
    }

    const db = await getDb();
    const session = resolveActor(db);
    const idx = db.users.findIndex((u) => u.id === session.id);
    if (idx === -1) throw new Error('Akun tidak ditemukan.');

    const dupEmail = db.users.some((u) => u.id !== session.id && u.email.toLowerCase() === cleanEmail);
    if (dupEmail) throw new Error('Email sudah digunakan akun lain.');

    const prev = db.users[idx];
    const user = { ...prev, nama: cleanNama, email: cleanEmail };

    if (newPassword) {
      const validOld = await verifyPassword(currentPassword, prev.passwordHash, prev.salt);
      if (!validOld) throw new Error('Kata sandi saat ini salah.');
      const nextSalt = generateSalt();
      user.salt = nextSalt;
      user.passwordHash = await hashPassword(newPassword, nextSalt);
      pushAudit(db, session, 'Ubah Password', user.nimNip, 'Hash & salt diperbarui');
    }

    if (prev.nama !== cleanNama || prev.email !== cleanEmail) {
      pushAudit(db, session, 'Ubah Profil', `${prev.nama} (${prev.email})`, `${cleanNama} (${cleanEmail})`);
    }

    db.users[idx] = user;
    cascadeUserIdentity(db, user);
    writeLocalDb(db);
    const safe = stripCreds(user);
    setSessionUserSync(safe);
    return safe;
  },

  async uploadAvatar(blobOrFile) {
    const check = await validateAvatarSourceFile(blobOrFile, { maxBytes: MAX_AVATAR_BYTES });
    if (!check.valid) throw new Error(check.error);

    if (IS_REMOTE_API) {
      const fd = new FormData();
      fd.append('avatar', blobOrFile, `avatar.${check.ext}`);
      const res = await http.post('/auth/avatar', fd, { timeout: 30000 });
      const updated = res?.data ?? res;
      if (!updated || !isValidRole(updated.role)) {
        throw new ApiError('Respons foto profil server tidak valid.', 502);
      }
      return updated;
    }

    const db = await getDb();
    const session = resolveActor(db);
    const idx = db.users.findIndex((u) => u.id === session.id);
    if (idx === -1) throw new Error('Akun tidak ditemukan.');
    const dataUrl = await blobToDataUrl(blobOrFile);
    const prev = db.users[idx];
    const user = { ...prev, avatarUrl: dataUrl };
    db.users[idx] = user;
    cascadeUserIdentity(db, user);
    pushAudit(db, session, 'Ubah Foto Profil', prev.avatarUrl ? 'Ada foto' : '—', `Diperbarui (${check.size})`);
    writeLocalDb(db);
    const safe = stripCreds(user);
    setSessionUserSync(safe);
    return safe;
  },

  async deleteAvatar() {
    if (IS_REMOTE_API) {
      const res = await http.delete('/auth/avatar');
      const updated = res?.data ?? res;
      if (!updated || !isValidRole(updated.role)) {
        throw new ApiError('Respons foto profil server tidak valid.', 502);
      }
      return updated;
    }

    const db = await getDb();
    const session = resolveActor(db);
    const idx = db.users.findIndex((u) => u.id === session.id);
    if (idx === -1) throw new Error('Akun tidak ditemukan.');
    const prev = db.users[idx];
    const user = { ...prev, avatarUrl: null };
    db.users[idx] = user;
    cascadeUserIdentity(db, user);
    if (prev.avatarUrl) {
      pushAudit(db, session, 'Hapus Foto Profil', 'Ada foto', 'Dihapus');
    }
    writeLocalDb(db);
    const safe = stripCreds(user);
    setSessionUserSync(safe);
    return safe;
  },

  /* ---------------- PERSONAL ACTIVE CLASS SCHEDULES ---------------- */
  async getMySchedules() {
    if (IS_REMOTE_API) {
      const res = await http.get('/auth/schedules');
      const d = res?.data ?? res;
      return {
        schedules: Array.isArray(d?.schedules) ? d.schedules : [],
        updatedAt: d?.updatedAt || null,
        changeReason: d?.changeReason || '',
      };
    }
    return { schedules: [], updatedAt: null, changeReason: '' };
  },

  async saveMySchedules({ schedules, alasan = '' }) {
    if (!Array.isArray(schedules)) throw new Error('Format jadwal kuliah tidak valid.');
    if (schedules.length > 30) throw new Error('Maksimal 30 baris jadwal kuliah.');
    const cleanSchedules = schedules.map((j, idx) => {
      const mk = sanitizeText(j?.mataKuliah, 80);
      if (!mk) throw new Error(`Mata kuliah baris ${idx + 1} belum diisi.`);
      if (!VALID_DAYS.includes(j?.hari)) throw new Error(`Hari baris ${idx + 1} tidak valid.`);
      if (!isValidTime24(j?.jamMulai) || !isValidTime24(j?.jamSelesai)) {
        throw new Error(`Format jam baris ${idx + 1} tidak valid.`);
      }
      if (timeToMinutes(j.jamMulai) >= timeToMinutes(j.jamSelesai)) {
        throw new Error(`Jam selesai baris ${idx + 1} harus setelah jam mulai.`);
      }
      return { mataKuliah: mk, hari: j.hari, jamMulai: j.jamMulai, jamSelesai: j.jamSelesai };
    });
    for (let i = 0; i < cleanSchedules.length; i += 1) {
      for (let j = i + 1; j < cleanSchedules.length; j += 1) {
        const a = cleanSchedules[i];
        const b = cleanSchedules[j];
        if (a.hari === b.hari && isTimeOverlap(a.jamMulai, a.jamSelesai, b.jamMulai, b.jamSelesai)) {
          throw new Error(`"${a.mataKuliah}" bentrok dengan "${b.mataKuliah}" (${a.hari}).`);
        }
      }
    }
    if (IS_REMOTE_API) {
      const res = await http.put('/auth/schedules', {
        schedules: cleanSchedules,
        alasan: sanitizeText(alasan, 200),
      });
      return res?.data ?? res;
    }
    return { schedules: cleanSchedules, updatedAt: new Date().toISOString(), changeReason: alasan, conflicts: [] };
  },

  /* ---------------- BOOTSTRAP DATA (DECOUPLED: OR PERIOD vs PRAKTIKUM SEMESTER) ---------------- */
  async fetchWorkspaceState(actor, requestedPeriodId = '', requestedSemesterId = '') {
    if (IS_REMOTE_API) {
      const pQs =
        actor.role !== 'mahasiswa' && requestedPeriodId
          ? `?periodeId=${enc(requestedPeriodId)}`
          : '';
      const sQs =
        actor.role !== 'mahasiswa' && requestedSemesterId
          ? `?semesterId=${enc(requestedSemesterId)}`
          : '';
      const isAdmin = actor.role === 'admin';
      const hasPersonalSchedule = actor.role === 'mahasiswa' || actor.role === 'koordinator';
      const [
        periodsRes,
        semestersRes,
        classesRes,
        appsRes,
        approvalRes,
        honorRes,
        notifRes,
        usersRes,
        auditRes,
        mySchedRes,
        upgradingRes,
        interviewersRes,
        criteriaRes,
        courseDocsRes,
        courseApprovalsRes,
      ] = await Promise.all([
        http.get('/periods'),
        http.get('/semesters'),
        isAdmin ? Promise.resolve([]) : http.get(`/classes${sQs}`),
        actor.role === 'mahasiswa'
          ? http.get('/applications/me').then((r) => {
              const d = r?.data ?? r;
              return d ? (Array.isArray(d) ? d : [d]) : [];
            })
          : ['koordinator', 'kepala'].includes(actor.role)
          ? http.get(`/applications${pQs}`)
          : Promise.resolve([]),
        isAdmin ? Promise.resolve({ ...DEFAULT_APPROVAL }) : http.get(`/approvals/current${sQs}`),
        actor.role === 'kepala'
          ? http.get(`/honorarium/config${sQs}`)
          : Promise.resolve({ ...DEFAULT_HONOR }),
        http.get('/notifications').catch(() => []),
        isAdmin ? http.get('/users') : Promise.resolve([]),
        ['admin', 'kepala'].includes(actor.role)
          ? http.get('/audit-logs').catch(() => [])
          : Promise.resolve([]),
        hasPersonalSchedule
          ? http.get('/auth/schedules').catch(() => ({ schedules: [], updatedAt: null, changeReason: '' }))
          : Promise.resolve({ schedules: [], updatedAt: null, changeReason: '' }),
        isAdmin ? Promise.resolve([]) : http.get(`/upgrading-schedules${pQs}`).catch(() => []),
        actor.role === 'koordinator' ? http.get('/interviewers').catch(() => []) : Promise.resolve([]),
        ['koordinator', 'kepala'].includes(actor.role)
          ? http.get(`/criteria${pQs}`).catch(() => [])
          : Promise.resolve([]),
        ['koordinator', 'kepala'].includes(actor.role)
          ? http.get(`/course-documents${sQs}`).catch(() => [])
          : Promise.resolve([]),
        ['koordinator', 'kepala'].includes(actor.role)
          ? http.get(`/course-approvals${sQs}`).catch(() => [])
          : Promise.resolve([]),
      ]);

      const unwrap = (x) => (x && typeof x === 'object' && 'data' in x ? x.data : x);
      const rawPeriods = unwrap(periodsRes);
      const periods = Array.isArray(rawPeriods) ? rawPeriods : [];
      const resolvedPeriodId =
        actor.role !== 'mahasiswa' && requestedPeriodId && periods.some((p) => p.id === requestedPeriodId)
          ? requestedPeriodId
          : getDefaultPeriodId(periods);

      const rawSemesters = unwrap(semestersRes);
      const semesters = Array.isArray(rawSemesters) ? rawSemesters : [];
      const resolvedSemesterId =
        actor.role !== 'mahasiswa' && requestedSemesterId && semesters.some((s) => s.id === requestedSemesterId)
          ? requestedSemesterId
          : getDefaultSemesterId(semesters);

      const rawClasses = unwrap(classesRes);
      const classes =
        resolvedSemesterId && Array.isArray(rawClasses)
          ? rawClasses.filter((c) => {
              const sid = c.semesterId || c.periodeId;
              return !sid || sid === resolvedSemesterId;
            })
          : [];

      const rawApps = unwrap(appsRes);
      const allAppsArr = Array.isArray(rawApps) ? rawApps : [];
      const scopedApps = resolvedPeriodId
        ? allAppsArr.filter((a) => !a.periodeId || a.periodeId === resolvedPeriodId)
        : [];

      const rawApproval = unwrap(approvalRes);
      const rawUsers = unwrap(usersRes);
      const rawNotifs = unwrap(notifRes);
      const rawAudit = unwrap(auditRes);
      const rawMySched = unwrap(mySchedRes);
      const rawUpgrading = unwrap(upgradingRes);
      const rawInterviewers = unwrap(interviewersRes);
      const rawCriteria = unwrap(criteriaRes);
      const rawCourseDocs = unwrap(courseDocsRes);
      const rawCourseApprovals = unwrap(courseApprovalsRes);

      return {
        resolvedPeriodId,
        resolvedSemesterId,
        users: Array.isArray(rawUsers) ? rawUsers : [],
        periods,
        semesters,
        classes,
        applications: scopedApps,
        allApplications: actor.role === 'mahasiswa' ? allAppsArr : [],
        mySchedules: Array.isArray(rawMySched?.schedules) ? rawMySched.schedules : [],
        mySchedulesMeta: {
          updatedAt: rawMySched?.updatedAt || null,
          changeReason: rawMySched?.changeReason || '',
        },
        upgradingSchedules:
          resolvedPeriodId && Array.isArray(rawUpgrading)
            ? rawUpgrading.filter((u) => !u.periodeId || u.periodeId === resolvedPeriodId)
            : [],
        interviewers: Array.isArray(rawInterviewers) ? rawInterviewers : [],
        criteria:
          resolvedPeriodId && Array.isArray(rawCriteria)
            ? rawCriteria.filter((c) => !c.periodeId || c.periodeId === resolvedPeriodId)
            : [],
        courseDocuments: Array.isArray(rawCourseDocs) ? rawCourseDocs : [],
        courseApprovals: Array.isArray(rawCourseApprovals) ? rawCourseApprovals : [],
        pengesahan:
          rawApproval && typeof rawApproval === 'object'
            ? { ...DEFAULT_APPROVAL, ...rawApproval }
            : { ...DEFAULT_APPROVAL },
        honorariumConfig: sanitizeHonor(unwrap(honorRes)),
        hasilDiumumkan: scopedApps.some((a) => a.diumumkan),
        notifications: Array.isArray(rawNotifs) ? rawNotifs : [],
        auditLogs: Array.isArray(rawAudit) ? rawAudit : [],
      };
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    const targetPeriodId =
      realActor.role === 'mahasiswa'
        ? getDefaultPeriodId(db.periods)
        : resolvePeriodId(db, requestedPeriodId);

    const mappedSemesters = (db.semesters || []).map((s) => {
      const appr = getPeriodApproval(db, s.id);
      const rawStatus = appr.status || 'Menunggu Pengesahan';
      return {
        ...s,
        approvalStatus:
          realActor.role === 'mahasiswa' && rawStatus === 'Perlu Revisi'
            ? 'Menunggu Pengesahan'
            : rawStatus,
        isApproved: rawStatus === 'Disahkan',
      };
    });
    const targetSemesterId =
      realActor.role === 'mahasiswa'
        ? getDefaultSemesterId(mappedSemesters)
        : resolveSemesterId(db, requestedSemesterId);

    const allStudentApps =
      realActor.role === 'mahasiswa'
        ? db.applications.filter((a) => a.userId === realActor.id)
        : [];

    const activeUserIds = new Set(
      db.users.filter((u) => u.status !== 'Pending').map((u) => u.id)
    );

    const scopedApps =
      realActor.role === 'mahasiswa'
        ? targetPeriodId
          ? allStudentApps.filter((a) => a.periodeId === targetPeriodId)
          : []
        : ['koordinator', 'kepala'].includes(realActor.role) && targetPeriodId
        ? db.applications.filter(
            (a) => a.periodeId === targetPeriodId && activeUserIds.has(a.userId)
          )
        : [];

    const scopedClasses = targetSemesterId
      ? db.classes.filter((c) => (c.semesterId || c.periodeId) === targetSemesterId)
      : [];

    if (!db.criteriaByPeriod || typeof db.criteriaByPeriod !== 'object') {
      db.criteriaByPeriod = {};
    }
    let scopedCriteria = [];
    if (targetPeriodId && ['koordinator', 'kepala'].includes(realActor.role)) {
      if (!Array.isArray(db.criteriaByPeriod[targetPeriodId]) || db.criteriaByPeriod[targetPeriodId].length === 0) {
        const seeded = [
          { id: `${targetPeriodId}-c1`, periodeId: targetPeriodId, kode: 'C1', nama: 'Wawancara', tipe: 'benefit', bobot: 34, nilaiMaks: 100, urutan: 1, legacyField: 'nilaiWawancara' },
          { id: `${targetPeriodId}-c2`, periodeId: targetPeriodId, kode: 'C2', nama: 'Latihan', tipe: 'benefit', bobot: 33, nilaiMaks: 100, urutan: 2, legacyField: 'nilaiLatihan' },
          { id: `${targetPeriodId}-c3`, periodeId: targetPeriodId, kode: 'C3', nama: 'Tugas Besar', tipe: 'benefit', bobot: 33, nilaiMaks: 100, urutan: 3, legacyField: 'nilaiTB' },
        ];
        db.criteriaByPeriod[targetPeriodId] = seeded;
      }
      scopedCriteria = db.criteriaByPeriod[targetPeriodId];
      scopedApps.forEach((a) => {
        if (!a.scores || typeof a.scores !== 'object') {
          const m = {};
          scopedCriteria.forEach((c) => {
            if (c.legacyField && a[c.legacyField] !== '' && a[c.legacyField] !== null && a[c.legacyField] !== undefined) {
              const n = Number(a[c.legacyField]);
              if (Number.isFinite(n)) m[c.id] = n;
            }
          });
          a.scores = m;
        }
      });
    }

    return {
      resolvedPeriodId: targetPeriodId,
      resolvedSemesterId: targetSemesterId,
      users: realActor.role === 'admin' ? db.users.map(stripCreds) : [],
      periods: db.periods.map((p) => ({ ...p, isFinalized: Boolean(p.isFinalized) })),
      semesters: mappedSemesters,
      classes: scopedClasses,
      applications: scopedApps,
      allApplications: allStudentApps,
      mySchedules: [],
      mySchedulesMeta: { updatedAt: null, changeReason: '' },
      upgradingSchedules: [],
      interviewers: [],
      criteria: scopedCriteria,
      pengesahan: getPeriodApproval(db, targetSemesterId),
      honorariumConfig:
        realActor.role === 'kepala' ? getPeriodHonor(db, targetSemesterId) : { ...DEFAULT_HONOR },
      hasilDiumumkan: scopedApps.some((a) => a.diumumkan),
      notifications: db.notifications.filter(
        (n) =>
          (n.targetUserId && n.targetUserId === realActor.id) ||
          (n.targetRole && n.targetRole === realActor.role)
      ),
      auditLogs: ['admin', 'kepala'].includes(realActor.role) ? db.auditLogs : [],
    };
  },

  /* ---------------- ADMIN: USERS (FR-01A) ---------------- */
  async createUser(data, actor) {
    const cleanNim = sanitizeText(data?.nimNip, 24);
    const cleanNama = sanitizeText(data?.nama, 80);
    const cleanEmail = sanitizeText(data?.email, 100).toLowerCase();
    const role = data?.role;
    if (!isValidRole(role)) throw new Error('Peran akun tidak valid.');
    const idErr = validateIdentityByRole(role, {
      nimNip: cleanNim,
      nama: cleanNama,
      email: data?.email || '',
    });
    if (idErr) throw new Error(idErr);
    const passErr = validatePasswordStrength(data?.password);
    if (passErr) throw new Error(passErr);

    if (IS_REMOTE_API) {
      const res = await http.post('/users', {
        nimNip: cleanNim,
        nama: cleanNama,
        email: cleanEmail,
        role,
        password: data.password,
      });
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'users:manage');

    if (
      db.users.some(
        (u) => u.nimNip.toLowerCase() === cleanNim.toLowerCase() || u.email.toLowerCase() === cleanEmail
      )
    ) {
      throw new Error('NIM/NIP atau email sudah terdaftar.');
    }
    const salt = generateSalt();
    const user = {
      id: generateId('u'),
      nimNip: cleanNim,
      nama: cleanNama,
      email: cleanEmail,
      role,
      status: 'Aktif',
      salt,
      passwordHash: await hashPassword(data.password, salt),
    };
    db.users.unshift(user);
    pushAudit(db, realActor, 'Tambah Akun', '—', `${cleanNama} (${role})`);
    writeLocalDb(db);
    return stripCreds(user);
  },

  async updateUser(id, data, actor) {
    const cleanNim = sanitizeText(data?.nimNip, 24);
    const cleanNama = sanitizeText(data?.nama, 80);
    const cleanEmail = sanitizeText(data?.email, 100).toLowerCase();
    const role = data?.role;
    if (!isValidRole(role)) throw new Error('Peran akun tidak valid.');
    if (!isValidHumanName(cleanNama)) {
      throw new Error(
        'Nama lengkap minimal 2 huruf dan hanya boleh berisi huruf, spasi, titik, koma, tanda kutip, atau strip.'
      );
    }
    if (!isValidNimNip(cleanNim)) throw new Error('NIM/NIP 4–24 karakter alfanumerik.');
    if (!isValidEmail(cleanEmail)) throw new Error('Format email tidak valid.');

    if (IS_REMOTE_API) {
      const res = await http.patch(`/users/${enc(id)}`, {
        nimNip: cleanNim,
        nama: cleanNama,
        email: cleanEmail,
        role,
      });
      const updated = res?.data ?? res;
      if (!updated || !isValidRole(updated.role)) {
        throw new ApiError('Respons akun server tidak valid.', 502);
      }
      return updated;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'users:manage');

    const idx = db.users.findIndex((u) => u.id === id);
    if (idx === -1) throw new Error('Akun tidak ditemukan.');
    const prev = db.users[idx];
    if (prev.status === 'Pending') {
      throw new Error('Aktifkan akun pendaftar terlebih dahulu sebelum mengubah data.');
    }

    if (prev.role === 'admin' && role !== 'admin') {
      const adminCount = db.users.filter((u) => u.role === 'admin' && u.status !== 'Pending').length;
      if (id === realActor.id) {
        throw new Error('Tidak dapat mengubah peran akun Admin yang sedang dipakai.');
      }
      if (adminCount <= 1) {
        throw new Error('Minimal harus tersisa 1 akun Admin aktif.');
      }
    }

    if (prev.role === 'mahasiswa' && role !== 'mahasiswa') {
      const inApproved = db.classes.some(
        (c) => c.asisten.some((a) => a.id === id) && isPeriodApproved(db, c.periodeId)
      );
      if (inApproved) {
        throw new Error(
          'Tidak dapat mengubah peran asisten yang tercatat pada jadwal periode yang sudah disahkan.'
        );
      }
    }

    const dup = db.users.some(
      (u) =>
        u.id !== id &&
        (u.nimNip.toLowerCase() === cleanNim.toLowerCase() || u.email.toLowerCase() === cleanEmail)
    );
    if (dup) throw new Error('NIM/NIP atau email sudah dipakai akun lain.');

    const updated = { ...prev, nimNip: cleanNim, nama: cleanNama, email: cleanEmail, role };
    db.users[idx] = updated;
    if (prev.role === 'mahasiswa' && role !== 'mahasiswa') {
      db.classes = db.classes.map((c) => ({
        ...c,
        asisten: c.asisten.filter((a) => a.id !== id),
      }));
    }
    cascadeUserIdentity(db, updated);
    pushAudit(db, realActor, 'Edit Akun', `${prev.nama} (${prev.role})`, `${cleanNama} (${role})`);
    writeLocalDb(db);

    const safe = stripCreds(updated);
    if (id === realActor.id) setSessionUserSync(safe);
    return safe;
  },

  async resetUserPassword(id, newPassword, actor) {
    const passErr = validatePasswordStrength(newPassword);
    if (passErr) throw new Error(passErr);

    if (IS_REMOTE_API) {
      await http.post(`/users/${enc(id)}/reset-password`, { newPassword });
      return;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'users:manage');

    const idx = db.users.findIndex((u) => u.id === id);
    if (idx === -1) throw new Error('Akun tidak ditemukan.');
    if (id === realActor.id) {
      throw new Error(
        'Gunakan menu Profil (pojok kiri bawah) untuk mengganti kata sandi akun Anda sendiri.'
      );
    }
    if (db.users[idx].status === 'Pending') {
      throw new Error('Aktifkan akun pendaftar terlebih dahulu sebelum mereset password.');
    }
    const nextSalt = generateSalt();
    db.users[idx].salt = nextSalt;
    db.users[idx].passwordHash = await hashPassword(newPassword, nextSalt);
    pushAudit(db, realActor, 'Reset Password', db.users[idx].nama, 'Hash & salt password diperbarui');
    writeLocalDb(db);
  },

  async deleteUser(id, actor) {
    if (IS_REMOTE_API) {
      await http.delete(`/users/${enc(id)}`);
      return;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'users:manage');
    if (id === realActor.id) throw new Error('Tidak dapat menghapus akun sendiri.');

    const target = db.users.find((u) => u.id === id);
    if (!target) throw new Error('Akun tidak ditemukan.');
    if (target.status === 'Pending') {
      throw new Error('Gunakan tombol Tolak di antrean aktivasi untuk menghapus pendaftar Pending.');
    }

    if (target.role === 'admin') {
      const adminCount = db.users.filter((u) => u.role === 'admin' && u.status !== 'Pending').length;
      if (adminCount <= 1) throw new Error('Minimal harus tersisa 1 akun Admin aktif.');
    }

    // Protect historical honorarium archives across ALL periods
    const inApprovedPeriod = db.classes.some(
      (c) => c.asisten.some((a) => a.id === id) && isPeriodApproved(db, c.periodeId)
    );
    if (inApprovedPeriod) {
      throw new Error('Tidak dapat menghapus asisten yang tercatat pada jadwal periode yang sudah disahkan.');
    }

    const orphanApps = db.applications.filter((a) => a.userId === id);
    const blobIds = [];
    orphanApps.forEach((a) => {
      if (a.cvFile?.id) blobIds.push(a.cvFile.id);
      if (a.transkripFile?.id) blobIds.push(a.transkripFile.id);
    });

    db.users = db.users.filter((u) => u.id !== id);
    db.applications = db.applications.filter((a) => a.userId !== id);
    db.classes = db.classes.map((c) => ({
      ...c,
      asisten: c.asisten.filter((a) => a.id !== id),
    }));
    pushAudit(db, realActor, 'Hapus Akun', `${target.nama} (${target.role})`, 'Dihapus');
    writeLocalDb(db);

    await Promise.all(blobIds.map((bid) => deletePdfBlob(bid)));
  },

  async approvePendingUser(id, actor) {
    if (IS_REMOTE_API) {
      const res = await http.post(`/users/${enc(id)}/approve`);
      return res?.data ?? res;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'users:manage');

    const idx = db.users.findIndex((u) => u.id === id);
    if (idx === -1) throw new Error('Akun pendaftar tidak ditemukan.');
    const target = db.users[idx];
    if (target.status !== 'Pending') {
      throw new Error('Akun ini sudah aktif.');
    }

    const pendingApp = db.applications.find((a) => a.userId === target.id);
    if (pendingApp && isPeriodApproved(db, pendingApp.periodeId)) {
      throw new Error(
        'Periode lamaran akun ini sudah disahkan. Tolak pendaftar agar dapat mendaftar di periode berikutnya.'
      );
    }

    db.users[idx] = { ...target, status: 'Aktif' };
    pushAudit(db, realActor, 'Aktivasi Akun', `${target.nama}: Pending`, 'Aktif');
    pushNotification(
      db,
      target.id,
      null,
      'Akun Diaktifkan',
      'Akun Anda telah aktif. Pantau progres seleksi di menu Status Seleksi.'
    );
    if (pendingApp) {
      pushNotification(
        db,
        null,
        'koordinator',
        'Pendaftar Baru',
        `${target.nama} siap diverifikasi berkasnya (${pendingApp.periodeNama || 'periode aktif'}).`
      );
    }
    writeLocalDb(db);
    return stripCreds(db.users[idx]);
  },

  async rejectPendingUser(id, actor) {
    if (IS_REMOTE_API) {
      await http.post(`/users/${enc(id)}/reject`);
      return;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'users:manage');

    const target = db.users.find((u) => u.id === id);
    if (!target) throw new Error('Pendaftar tidak ditemukan.');
    if (target.status !== 'Pending') {
      throw new Error('Hanya akun berstatus Pending yang dapat ditolak lewat antrean.');
    }

    const orphanApps = db.applications.filter((a) => a.userId === id);
    const blobIds = [];
    orphanApps.forEach((a) => {
      if (a.cvFile?.id) blobIds.push(a.cvFile.id);
      if (a.transkripFile?.id) blobIds.push(a.transkripFile.id);
    });

    db.users = db.users.filter((u) => u.id !== id);
    db.applications = db.applications.filter((a) => a.userId !== id);
    pushAudit(db, realActor, 'Tolak Pendaftar', `${target.nama} (${target.nimNip})`, 'Ditolak & dihapus');
    writeLocalDb(db);

    await Promise.all(blobIds.map((bid) => deletePdfBlob(bid)));
  },

  async deactivateUser(id) {
    if (IS_REMOTE_API) {
      const res = await http.post(`/users/${enc(id)}/deactivate`);
      return res?.data ?? res;
    }
    throw new Error('Fitur nonaktifkan akun memerlukan server backend aktif.');
  },

  async reactivateUser(id) {
    if (IS_REMOTE_API) {
      const res = await http.post(`/users/${enc(id)}/reactivate`);
      return res?.data ?? res;
    }
    throw new Error('Fitur aktifkan kembali akun memerlukan server backend aktif.');
  },

  /* ---------------- KOORDINATOR: PERIODS (FR-13) ---------------- */
  async savePeriod(data, actor) {
    const clean = {
      nama: sanitizeText(data?.nama, 60),
      label: sanitizeText(data?.label || `Rekrutmen Asisten ${data?.nama || ''}`, 90),
      tanggalMulai: data?.tanggalMulai,
      tanggalTutup: data?.tanggalTutup,
      status: data?.status,
    };
    if (!clean.nama) throw new Error('Nama periode wajib diisi.');
    if (!isValidIsoDate(clean.tanggalMulai) || !isValidIsoDate(clean.tanggalTutup)) {
      throw new Error('Format tanggal mulai/tutup tidak valid.');
    }
    if (clean.tanggalMulai > clean.tanggalTutup) {
      throw new Error('Tanggal tutup harus sama atau setelah tanggal mulai.');
    }
    if (!ALLOWED_PERIOD_STATUS.includes(clean.status)) {
      throw new Error('Status periode tidak valid.');
    }

    if (IS_REMOTE_API) {
      const res = data?.id
        ? await http.patch(`/periods/${enc(data.id)}`, clean)
        : await http.post('/periods', clean);
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'master:manage');

    const dup = db.periods.some(
      (p) => p.id !== data?.id && p.nama.toLowerCase() === clean.nama.toLowerCase()
    );
    if (dup) throw new Error('Nama periode sudah ada.');

    if (data?.id && isPeriodApproved(db, data.id)) {
      throw new Error('Periode yang sudah disahkan Kepala Lab tidak dapat diubah.');
    }

    // Only 1 active open period at a time
    if (clean.status === 'Dibuka') {
      db.periods = db.periods.map((p) => (p.id === data?.id ? p : { ...p, status: 'Ditutup' }));
    }

    if (data?.id) {
      const idx = db.periods.findIndex((p) => p.id === data.id);
      if (idx === -1) throw new Error('Periode tidak ditemukan.');
      const prev = db.periods[idx];
      const resetExt = prev.tanggalTutupAwal && clean.tanggalTutup <= prev.tanggalTutupAwal;
      db.periods[idx] = {
        ...prev,
        ...clean,
        ...(resetExt
          ? { tanggalTutupAwal: undefined, extendedCount: 0, catatanPerpanjangan: '' }
          : {}),
      };
      if (prev.nama !== clean.nama) {
        db.applications = db.applications.map((a) =>
          a.periodeId === data.id ? { ...a, periodeNama: clean.nama } : a
        );
        db.users = db.users.map((u) =>
          u.pendingPeriodId === data.id || u.pendingPeriodNama === prev.nama
            ? { ...u, pendingPeriodNama: clean.nama }
            : u
        );
      }
      pushAudit(db, realActor, 'Edit Periode', `${prev.nama} (${prev.status})`, `${clean.nama} (${clean.status})`);
      writeLocalDb(db);
      return db.periods[idx];
    }

    const created = { id: generateId('per'), ...clean };
    db.periods.unshift(created);
    db.pengesahanByPeriod[created.id] = { ...DEFAULT_APPROVAL };
    db.honorariumByPeriod[created.id] = { ...DEFAULT_HONOR };
    pushAudit(db, realActor, 'Tambah Periode', '—', `${clean.nama} (${clean.status})`);
    writeLocalDb(db);
    return created;
  },

  async deletePeriod(id, actor) {
    if (IS_REMOTE_API) {
      await http.delete(`/periods/${enc(id)}`);
      return;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'master:manage');
    const target = db.periods.find((p) => p.id === id);
    if (!target) throw new Error('Periode tidak ditemukan.');
    const periodApps = db.applications.filter((a) => a.periodeId === id);
    if (periodApps.length > 0) {
      const activeUserIds = new Set(
        db.users.filter((u) => u.status !== 'Pending').map((u) => u.id)
      );
      const hasActiveApp = periodApps.some((a) => activeUserIds.has(a.userId));
      if (!hasActiveApp) {
        throw new Error(
          'Periode ini masih memiliki pendaftar menunggu aktivasi di panel Admin. Selesaikan antrean terlebih dahulu.'
        );
      }
      throw new Error(
        'Periode yang sudah memiliki pendaftar tidak dapat dihapus (tutup saja statusnya).'
      );
    }
    const hasClasses = db.classes.some((c) => c.periodeId === id);
    if (hasClasses) {
      throw new Error('Hapus kelas praktikum di periode ini terlebih dahulu sebelum menghapus periode.');
    }
    db.periods = db.periods.filter((p) => p.id !== id);
    delete db.pengesahanByPeriod[id];
    delete db.honorariumByPeriod[id];
    pushAudit(db, realActor, 'Hapus Periode', target.nama, 'Dihapus');
    writeLocalDb(db);
  },

  async extendPeriod(id, { tanggalTutup, bukaKembali = true, alasan = '' }, actor) {
    if (!isValidIsoDate(tanggalTutup)) {
      throw new Error('Format tanggal tutup baru tidak valid.');
    }
    const cleanReason = sanitizeText(alasan, 160);

    if (IS_REMOTE_API) {
      const res = await http.patch(`/periods/${enc(id)}/extend`, {
        tanggalTutup,
        bukaKembali: Boolean(bukaKembali),
        alasan: cleanReason || undefined,
      });
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'master:manage');

    const idx = db.periods.findIndex((p) => p.id === id);
    if (idx === -1) throw new Error('Periode tidak ditemukan.');
    if (isPeriodApproved(db, id)) {
      throw new Error('Periode yang sudah disahkan Kepala Lab tidak dapat diperpanjang.');
    }
    const prev = db.periods[idx];

    if (prev.tanggalTutup && tanggalTutup <= prev.tanggalTutup) {
      throw new Error(`Tanggal baru harus setelah ${prev.tanggalTutup}.`);
    }

    const shouldOpen = prev.status === 'Dibuka' || Boolean(bukaKembali);
    if (shouldOpen) {
      db.periods = db.periods.map((p) => (p.id === id ? p : { ...p, status: 'Ditutup' }));
    }

    const updated = {
      ...prev,
      tanggalTutup,
      tanggalTutupAwal: prev.tanggalTutupAwal || prev.tanggalTutup,
      extendedCount: (Number(prev.extendedCount) || 0) + 1,
      catatanPerpanjangan: cleanReason,
      status: shouldOpen ? 'Dibuka' : prev.status,
    };
    db.periods[idx] = updated;
    pushAudit(
      db,
      realActor,
      'Perpanjang Periode',
      `${prev.nama}: ${prev.tanggalTutup}`,
      `${tanggalTutup}${cleanReason ? ` (${cleanReason})` : ''}`
    );
    writeLocalDb(db);
    return updated;
  },

  async finalizePeriod(id, actor) {
    if (IS_REMOTE_API) {
      const res = await http.post(`/periods/${enc(id)}/finalize`);
      return res?.data ?? res;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'master:manage');
    const idx = db.periods.findIndex((p) => p.id === id);
    if (idx === -1) throw new Error('Periode OR tidak ditemukan.');
    if (db.periods[idx].isFinalized) {
      throw new Error('Periode OR ini sudah ditandai selesai sebelumnya.');
    }
    const prev = db.periods[idx];
    db.periods[idx] = {
      ...prev,
      status: 'Ditutup',
      isFinalized: true,
      finalizedAt: new Date().toISOString(),
    };
    pushAudit(db, realActor, 'Selesaikan Periode OR', `${prev.nama} (${prev.status})`, 'Selesai (terkunci)');
    writeLocalDb(db);
    return { ...db.periods[idx], pendingCount: 0 };
  },

  /* ---------------- KOORDINATOR: SEMESTERS (PRAKTIKUM) ---------------- */
  async saveSemester(data, actor) {
    const clean = {
      nama: sanitizeText(data?.nama, 60),
      tanggalMulai: data?.tanggalMulai ? String(data.tanggalMulai).trim() : null,
      tanggalSelesai: data?.tanggalSelesai ? String(data.tanggalSelesai).trim() : null,
    };
    if (!clean.nama) throw new Error('Nama semester wajib diisi.');
    if (clean.tanggalMulai && !isValidIsoDate(clean.tanggalMulai)) {
      throw new Error('Format tanggal mulai tidak valid.');
    }
    if (clean.tanggalSelesai && !isValidIsoDate(clean.tanggalSelesai)) {
      throw new Error('Format tanggal selesai tidak valid.');
    }
    if (clean.tanggalMulai && clean.tanggalSelesai && clean.tanggalMulai > clean.tanggalSelesai) {
      throw new Error('Tanggal selesai harus sama atau setelah tanggal mulai.');
    }

    if (IS_REMOTE_API) {
      const res = data?.id
        ? await http.patch(`/semesters/${enc(data.id)}`, clean)
        : await http.post('/semesters', clean);
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'master:manage');
    if (!Array.isArray(db.semesters)) db.semesters = [];

    const dup = db.semesters.some(
      (s) => s.id !== data?.id && s.nama.toLowerCase() === clean.nama.toLowerCase()
    );
    if (dup) throw new Error('Nama semester sudah ada.');

    if (data?.id) {
      const idx = db.semesters.findIndex((s) => s.id === data.id);
      if (idx === -1) throw new Error('Semester tidak ditemukan.');
      if (isPeriodApproved(db, data.id)) {
        throw new Error('Semester yang sudah disahkan Kepala Lab terkunci dan tidak dapat diubah.');
      }
      const prev = db.semesters[idx];
      db.semesters[idx] = { ...prev, ...clean };
      pushAudit(db, realActor, 'Edit Semester', prev.nama, clean.nama);
      writeLocalDb(db);
      return { ...db.semesters[idx], approvalStatus: getPeriodApproval(db, data.id).status, isApproved: false };
    }

    const unfinished = db.semesters.find((s) => !isPeriodApproved(db, s.id));
    if (unfinished) {
      throw new Error(
        `Semester ${unfinished.nama} masih berjalan dan belum disahkan Kepala Lab. Sahkan atau hapus semester tersebut sebelum membuat semester baru.`
      );
    }
    const created = { id: generateId('sem'), ...clean };
    db.semesters.unshift(created);
    db.pengesahanByPeriod[created.id] = { ...DEFAULT_APPROVAL };
    db.honorariumByPeriod[created.id] = { ...DEFAULT_HONOR };
    pushAudit(db, realActor, 'Tambah Semester', '—', clean.nama);
    writeLocalDb(db);
    return { ...created, approvalStatus: 'Menunggu Pengesahan', isApproved: false };
  },

  async deleteSemester(id, actor) {
    if (IS_REMOTE_API) {
      await http.delete(`/semesters/${enc(id)}`);
      return;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'master:manage');
    const target = (db.semesters || []).find((s) => s.id === id);
    if (!target) throw new Error('Semester tidak ditemukan.');
    if (isPeriodApproved(db, id)) {
      throw new Error('Semester yang sudah disahkan Kepala Lab tidak dapat dihapus.');
    }
    if (db.classes.some((c) => (c.semesterId || c.periodeId) === id)) {
      throw new Error('Hapus kelas praktikum di semester ini terlebih dahulu sebelum menghapus semester.');
    }
    db.semesters = (db.semesters || []).filter((s) => s.id !== id);
    delete db.pengesahanByPeriod[id];
    delete db.honorariumByPeriod[id];
    pushAudit(db, realActor, 'Hapus Semester', target.nama, 'Dihapus');
    writeLocalDb(db);
  },

  /* ---------------- KOORDINATOR: CLASSES / ONE-OFF PRACTICUM SESSIONS (PER SEMESTER) ---------------- */
  async saveClass(data, actor, semesterId = '') {
    const hasMin =
      data?.minAsisten !== undefined &&
      data?.minAsisten !== null &&
      String(data.minAsisten).trim() !== '';
    const rawMin = hasMin ? Number(data.minAsisten) : 1;
    if (!Number.isFinite(rawMin) || !Number.isInteger(rawMin) || rawMin < 1 || rawMin > 50) {
      throw new Error('Minimal asisten harus bilangan bulat antara 1 hingga 50 orang.');
    }
    const minAsisten = rawMin;

    const hasMax =
      data?.maxAsisten !== undefined &&
      data?.maxAsisten !== null &&
      String(data.maxAsisten).trim() !== '';
    let maxAsisten = null;
    if (hasMax) {
      const rawMax = Number(data.maxAsisten);
      if (!Number.isFinite(rawMax) || !Number.isInteger(rawMax) || rawMax < minAsisten || rawMax > 50) {
        throw new Error(`Maksimal asisten harus bilangan bulat antara ${minAsisten} hingga 50 orang.`);
      }
      maxAsisten = rawMax;
    }

    const hasSks = data?.sks !== undefined && data?.sks !== null && String(data.sks).trim() !== '';
    const rawSks = hasSks ? Number(data.sks) : 2;
    if (!Number.isFinite(rawSks) || !Number.isInteger(rawSks) || rawSks < 1 || rawSks > 6) {
      throw new Error('Bobot SKS harus bilangan bulat antara 1 hingga 6.');
    }
    const sks = rawSks;

    const hasSmt =
      data?.semesterMatkul !== undefined &&
      data?.semesterMatkul !== null &&
      String(data.semesterMatkul).trim() !== '';
    let semesterMatkul = null;
    if (hasSmt) {
      const rawSmt = Number(data.semesterMatkul);
      if (!Number.isFinite(rawSmt) || !Number.isInteger(rawSmt) || rawSmt < 1 || rawSmt > 8) {
        throw new Error('Semester mata kuliah harus bilangan bulat antara 1 hingga 8.');
      }
      semesterMatkul = rawSmt;
    }

    const rawTanggal =
      data?.tanggal === undefined || data?.tanggal === null || String(data.tanggal).trim() === ''
        ? null
        : String(data.tanggal).trim();
    let tanggal = null;
    let hari = '';
    if (rawTanggal !== null) {
      if (!isValidIsoDate(rawTanggal)) {
        throw new Error('Format tanggal praktikum tidak valid (YYYY-MM-DD).');
      }
      tanggal = rawTanggal;
      hari = getIndonesianDayFromIso(rawTanggal);
    } else if (!data?.id) {
      throw new Error('Tanggal pelaksanaan praktikum wajib diisi.');
    } else {
      if (!ID_WEEKDAYS.includes(data?.hari)) {
        throw new Error('Hari atau tanggal praktikum tidak valid.');
      }
      hari = data.hari;
    }

    const clean = {
      kodeMk: sanitizeText(data?.kodeMk || '', 16).toUpperCase(),
      mataKuliah: sanitizeText(data?.mataKuliah, 80),
      kelas: sanitizeText(data?.kelas, 10).toUpperCase(),
      tanggal,
      hari,
      jamMulai: data?.jamMulai,
      jamSelesai: data?.jamSelesai,
      lokasi: sanitizeText(data?.lokasi || 'Lab System Development', 50) || 'Lab System Development',
      minAsisten,
      maxAsisten,
      sks,
      semesterMatkul,
    };
    if (!clean.mataKuliah || !clean.kelas) {
      throw new Error('Mata kuliah dan kelas wajib diisi.');
    }
    if (!isValidTime24(clean.jamMulai) || !isValidTime24(clean.jamSelesai)) {
      throw new Error('Format jam tidak valid (HH:MM).');
    }
    if (timeToMinutes(clean.jamMulai) >= timeToMinutes(clean.jamSelesai)) {
      throw new Error('Jam selesai harus lebih besar dari jam mulai.');
    }

    if (IS_REMOTE_API) {
      const payload = { ...clean, semesterId: data?.semesterId || semesterId || undefined };
      const res = data?.id
        ? await http.patch(`/classes/${enc(data.id)}`, payload)
        : await http.post('/classes', payload);
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'master:manage');

    const isDupSession = (c, targetSid, excludeId = null) => {
      if (excludeId && c.id === excludeId) return false;
      if ((c.semesterId || c.periodeId) !== targetSid) return false;
      if (
        c.mataKuliah.toLowerCase() !== clean.mataKuliah.toLowerCase() ||
        c.kelas.toLowerCase() !== clean.kelas.toLowerCase()
      ) {
        return false;
      }
      if (clean.tanggal && c.tanggal) {
        return (
          c.tanggal === clean.tanggal &&
          c.jamMulai === clean.jamMulai &&
          c.jamSelesai === clean.jamSelesai
        );
      }
      return false;
    };

    if (data?.id) {
      const idx = db.classes.findIndex((c) => c.id === data.id);
      if (idx === -1) throw new Error('Jadwal praktikum tidak ditemukan.');
      const existing = db.classes[idx];
      const targetPeriodId = existing.semesterId || existing.periodeId || resolveSemesterId(db, semesterId);

      if (isPeriodApproved(db, targetPeriodId)) {
        throw new Error('Jadwal semester ini sudah disahkan Kepala Lab dan terkunci.');
      }
      if (existing.isCompleted) {
        throw new Error('Pertemuan sudah dikonfirmasi selesai. Buka kembali status selesai sebelum mengubah jadwal.');
      }
      if (clean.maxAsisten !== null && (existing.asisten || []).length > clean.maxAsisten) {
        throw new Error(
          `Maksimal asisten (${clean.maxAsisten}) lebih kecil dari jumlah asisten saat ini (${existing.asisten.length}).`
        );
      }

      const semNama = (db.semesters || []).find((s) => s.id === targetPeriodId)?.nama || '';
      if (clean.semesterMatkul !== null && semNama) {
        for (const as of existing.asisten || []) {
          const u = db.users.find((x) => x.id === as.id);
          const stuSmt = computeStudentSemester(u?.nimNip || as.nim, semNama);
          if (stuSmt !== null && stuSmt <= clean.semesterMatkul) {
            throw new Error(
              `${as.nama} berada di semester ${stuSmt} sehingga tidak memenuhi syarat mengajar matkul semester ${clean.semesterMatkul}.`
            );
          }
        }
      }

      if (db.classes.some((c) => isDupSession(c, targetPeriodId, data.id))) {
        throw new Error('Jadwal praktikum pada tanggal dan jam tersebut sudah terdaftar.');
      }

      // Prevent introducing hidden schedule conflicts for already-assigned assistants in this semester
      const timeChanged =
        (existing.tanggal || null) !== (clean.tanggal || null) ||
        existing.hari !== clean.hari ||
        existing.jamMulai !== clean.jamMulai ||
        existing.jamSelesai !== clean.jamSelesai;
      if (timeChanged && existing.asisten.length > 0) {
        for (const as of existing.asisten) {
          const asApp = db.applications.find((a) => a.userId === as.id);
          const conflictKuliah = (asApp?.jadwalKuliah || []).find(
            (jk) =>
              jk.hari === clean.hari &&
              isTimeOverlap(jk.jamMulai, jk.jamSelesai, clean.jamMulai, clean.jamSelesai)
          );
          if (conflictKuliah) {
            throw new Error(
              `Perubahan jam bentrok dengan jadwal kuliah ${as.nama} (${conflictKuliah.mataKuliah}).`
            );
          }
          const conflictTeach = db.classes.find(
            (other) =>
              other.id !== existing.id &&
              (other.semesterId || other.periodeId) === targetPeriodId &&
              other.asisten.some((x) => x.id === as.id) &&
              sameSessionDay(other, clean) &&
              isTimeOverlap(other.jamMulai, other.jamSelesai, clean.jamMulai, clean.jamSelesai)
          );
          if (conflictTeach) {
            throw new Error(
              `Perubahan jam bentrok dengan jadwal mengajar ${as.nama} (${conflictTeach.mataKuliah} ${conflictTeach.kelas}).`
            );
          }
        }
      }

      const nextAsisten = (existing.asisten || []).map((a) => {
        if (a.sksAktual != null && a.sksAktual >= clean.sks) {
          return { ...a, sksAktual: null, isCustomSks: false };
        }
        return a;
      });
      db.classes[idx] = {
        ...existing,
        ...clean,
        asisten: nextAsisten,
        semesterId: targetPeriodId,
        periodeId: targetPeriodId,
      };
      pushAudit(
        db,
        realActor,
        'Edit Jadwal Praktikum',
        `${existing.mataKuliah} ${existing.kelas}`,
        `${clean.mataKuliah} ${clean.kelas}${clean.tanggal ? ` (${clean.tanggal})` : ''}`
      );
      writeLocalDb(db);
      return db.classes[idx];
    }

    const targetPeriodId = resolveSemesterId(db, data?.semesterId || data?.periodeId || semesterId);
    if (!targetPeriodId) {
      throw new Error('Buat semester praktikum terlebih dahulu sebelum menambah jadwal.');
    }
    if (isPeriodApproved(db, targetPeriodId)) {
      throw new Error('Jadwal semester ini sudah disahkan Kepala Lab dan terkunci.');
    }
    if (db.classes.some((c) => isDupSession(c, targetPeriodId))) {
      throw new Error('Jadwal praktikum pada tanggal dan jam tersebut sudah terdaftar.');
    }

    const created = {
      id: generateId('cls'),
      semesterId: targetPeriodId,
      periodeId: targetPeriodId,
      ...clean,
      isCompleted: false,
      completedAt: null,
      asisten: [],
    };
    db.classes.push(created);
    pushAudit(
      db,
      realActor,
      'Tambah Jadwal Praktikum',
      '—',
      `${clean.mataKuliah} ${clean.kelas} (${clean.tanggal})`
    );
    writeLocalDb(db);
    return created;
  },

  async deleteClass(id, actor) {
    if (IS_REMOTE_API) {
      await http.delete(`/classes/${enc(id)}`);
      return;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'master:manage');
    const target = db.classes.find((c) => c.id === id);
    if (!target) throw new Error('Kelas tidak ditemukan.');
    if (isPeriodApproved(db, target.semesterId || target.periodeId)) {
      throw new Error('Kelas tidak dapat dihapus setelah jadwal periode ini disahkan.');
    }
    if (target.isCompleted) {
      throw new Error('Pertemuan sudah dikonfirmasi selesai. Buka kembali status selesai sebelum menghapus.');
    }
    db.classes = db.classes.filter((c) => c.id !== id);
    pushAudit(db, realActor, 'Hapus Kelas', `${target.mataKuliah} ${target.kelas}`, 'Dihapus');
    writeLocalDb(db);
  },

  async setClassCompleted(classId, completed, actor) {
    const flag = Boolean(completed);
    if (IS_REMOTE_API) {
      const res = await http.patch(`/classes/${enc(classId)}/complete`, { completed: flag });
      return res?.data ?? res;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'master:manage');
    const target = db.classes.find((c) => c.id === classId);
    if (!target) throw new Error('Jadwal praktikum tidak ditemukan.');
    if (isPeriodApproved(db, target.semesterId || target.periodeId)) {
      throw new Error('Jadwal semester ini sudah disahkan Kepala Lab dan terkunci.');
    }
    const assignedCount = (target.asisten || []).length;
    if (flag) {
      if (assignedCount < (target.minAsisten || 1)) {
        throw new Error(
          `Minimal ${target.minAsisten || 1} asisten harus tercatat sebelum menandai selesai (saat ini ${assignedCount}).`
        );
      }
      if (target.maxAsisten != null && assignedCount > target.maxAsisten) {
        throw new Error(
          `Jumlah asisten (${assignedCount}) melebihi batas maksimal (${target.maxAsisten}).`
        );
      }
    }
    target.isCompleted = flag;
    target.completedAt = flag ? new Date().toISOString() : null;
    pushAudit(
      db,
      realActor,
      flag ? 'Konfirmasi Selesai' : 'Buka Status Selesai',
      `${target.mataKuliah} ${target.kelas}`,
      flag ? 'Selesai' : 'Dibuka kembali'
    );
    writeLocalDb(db);
    return target;
  },

  async updateClassAssistantSks(classId, userId, sksAktual, actor) {
    const isClear = sksAktual === null || sksAktual === undefined || String(sksAktual).trim() === '';
    let cleanSks = null;
    if (!isClear) {
      const num = Number(sksAktual);
      if (!Number.isFinite(num) || !Number.isInteger(num) || num < 1 || num > 6) {
        throw new Error('SKS aktual harus bilangan bulat antara 1 hingga 6.');
      }
      cleanSks = num;
    }
    if (IS_REMOTE_API) {
      const res = await http.patch(
        `/classes/${enc(classId)}/assistants/${enc(userId)}/sks`,
        { sksAktual: cleanSks }
      );
      return res?.data ?? res;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'master:manage');
    const target = db.classes.find((c) => c.id === classId);
    if (!target) throw new Error('Jadwal praktikum tidak ditemukan.');
    if (isPeriodApproved(db, target.semesterId || target.periodeId)) {
      throw new Error('Jadwal semester ini sudah disahkan Kepala Lab dan terkunci.');
    }
    if (target.isCompleted) {
      throw new Error('Pertemuan sudah dikonfirmasi selesai. Buka kembali status selesai sebelum mengubah SKS.');
    }
    const clsSks = target.sks || 2;
    if (cleanSks !== null && cleanSks > clsSks) {
      throw new Error(`SKS aktual tidak boleh melebihi bobot pertemuan (${clsSks} SKS).`);
    }
    const existing = (target.asisten || []).find((a) => a.id === userId);
    if (!existing) throw new Error('Asisten tidak terdaftar di pertemuan tersebut.');
    const stored = cleanSks === null || cleanSks === clsSks ? null : cleanSks;
    const prevEff = existing.sksAktual ?? clsSks;
    const nextEff = stored ?? clsSks;
    existing.sksAktual = nextEff;
    existing.isCustomSks = stored !== null;
    pushAudit(
      db,
      realActor,
      'Ubah SKS Asisten',
      `${existing.nama} · ${prevEff} SKS`,
      `${target.mataKuliah} ${target.kelas} · ${nextEff} SKS`
    );
    writeLocalDb(db);
    return target;
  },

  /* ---------------- MAHASISWA: APPLICATION + REAL PDF UPLOAD (FR-02,03,04,12) ---------------- */
  async submitApplication({ periodeId, jadwalKuliah, cvFileObj, transkripFileObj }, actor) {
    if (!Array.isArray(jadwalKuliah) || jadwalKuliah.length === 0) {
      throw new Error('Minimal 1 jadwal kuliah wajib diisi.');
    }
    if (jadwalKuliah.length > 30) {
      throw new Error('Maksimal 30 baris jadwal kuliah.');
    }

    const cleanSchedules = jadwalKuliah.map((j, idx) => {
      const mk = sanitizeText(j?.mataKuliah, 80);
      if (!mk) throw new Error(`Mata kuliah baris ${idx + 1} belum diisi.`);
      if (!VALID_DAYS.includes(j?.hari)) throw new Error(`Hari baris ${idx + 1} tidak valid.`);
      if (!isValidTime24(j?.jamMulai) || !isValidTime24(j?.jamSelesai)) {
        throw new Error(`Format jam baris ${idx + 1} tidak valid.`);
      }
      if (timeToMinutes(j.jamMulai) >= timeToMinutes(j.jamSelesai)) {
        throw new Error(`Jam selesai baris ${idx + 1} harus setelah jam mulai.`);
      }
      return {
        id: j?.id ? sanitizeText(String(j.id), 48) : generateId('jk'),
        mataKuliah: mk,
        hari: j.hari,
        jamMulai: j.jamMulai,
        jamSelesai: j.jamSelesai,
      };
    });

    for (let i = 0; i < cleanSchedules.length; i += 1) {
      for (let j = i + 1; j < cleanSchedules.length; j += 1) {
        const a = cleanSchedules[i];
        const b = cleanSchedules[j];
        if (a.hari === b.hari && isTimeOverlap(a.jamMulai, a.jamSelesai, b.jamMulai, b.jamSelesai)) {
          throw new Error(`"${a.mataKuliah}" bentrok dengan "${b.mataKuliah}" (${a.hari}).`);
        }
      }
    }

    const verifiedCv = await validatePdfFile(cvFileObj);
    if (!verifiedCv.valid) throw new Error(`CV: ${verifiedCv.error}`);
    const verifiedTr = await validatePdfFile(transkripFileObj);
    if (!verifiedTr.valid) throw new Error(`Transkrip: ${verifiedTr.error}`);

    if (IS_REMOTE_API) {
      const fd = new FormData();
      fd.append('periode_id', String(periodeId));
      fd.append('jadwal_kuliah', JSON.stringify(cleanSchedules));
      fd.append('cv', cvFileObj, verifiedCv.name);
      fd.append('transkrip', transkripFileObj, verifiedTr.name);
      const res = await http.post('/applications', fd, { timeout: 60000 });
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'pendaftaran:submit');

    const period = db.periods.find((p) => p.id === periodeId);
    if (!period || period.status !== 'Dibuka') {
      throw new Error('Periode pendaftaran sedang ditutup.');
    }
    const duplicate = db.applications.some(
      (a) => a.userId === realActor.id && a.periodeId === periodeId
    );
    if (duplicate) {
      throw new Error('Anda sudah mendaftar pada periode ini.');
    }

    const appId = generateId('app');
    const cvBlobId = `${appId}-cv`;
    const trBlobId = `${appId}-transkrip`;
    let savedCv = false;
    let savedTr = false;

    try {
      await savePdfBlob(cvBlobId, cvFileObj, { name: verifiedCv.name, sizeLabel: verifiedCv.size });
      savedCv = true;
      await savePdfBlob(trBlobId, transkripFileObj, {
        name: verifiedTr.name,
        sizeLabel: verifiedTr.size,
      });
      savedTr = true;

      const created = {
        id: appId,
        userId: realActor.id,
        nim: realActor.nimNip,
        nama: realActor.nama,
        email: realActor.email,
        periodeId,
        periodeNama: period.nama,
        statusBerkas: 'Menunggu Verifikasi',
        catatanBerkas: '',
        cvFile: {
          id: cvBlobId,
          name: verifiedCv.name,
          size: verifiedCv.size,
          mime: 'application/pdf',
          uploadedAt: new Date().toISOString(),
        },
        transkripFile: {
          id: trBlobId,
          name: verifiedTr.name,
          size: verifiedTr.size,
          mime: 'application/pdf',
          uploadedAt: new Date().toISOString(),
        },
        jadwalKuliah: cleanSchedules,
        wawancara: null,
        upgrading: null,
        nilaiWawancara: '',
        nilaiLatihan: '',
        nilaiTB: '',
        statusKelulusan: '',
        lastAnnouncedStatus: '',
        diumumkan: false,
        tanggalDaftar: new Date().toLocaleDateString('id-ID', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        }),
      };

      db.applications.unshift(created);
      pushAudit(db, realActor, 'Kirim Pendaftaran', '—', `${realActor.nama} (${period.nama})`);
      pushNotification(
        db,
        null,
        'koordinator',
        'Pendaftar Baru',
        `${realActor.nama} mengirim berkas pendaftaran (${period.nama}).`
      );
      writeLocalDb(db);
      return created;
    } catch (err) {
      if (savedCv) await deletePdfBlob(cvBlobId);
      if (savedTr) await deletePdfBlob(trBlobId);
      throw err;
    }
  },

  async fetchApplicationPdfBlob(applicationId, docType, fileMeta, actor) {
    if (!VALID_DOC_TYPES.includes(docType)) {
      throw new Error('Jenis dokumen tidak valid.');
    }

    if (IS_REMOTE_API) {
      const candidatePath =
        fileMeta?.url && isSafeApiPath(fileMeta.url) && REMOTE_PDF_PATH_RE.test(fileMeta.url)
          ? fileMeta.url
          : `/applications/${enc(applicationId)}/files/${enc(docType)}`;
      const blob = await http.blob(candidatePath, { timeout: 60000 });
      const validSig = await hasValidPdfSignature(blob);
      if (!validSig) {
        throw new Error('Respons server bukan file PDF yang valid.');
      }
      return blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' });
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    const app = db.applications.find((a) => a.id === applicationId);
    if (!app) throw new Error('Data pendaftaran tidak ditemukan.');
    assertActiveOwner(db, app.userId);

    // Strict IDOR / RBAC guard (matches API_CONTRACT.md: mahasiswa owner, koordinator, kepala)
    const canReadAll = realActor.role === 'koordinator' || realActor.role === 'kepala';
    const isOwner = realActor.role === 'mahasiswa' && app.userId === realActor.id;
    if (!canReadAll && !isOwner) {
      throw new Error('Anda tidak memiliki izin mengakses dokumen ini.');
    }

    const blobId = docType === 'cv' ? app.cvFile?.id : app.transkripFile?.id;
    const rec = await getPdfRecord(blobId);
    if (!rec) throw new Error('File PDF tidak ditemukan di penyimpanan.');
    return rec.blob;
  },

  /* ---------------- KOORDINATOR: VERIFY & SCHEDULE (FR-06, P2) ---------------- */
  async verifyApplication(appId, statusBerkas, catatanBerkas = '', actor, feedbackBerkas = undefined) {
    if (!ALLOWED_BERKAS_STATUS_INPUT.includes(statusBerkas)) {
      throw new Error('Status verifikasi harus Terverifikasi atau Tidak Lolos.');
    }
    const cleanNote = statusBerkas === 'Terverifikasi' ? '' : sanitizeText(catatanBerkas, 200);
    const cleanFeedback = feedbackBerkas !== undefined ? sanitizeText(feedbackBerkas, 500) : undefined;

    if (IS_REMOTE_API) {
      const res = await http.patch(`/applications/${enc(appId)}/verify`, {
        statusBerkas,
        catatanBerkas: cleanNote,
        ...(cleanFeedback !== undefined ? { feedbackBerkas: cleanFeedback } : {}),
      });
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'berkas:verify');

    const idx = db.applications.findIndex((a) => a.id === appId);
    if (idx === -1) throw new Error('Data pendaftar tidak ditemukan.');
    const prev = db.applications[idx];
    assertActiveOwner(db, prev.userId);
    if (isPeriodApproved(db, prev.periodeId)) {
      throw new Error('Verifikasi berkas terkunci setelah jadwal periode ini disahkan.');
    }
    if (prev.statusBerkas === statusBerkas && (prev.catatanBerkas || '') === cleanNote) {
      return prev;
    }

    let nextKelulusan = prev.statusKelulusan;
    let nextLastAnnounced = prev.lastAnnouncedStatus || '';
    let nextDiumumkan = prev.diumumkan;
    let nextUpgrading = prev.upgrading;
    if (statusBerkas === 'Tidak Lolos') {
      nextKelulusan = 'Tidak Lulus';
      nextDiumumkan = false;
      nextLastAnnounced = '';
      if (nextUpgrading && typeof nextUpgrading === 'object') {
        nextUpgrading = { ...nextUpgrading, status: 'Tidak Lolos' };
      }
      db.classes = db.classes.map((c) =>
        c.periodeId === prev.periodeId
          ? { ...c, asisten: c.asisten.filter((as) => as.id !== prev.userId) }
          : c
      );
    } else if (statusBerkas === 'Terverifikasi' && prev.statusBerkas === 'Tidak Lolos') {
      nextKelulusan = '';
      nextDiumumkan = false;
      nextLastAnnounced = '';
      if (nextUpgrading && typeof nextUpgrading === 'object') {
        nextUpgrading = { ...nextUpgrading, status: 'Dijadwalkan' };
      }
    }

    db.applications[idx] = {
      ...prev,
      statusBerkas,
      catatanBerkas: cleanNote,
      statusKelulusan: nextKelulusan,
      lastAnnouncedStatus: nextLastAnnounced,
      diumumkan: nextDiumumkan,
      upgrading: nextUpgrading,
    };
    pushAudit(db, realActor, 'Verifikasi Berkas', `${prev.nama}: ${prev.statusBerkas}`, statusBerkas);
    pushNotification(
      db,
      prev.userId,
      null,
      'Status Berkas Diperbarui',
      `Berkas Anda berstatus: ${statusBerkas}.`
    );
    writeLocalDb(db);
    return db.applications[idx];
  },

  async setInterviewSchedule(appId, schedule, actor) {
    const clean = {
      tanggal: String(schedule?.tanggal || '').trim(),
      jamMulai: String(schedule?.jamMulai || '').trim(),
      jamSelesai: String(schedule?.jamSelesai || '').trim(),
      ruang: sanitizeText(schedule?.ruang, 50),
      pewawancaraIds: Array.isArray(schedule?.pewawancaraIds)
        ? schedule.pewawancaraIds.filter(Boolean)
        : [],
      confirmConflict: schedule?.confirmConflict === true ? true : undefined,
      ...(schedule?.feedbackWawancara !== undefined
        ? { feedbackWawancara: sanitizeText(schedule.feedbackWawancara, 500) }
        : {}),
      status:
        schedule?.status === 'Lolos'
          ? 'Lolos'
          : schedule?.status === 'Dijadwalkan'
          ? 'Dijadwalkan'
          : undefined,
    };
    if (!isValidIsoDate(clean.tanggal)) throw new Error('Tanggal wawancara tidak valid.');
    if (!isValidTime24(clean.jamMulai) || !isValidTime24(clean.jamSelesai)) {
      throw new Error('Jam mulai dan selesai wawancara wajib diisi (HH:MM).');
    }
    if (timeToMinutes(clean.jamMulai) >= timeToMinutes(clean.jamSelesai)) {
      throw new Error('Jam selesai wawancara harus setelah jam mulai.');
    }
    if (!clean.ruang) throw new Error('Ruangan wawancara wajib diisi.');
    if (clean.pewawancaraIds.length === 0) {
      throw new Error('Pilih minimal 1 pewawancara.');
    }

    if (IS_REMOTE_API) {
      const res = await http.patch(`/applications/${enc(appId)}/interview-schedule`, clean);
      return res?.data ?? res;
    }

    const db = await getDb();
    resolveActor(db, actor);
    throw new Error('Mode lokal tidak mendukung penjadwalan wawancara terstruktur.');
  },

  async setInterviewStatus(appId, status) {
    if (status !== 'Lolos' && status !== 'Dijadwalkan') {
      throw new Error('Status wawancara tidak valid.');
    }
    if (IS_REMOTE_API) {
      const res = await http.patch(`/applications/${enc(appId)}/interview-status`, { status });
      return res?.data ?? res;
    }
    throw new Error('Fitur ini memerlukan server backend aktif.');
  },

  async previewUpgradingConflicts({ periodeId, tanggal, jamMulai, jamSelesai, ruang, excludeId }) {
    if (!IS_REMOTE_API) {
      return { hari: '', conflicts: [], totalVerifiedApplicants: 0, modifiedAfterPublishedCount: 0 };
    }
    const res = await http.post('/upgrading-schedules/preview-conflicts', {
      periodeId: periodeId || undefined,
      tanggal: String(tanggal || '').trim(),
      jamMulai: String(jamMulai || '').trim(),
      jamSelesai: String(jamSelesai || '').trim(),
      ruang: sanitizeText(ruang || 'Lab System Development', 50) || 'Lab System Development',
      excludeId: excludeId || undefined,
    });
    return res?.data ?? res;
  },

  async saveUpgradingSchedule(data, _actor, periodeId = '') {
    const clean = {
      periodeId: data?.periodeId || periodeId || undefined,
      judul: sanitizeText(data?.judul || 'Upgrading & Magang', 80) || 'Upgrading & Magang',
      tanggal: String(data?.tanggal || '').trim(),
      jamMulai: String(data?.jamMulai || '').trim(),
      jamSelesai: String(data?.jamSelesai || '').trim(),
      ruang: sanitizeText(data?.ruang || 'Lab System Development', 50) || 'Lab System Development',
      catatan: sanitizeText(data?.catatan || '', 200),
      confirmConflict: data?.confirmConflict === true ? true : undefined,
    };
    if (!isValidIsoDate(clean.tanggal)) throw new Error('Tanggal upgrading tidak valid.');
    if (!isValidTime24(clean.jamMulai) || !isValidTime24(clean.jamSelesai)) {
      throw new Error('Jam mulai dan selesai wajib diisi (HH:MM).');
    }
    if (timeToMinutes(clean.jamMulai) >= timeToMinutes(clean.jamSelesai)) {
      throw new Error('Jam selesai harus setelah jam mulai.');
    }
    if (!IS_REMOTE_API) throw new Error('Fitur jadwal upgrading memerlukan server backend aktif.');
    if (data?.id) {
      const res = await http.patch(`/upgrading-schedules/${enc(data.id)}`, clean);
      return res?.data ?? res;
    }
    const res = await http.post('/upgrading-schedules', clean);
    return res?.data ?? res;
  },

  async deleteUpgradingSchedule(id) {
    if (!IS_REMOTE_API) throw new Error('Fitur jadwal upgrading memerlukan server backend aktif.');
    await http.delete(`/upgrading-schedules/${enc(id)}`);
  },

  async setUpgradingSchedule(appId, schedule, actor) {
    const clean = {
      tanggal: sanitizeText(schedule?.tanggal, 40),
      jam: sanitizeText(schedule?.jam, 30),
      ruang: sanitizeText(schedule?.ruang, 50),
      status: schedule?.status === 'Lolos' ? 'Lolos' : 'Dijadwalkan',
    };
    if (!clean.tanggal || !clean.jam || !clean.ruang) {
      throw new Error('Tanggal, waktu, dan ruangan upgrading wajib diisi.');
    }

    if (IS_REMOTE_API) {
      const res = await http.patch(`/applications/${enc(appId)}/upgrading-schedule`, clean);
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'berkas:verify');

    const idx = db.applications.findIndex((a) => a.id === appId);
    if (idx === -1) throw new Error('Data pendaftar tidak ditemukan.');
    const app = db.applications[idx];
    assertActiveOwner(db, app.userId);
    if (isPeriodApproved(db, app.periodeId)) {
      throw new Error('Jadwal upgrading terkunci setelah jadwal periode ini disahkan.');
    }
    if (app.statusBerkas !== 'Terverifikasi') {
      throw new Error('Verifikasi berkas terlebih dahulu sebelum menjadwalkan upgrading.');
    }
    if (app.diumumkan) {
      throw new Error('Jadwal upgrading tidak dapat diubah setelah hasil diumumkan.');
    }

    const nextStatus =
      schedule?.status === 'Lolos'
        ? 'Lolos'
        : schedule?.status === 'Dijadwalkan'
        ? 'Dijadwalkan'
        : app.upgrading?.status === 'Lolos'
        ? 'Lolos'
        : 'Dijadwalkan';
    app.upgrading = { ...clean, status: nextStatus };
    if (app.wawancara && app.wawancara.status === 'Dijadwalkan') {
      app.wawancara.status = 'Lolos';
    }
    pushAudit(db, realActor, 'Atur Jadwal Upgrading', app.nama, `${clean.tanggal} ${clean.jam}`);
    pushNotification(
      db,
      app.userId,
      null,
      'Jadwal Upgrading',
      `${clean.tanggal} · ${clean.jam} (${clean.ruang})`
    );
    writeLocalDb(db);
    return app;
  },

  async confirmInterview(appId, konfirmasi, actor) {
    if (!ALLOWED_KONFIRMASI.includes(konfirmasi)) {
      throw new Error('Pilihan konfirmasi tidak valid.');
    }

    if (IS_REMOTE_API) {
      const res = await http.patch(`/applications/${enc(appId)}/interview-confirm`, { konfirmasi });
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'wawancara:confirm');

    const idx = db.applications.findIndex((a) => a.id === appId && a.userId === realActor.id);
    if (idx === -1 || !db.applications[idx].wawancara) {
      throw new Error('Jadwal wawancara tidak ditemukan.');
    }
    const app = db.applications[idx];
    if (app.statusBerkas !== 'Terverifikasi') {
      throw new Error('Konfirmasi hanya berlaku untuk berkas yang terverifikasi.');
    }
    const w = app.wawancara;
    if (w.status !== 'Dijadwalkan' || app.diumumkan || isPeriodApproved(db, app.periodeId)) {
      throw new Error('Tahap wawancara sudah selesai.');
    }
    if (w.konfirmasi === konfirmasi) {
      return db.applications[idx];
    }

    const prevKonf = w.konfirmasi || 'Menunggu';
    w.konfirmasi = konfirmasi;
    pushAudit(db, realActor, 'Konfirmasi Wawancara', prevKonf, konfirmasi);
    pushNotification(
      db,
      null,
      'koordinator',
      konfirmasi === 'Hadir' ? 'Konfirmasi Wawancara' : 'Permintaan Reschedule',
      `${realActor.nama}: ${konfirmasi}.`
    );
    writeLocalDb(db);
    return db.applications[idx];
  },

  /* ---------------- KOORDINATOR: SPK SAW CRITERIA ---------------- */
  async saveCriteria(items, actor, periodeId = '') {
    if (!Array.isArray(items) || items.length < 1 || items.length > 10) {
      throw new Error('Jumlah kriteria harus antara 1 hingga 10.');
    }
    let totalBobot = 0;
    const seen = new Set();
    const cleanItems = items.map((raw, idx) => {
      const nama = sanitizeText(raw?.nama, 50);
      if (!nama) throw new Error(`Nama kriteria baris ${idx + 1} wajib diisi.`);
      const lower = nama.toLowerCase();
      if (seen.has(lower)) throw new Error(`Nama kriteria "${nama}" tidak boleh duplikat.`);
      seen.add(lower);
      const tipe = raw?.tipe === 'cost' ? 'cost' : 'benefit';
      const bobot = Number(raw?.bobot);
      if (!Number.isInteger(bobot) || bobot < 1 || bobot > 100) {
        throw new Error(`Bobot kriteria "${nama}" harus bilangan bulat 1–100.`);
      }
      totalBobot += bobot;
      const rawMax = raw?.nilaiMaks === '' || raw?.nilaiMaks === undefined || raw?.nilaiMaks === null ? 100 : raw.nilaiMaks;
      const maxNum = Number(String(rawMax).trim().replace(',', '.'));
      if (!Number.isFinite(maxNum) || maxNum <= 0 || maxNum > 100000) {
        throw new Error(`Nilai maks. kriteria "${nama}" harus lebih dari 0 (maks. 100000).`);
      }
      return {
        ...(raw?.id ? { id: String(raw.id) } : {}),
        nama,
        tipe,
        bobot,
        nilaiMaks: Math.round(maxNum * 100) / 100,
      };
    });
    if (totalBobot !== 100) {
      throw new Error(`Total bobot seluruh kriteria harus tepat 100% (saat ini ${totalBobot}%).`);
    }

    if (IS_REMOTE_API) {
      const res = await http.put('/criteria', {
        periodeId: periodeId || undefined,
        items: cleanItems,
      });
      const out = res?.data ?? res;
      return Array.isArray(out) ? out : [];
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'nilai:manage');
    const targetPeriodId = resolvePeriodId(db, periodeId);
    if (!targetPeriodId) throw new Error('Buat periode rekrutmen terlebih dahulu.');
    if (isPeriodApproved(db, targetPeriodId)) {
      throw new Error('Kriteria penilaian terkunci setelah jadwal periode ini disahkan.');
    }
    if (!db.criteriaByPeriod || typeof db.criteriaByPeriod !== 'object') db.criteriaByPeriod = {};
    const prevList = Array.isArray(db.criteriaByPeriod[targetPeriodId]) ? db.criteriaByPeriod[targetPeriodId] : [];
    const prevById = new Map(prevList.map((c) => [c.id, c]));

    for (const item of cleanItems) {
      if (item.id) {
        let highest = -1;
        db.applications
          .filter((a) => a.periodeId === targetPeriodId)
          .forEach((a) => {
            const v = a.scores?.[item.id];
            if (v !== undefined && v !== null && v !== '' && Number(v) > highest) highest = Number(v);
          });
        if (highest > item.nilaiMaks) {
          throw new Error(
            `Nilai maks. "${item.nama}" (${item.nilaiMaks}) lebih kecil dari nilai tertinggi yang sudah diinput (${highest}).`
          );
        }
      }
    }

    const nextList = cleanItems.map((item, idx) => ({
      id: item.id && prevById.has(item.id) ? item.id : generateId('crit'),
      periodeId: targetPeriodId,
      kode: `C${idx + 1}`,
      nama: item.nama,
      tipe: item.tipe,
      bobot: item.bobot,
      nilaiMaks: item.nilaiMaks,
      urutan: idx + 1,
      legacyField: item.id ? prevById.get(item.id)?.legacyField : undefined,
    }));
    const keptIds = new Set(nextList.map((c) => c.id));
    db.criteriaByPeriod[targetPeriodId] = nextList;
    db.applications.forEach((a) => {
      if (a.periodeId === targetPeriodId && a.scores && typeof a.scores === 'object') {
        Object.keys(a.scores).forEach((cid) => {
          if (!keptIds.has(cid)) delete a.scores[cid];
        });
      }
    });
    const periodName = db.periods.find((p) => p.id === targetPeriodId)?.nama || targetPeriodId;
    pushAudit(
      db,
      realActor,
      'Atur Kriteria SPK',
      `${periodName} (${prevList.length} kriteria)`,
      `${nextList.length} kriteria: ${nextList.map((c) => `${c.kode} ${c.nama} ${c.bobot}%`).join(', ')}`
    );
    writeLocalDb(db);
    return nextList;
  },

  /* ---------------- KOORDINATOR: GRADES (FR-07, FR-14, PER PERIOD) ---------------- */
  async updateGrade(appId, updates, actor) {
    if (!updates || typeof updates !== 'object') {
      throw new Error('Data nilai tidak valid.');
    }
    const cleanUpdates = {};
    for (const key of Object.keys(updates)) {
      if (key === 'scores') {
        const val = updates.scores;
        if (!val || typeof val !== 'object' || Array.isArray(val)) {
          throw new Error('Format skor kriteria tidak valid.');
        }
        const cleanScores = {};
        for (const [cid, rawScore] of Object.entries(val)) {
          if (rawScore === '' || rawScore === null || rawScore === undefined) {
            cleanScores[cid] = '';
          } else {
            const num = Number(String(rawScore).trim().replace(',', '.'));
            if (!Number.isFinite(num) || num < 0 || num > 100000) {
              throw new Error('Nilai kriteria harus berupa angka valid.');
            }
            cleanScores[cid] = Math.round(num * 100) / 100;
          }
        }
        if (Object.keys(cleanScores).length > 0) cleanUpdates.scores = cleanScores;
        continue;
      }
      if (!ALLOWED_GRADE_FIELDS.includes(key)) {
        throw new Error(`Field "${key}" tidak diizinkan diubah.`);
      }
      const val = updates[key];
      if (key === 'statusKelulusan') {
        if (!ALLOWED_KELULUSAN.includes(val)) {
          throw new Error('Status kelulusan tidak valid.');
        }
        cleanUpdates[key] = val;
      } else if (val === '' || val === null || val === undefined) {
        cleanUpdates[key] = '';
      } else {
        const num = Number(val);
        if (!Number.isFinite(num)) throw new Error('Nilai harus berupa angka 0–100.');
        cleanUpdates[key] = Math.max(0, Math.min(100, Math.round(num)));
      }
    }
    if (Object.keys(cleanUpdates).length === 0) return null;

    if (IS_REMOTE_API) {
      const res = await http.patch(`/applications/${enc(appId)}/grades`, cleanUpdates);
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'nilai:manage');

    const idx = db.applications.findIndex((a) => a.id === appId);
    if (idx === -1) throw new Error('Pendaftar tidak ditemukan.');
    const prev = db.applications[idx];
    assertActiveOwner(db, prev.userId);

    if (isPeriodApproved(db, prev.periodeId)) {
      throw new Error('Nilai & kelulusan terkunci setelah jadwal periode ini disahkan.');
    }
    if (prev.statusBerkas !== 'Terverifikasi') {
      throw new Error('Hanya peserta terverifikasi yang dapat dinilai.');
    }

    const nextScores = { ...(prev.scores && typeof prev.scores === 'object' ? prev.scores : {}) };
    const restUpdates = { ...cleanUpdates };
    if (cleanUpdates.scores) {
      const periodCrits = db.criteriaByPeriod?.[prev.periodeId] || [];
      const critById = new Map(periodCrits.map((c) => [c.id, c]));
      for (const [cid, val] of Object.entries(cleanUpdates.scores)) {
        const crit = critById.get(cid);
        if (!crit) throw new Error('Kriteria penilaian tidak ditemukan.');
        if (val === '') {
          delete nextScores[cid];
          if (crit.legacyField) restUpdates[crit.legacyField] = '';
        } else {
          const maxVal = Number(crit.nilaiMaks) || 100;
          if (val > maxVal) throw new Error(`Nilai "${crit.nama}" maksimal ${maxVal}.`);
          nextScores[cid] = val;
          if (crit.legacyField) restUpdates[crit.legacyField] = Math.min(100, Math.round(val));
        }
      }
      delete restUpdates.scores;
    }

    const next = { ...prev, ...restUpdates, scores: nextScores };
    if ('statusKelulusan' in cleanUpdates && cleanUpdates.statusKelulusan !== prev.statusKelulusan) {
      next.diumumkan = false;
      if (cleanUpdates.statusKelulusan === '') {
        next.lastAnnouncedStatus = '';
        if (next.upgrading && typeof next.upgrading === 'object') {
          next.upgrading = { ...next.upgrading, status: 'Dijadwalkan' };
        }
      }
    }
    if (prev.statusKelulusan === 'Lulus' && next.statusKelulusan !== 'Lulus') {
      db.classes = db.classes.map((c) =>
        c.periodeId === prev.periodeId
          ? { ...c, asisten: c.asisten.filter((as) => as.id !== prev.userId) }
          : c
      );
    }

    db.applications[idx] = next;
    const keys = Object.keys(cleanUpdates).join(', ');
    pushAudit(db, realActor, `Ubah Nilai (${keys})`, prev.nama, JSON.stringify(cleanUpdates));
    writeLocalDb(db);
    return next;
  },

  async announceResults(actor, periodeId = '') {
    if (IS_REMOTE_API) {
      await http.post('/applications/announce', periodeId ? { periodeId } : undefined);
      return;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'nilai:manage');

    const targetPeriodId = resolvePeriodId(db, periodeId);
    if (!targetPeriodId) throw new Error('Belum ada periode rekrutmen.');
    if (isPeriodApproved(db, targetPeriodId)) {
      throw new Error('Periode ini sudah disahkan dan terkunci.');
    }

    const activeUserIds = new Set(
      db.users.filter((u) => u.status !== 'Pending').map((u) => u.id)
    );
    const ready = db.applications.filter(
      (a) =>
        a.periodeId === targetPeriodId &&
        activeUserIds.has(a.userId) &&
        a.statusBerkas === 'Terverifikasi' &&
        (a.statusKelulusan === 'Lulus' || a.statusKelulusan === 'Tidak Lulus')
    );
    if (ready.length === 0) {
      throw new Error('Belum ada peserta terverifikasi yang memiliki status Lulus/Tidak Lulus.');
    }

    let notifiedCount = 0;
    db.applications = db.applications.map((a) => {
      if (
        a.periodeId === targetPeriodId &&
        activeUserIds.has(a.userId) &&
        a.statusBerkas === 'Terverifikasi' &&
        (a.statusKelulusan === 'Lulus' || a.statusKelulusan === 'Tidak Lulus')
      ) {
        const needsNotif = !a.diumumkan || a.lastAnnouncedStatus !== a.statusKelulusan;
        if (needsNotif) {
          notifiedCount += 1;
          pushNotification(
            db,
            a.userId,
            null,
            'Pengumuman Kelulusan',
            `Hasil seleksi (${a.periodeNama || 'periode aktif'}): ${a.statusKelulusan}.`
          );
        }
        return {
          ...a,
          diumumkan: true,
          lastAnnouncedStatus: a.statusKelulusan,
          upgrading: a.upgrading
            ? { ...a.upgrading, status: a.statusKelulusan === 'Lulus' ? 'Lolos' : 'Tidak Lolos' }
            : a.upgrading,
        };
      }
      return a;
    });
    const periodName = db.periods.find((p) => p.id === targetPeriodId)?.nama || targetPeriodId;
    pushAudit(
      db,
      realActor,
      'Umumkan Hasil',
      periodName,
      `${ready.length} peserta (${notifiedCount} notifikasi baru)`
    );
    writeLocalDb(db);
  },

  /* ---------------- ASISTEN: SCHEDULE SELECTION (FR-08, FR-09, PER PERIOD) ---------------- */
  async selectSchedule(classId, actor, confirmConflict = false) {
    if (IS_REMOTE_API) {
      const res = await http.post('/schedules/select', {
        classId,
        ...(confirmConflict ? { confirmConflict: true } : {}),
      });
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'jadwal:select');

    const target = db.classes.find((c) => c.id === classId);
    if (!target) throw new Error('Kelas tidak ditemukan.');

    const targetPeriodId = target.semesterId || target.periodeId;
    if (isPeriodApproved(db, targetPeriodId)) {
      throw new Error('Jadwal semester ini sudah disahkan Kepala Lab dan terkunci.');
    }
    if (target.isCompleted) {
      throw new Error('Pertemuan ini sudah dikonfirmasi selesai.');
    }
    if (getSessionTimeState(target.tanggal, target.jamMulai, target.jamSelesai, false).hasStarted) {
      throw new Error('Pendaftaran mandiri ditutup karena praktikum sudah dimulai. Hubungi Koordinator Lab.');
    }
    if (target.maxAsisten != null && target.asisten.length >= target.maxAsisten) {
      throw new Error(`Kuota maksimal asisten (${target.maxAsisten} orang) sudah penuh.`);
    }
    const semNama = (db.semesters || []).find((s) => s.id === targetPeriodId)?.nama || '';
    if (target.semesterMatkul != null && semNama) {
      const stuSmt = computeStudentSemester(realActor.nimNip, semNama);
      if (stuSmt !== null && stuSmt <= target.semesterMatkul) {
        throw new Error(
          `Tidak dapat memilih matkul semester ${target.semesterMatkul} (Anda berada di semester ${stuSmt}).`
        );
      }
    }

    const myApp = db.applications.find(
      (a) => a.userId === realActor.id && a.periodeId === targetPeriodId
    );
    if (
      !myApp ||
      myApp.statusBerkas !== 'Terverifikasi' ||
      !myApp.diumumkan ||
      myApp.statusKelulusan !== 'Lulus'
    ) {
      throw new Error('Hanya asisten yang dinyatakan Lulus pada periode ini yang berhak memilih jadwal.');
    }

    if (target.asisten.some((a) => a.id === realActor.id)) {
      throw new Error(`${target.mataKuliah} Kelas ${target.kelas} sudah dipilih.`);
    }

    const kuliahConflict = (myApp.jadwalKuliah || []).find(
      (jk) =>
        jk.hari === target.hari &&
        isTimeOverlap(jk.jamMulai, jk.jamSelesai, target.jamMulai, target.jamSelesai)
    );
    if (kuliahConflict) {
      throw new Error(
        `Bentrok kuliah "${kuliahConflict.mataKuliah}" (${target.hari} ${kuliahConflict.jamMulai}–${kuliahConflict.jamSelesai}).`
      );
    }

    const teachConflict = db.classes.find(
      (c) =>
        c.id !== classId &&
        (c.semesterId || c.periodeId) === targetPeriodId &&
        c.asisten.some((a) => a.id === realActor.id) &&
        sameSessionDay(c, target) &&
        isTimeOverlap(c.jamMulai, c.jamSelesai, target.jamMulai, target.jamSelesai)
    );
    if (teachConflict) {
      throw new Error(
        `Bentrok jadwal mengajar ${teachConflict.mataKuliah} Kelas ${teachConflict.kelas}.`
      );
    }

    target.asisten.push({ id: realActor.id, nim: realActor.nimNip, nama: realActor.nama });
    pushAudit(db, realActor, 'Pilih Jadwal', '—', `${target.mataKuliah} Kelas ${target.kelas}`);
    writeLocalDb(db);
    return target;
  },

  async cancelSchedule(classId, actor) {
    if (IS_REMOTE_API) {
      await http.delete(`/schedules/${enc(classId)}`);
      return;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'jadwal:select');
    const target = db.classes.find((c) => c.id === classId);
    if (!target) throw new Error('Kelas tidak ditemukan.');
    if (isPeriodApproved(db, target.semesterId || target.periodeId)) {
      throw new Error('Jadwal semester ini sudah disahkan dan tidak dapat diubah.');
    }
    if (target.isCompleted) {
      throw new Error('Pertemuan ini sudah dikonfirmasi selesai.');
    }
    if (getSessionTimeState(target.tanggal, target.jamMulai, target.jamSelesai, false).hasStarted) {
      throw new Error('Pembatalan mandiri ditutup karena praktikum sudah dimulai. Hubungi Koordinator Lab.');
    }
    if (!target.asisten.some((a) => a.id === realActor.id)) {
      throw new Error('Anda tidak terdaftar di kelas tersebut.');
    }
    target.asisten = target.asisten.filter((a) => a.id !== realActor.id);
    pushAudit(db, realActor, 'Batal Jadwal', `${target.mataKuliah} Kelas ${target.kelas}`, 'Dibatalkan');
    writeLocalDb(db);
  },

  /* ---------------- KOORDINATOR: MANAGE CLASS ASSISTANTS (OPSI A HYBRID) ---------------- */
  async getClassCandidates(classId, actor) {
    if (IS_REMOTE_API) {
      const res = await http.get(`/classes/${enc(classId)}/candidates`);
      return res?.data ?? res;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'master:manage');
    const target = db.classes.find((c) => c.id === classId);
    if (!target) throw new Error('Kelas tidak ditemukan.');

    const targetSid = target.semesterId || target.periodeId;
    const approved = isPeriodApproved(db, targetSid);
    const semesterNama = (db.semesters || []).find((s) => s.id === targetSid)?.nama || '';
    const clsSks = target.sks || 2;
    const periodClasses = db.classes.filter((c) => (c.semesterId || c.periodeId) === targetSid);
    const loadMap = new Map();
    periodClasses.forEach((pc) => {
      const dur = Math.max(0, timeToMinutes(pc.jamSelesai) - timeToMinutes(pc.jamMulai));
      const pcSks = pc.sks || 2;
      (pc.asisten || []).forEach((a) => {
        const entry = loadMap.get(a.id) || {
          classCount: 0,
          totalMinutes: 0,
          totalSks: 0,
          otherClasses: [],
        };
        entry.classCount += 1;
        entry.totalMinutes += dur;
        entry.totalSks += a.sksAktual != null ? Number(a.sksAktual) : pcSks;
        if (pc.id !== target.id) entry.otherClasses.push(pc);
        loadMap.set(a.id, entry);
      });
    });

    const getKrs = (uid) => {
      const app = db.applications.find((a) => a.userId === uid);
      const list = Array.isArray(app?.jadwalKuliah) ? app.jadwalKuliah : [];
      const hits = list.filter(
        (s) =>
          s.hari === target.hari &&
          isTimeOverlap(s.jamMulai, s.jamSelesai, target.jamMulai, target.jamSelesai)
      );
      return {
        scheduleCount: list.length,
        hasKuliahConflict: hits.length > 0,
        detail:
          hits.length > 0
            ? `Bentrok kuliah: ${hits
                .map((k) => `"${k.mataKuliah}" (${k.jamMulai.replace(':', '.')}–${k.jamSelesai.replace(':', '.')})`)
                .join(', ')}`
            : '',
      };
    };

    const assignedSet = new Set((target.asisten || []).map((a) => a.id));
    const assigned = (target.asisten || []).map((a) => {
      const u = db.users.find((x) => x.id === a.id);
      const load = loadMap.get(a.id) || { classCount: 1, totalMinutes: 0, totalSks: clsSks, otherClasses: [] };
      const krs = getKrs(a.id);
      const role = u?.role || a.role || 'mahasiswa';
      const nimVal = a.nim || u?.nimNip || '';
      const effSks = a.sksAktual != null ? Number(a.sksAktual) : clsSks;
      return {
        id: a.id,
        nim: nimVal,
        nama: a.nama || u?.nama || '',
        role,
        roleLabel: role === 'koordinator' ? 'Koordinator Lab' : 'Asisten Lab',
        status: u?.status || a.status || 'Aktif',
        angkatan: getCohortYearFromNim(nimVal),
        studentSemester: computeStudentSemester(nimVal, semesterNama),
        sksAktual: effSks,
        isCustomSks: effSks !== clsSks,
        classCount: load.classCount,
        totalMinutes: load.totalMinutes,
        totalSks: load.totalSks,
        scheduleCount: krs.scheduleCount,
        hasKuliahConflict: krs.hasKuliahConflict,
        conflictDetail: krs.detail,
      };
    });

    const passedUserIds = new Set(
      db.applications
        .filter(
          (a) =>
            a.statusBerkas === 'Terverifikasi' &&
            a.diumumkan &&
            a.statusKelulusan === 'Lulus'
        )
        .map((a) => a.userId)
    );
    const rankOf = (st) =>
      st === 'available' ? 0 : st === 'kuliah_conflict' ? 1 : st === 'praktikum_conflict' ? 2 : 3;
    const candidates = db.users
      .filter(
        (u) =>
          u.status === 'Aktif' &&
          !assignedSet.has(u.id) &&
          (u.role === 'koordinator' ||
            (u.role === 'mahasiswa' && (u.isAslab || passedUserIds.has(u.id))))
      )
      .map((u) => {
        const load = loadMap.get(u.id) || { classCount: 0, totalMinutes: 0, totalSks: 0, otherClasses: [] };
        const angkatan = getCohortYearFromNim(u.nimNip);
        const studentSemester = computeStudentSemester(u.nimNip, semesterNama);
        const cohortBlocked =
          target.semesterMatkul != null &&
          studentSemester !== null &&
          studentSemester <= target.semesterMatkul;
        const teachHit = load.otherClasses.find(
          (oc) =>
            sameSessionDay(oc, target) &&
            isTimeOverlap(oc.jamMulai, oc.jamSelesai, target.jamMulai, target.jamSelesai)
        );
        const krs = getKrs(u.id);
        let status = 'available';
        let conflictDetail = '';
        let overridable = false;
        if (cohortBlocked) {
          status = 'cohort_blocked';
          conflictDetail = `Semester ${studentSemester} tidak boleh mengajar matkul semester ${target.semesterMatkul}.`;
        } else if (teachHit) {
          status = 'praktikum_conflict';
          conflictDetail = `Bentrok mengajar ${teachHit.mataKuliah} Kelas ${teachHit.kelas} (${teachHit.jamMulai.replace(':', '.')}–${teachHit.jamSelesai.replace(':', '.')} WIB)`;
        } else if (krs.hasKuliahConflict) {
          status = 'kuliah_conflict';
          conflictDetail = krs.detail;
          overridable = true;
        }
        return {
          id: u.id,
          nim: u.nimNip,
          nama: u.nama,
          role: u.role,
          roleLabel: u.role === 'koordinator' ? 'Koordinator Lab' : 'Asisten Lab',
          angkatan,
          studentSemester,
          classCount: load.classCount,
          totalMinutes: load.totalMinutes,
          totalSks: load.totalSks,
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

    return {
      classId: target.id,
      semesterId: targetSid,
      periodeId: targetSid,
      semesterNama,
      sks: clsSks,
      minAsisten: target.minAsisten || 1,
      maxAsisten: target.maxAsisten ?? null,
      semesterMatkul: target.semesterMatkul ?? null,
      isCompleted: Boolean(target.isCompleted),
      isFull: target.maxAsisten != null && assigned.length >= target.maxAsisten,
      isApproved: approved,
      assigned,
      candidates,
    };
  },

  async assignClassAssistant(classId, userId, actor, confirmConflict = false) {
    if (IS_REMOTE_API) {
      const res = await http.post(`/classes/${enc(classId)}/assistants`, {
        userId,
        ...(confirmConflict ? { confirmConflict: true } : {}),
      });
      return res?.data ?? res;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'master:manage');
    const target = db.classes.find((c) => c.id === classId);
    if (!target) throw new Error('Kelas tidak ditemukan.');
    const targetSid = target.semesterId || target.periodeId;
    if (isPeriodApproved(db, targetSid)) {
      throw new Error('Jadwal semester ini sudah disahkan Kepala Lab dan terkunci.');
    }
    if (target.isCompleted) {
      throw new Error('Pertemuan sudah dikonfirmasi selesai. Buka kembali status selesai sebelum mengubah asisten.');
    }
    if (target.maxAsisten != null && target.asisten.length >= target.maxAsisten) {
      throw new Error(`Kuota maksimal asisten (${target.maxAsisten} orang) sudah penuh.`);
    }
    const targetUser = db.users.find((u) => u.id === userId && u.status === 'Aktif');
    if (!targetUser || !['mahasiswa', 'koordinator'].includes(targetUser.role)) {
      throw new Error('Akun yang dipilih bukan asisten lab aktif.');
    }
    const semNama = (db.semesters || []).find((s) => s.id === targetSid)?.nama || '';
    if (target.semesterMatkul != null && semNama) {
      const stuSmt = computeStudentSemester(targetUser.nimNip, semNama);
      if (stuSmt !== null && stuSmt <= target.semesterMatkul) {
        throw new Error(
          `${targetUser.nama} berada di semester ${stuSmt} sehingga tidak boleh mengajar matkul semester ${target.semesterMatkul}.`
        );
      }
    }
    const isPassed =
      targetUser.role === 'koordinator' ||
      targetUser.isAslab ||
      db.applications.some(
        (a) =>
          a.userId === userId &&
          a.statusBerkas === 'Terverifikasi' &&
          a.diumumkan &&
          a.statusKelulusan === 'Lulus'
      );
    if (!isPassed) throw new Error(`${targetUser.nama} belum berstatus asisten lab aktif (Lulus).`);
    if (target.asisten.some((a) => a.id === userId)) {
      throw new Error(`${targetUser.nama} sudah terdaftar di ${target.mataKuliah} Kelas ${target.kelas}.`);
    }
    const teachHit = db.classes.find(
      (c) =>
        c.id !== classId &&
        (c.semesterId || c.periodeId) === (target.semesterId || target.periodeId) &&
        c.asisten.some((a) => a.id === userId) &&
        sameSessionDay(c, target) &&
        isTimeOverlap(c.jamMulai, c.jamSelesai, target.jamMulai, target.jamSelesai)
    );
    if (teachHit) {
      throw new Error(`${targetUser.nama} bentrok jadwal mengajar ${teachHit.mataKuliah} Kelas ${teachHit.kelas}.`);
    }
    const app = db.applications.find((a) => a.userId === userId && a.periodeId === target.periodeId);
    const kuliahHit = (app?.jadwalKuliah || []).find(
      (jk) =>
        jk.hari === target.hari &&
        isTimeOverlap(jk.jamMulai, jk.jamSelesai, target.jamMulai, target.jamSelesai)
    );
    if (kuliahHit && !confirmConflict) {
      const err = new Error(
        `Bentrok kuliah ${targetUser.nama}: "${kuliahHit.mataKuliah}" (${target.hari} ${kuliahHit.jamMulai}–${kuliahHit.jamSelesai}). Konfirmasi jika tetap ingin menugaskan.`
      );
      err.code = 'OVERRIDE_REASON_REQUIRED';
      throw err;
    }
    target.asisten.push({
      id: targetUser.id,
      nim: targetUser.nimNip,
      nama: targetUser.nama,
      role: targetUser.role,
      status: targetUser.status,
    });
    const isSelf = realActor.id === userId;
    pushAudit(
      db,
      realActor,
      isSelf ? 'Pilih Jadwal' : 'Tugaskan Asisten',
      kuliahHit ? `Bentrok kuliah: "${kuliahHit.mataKuliah}"` : '—',
      `${isSelf ? '' : `${targetUser.nama} → `}${target.mataKuliah} Kelas ${target.kelas}${kuliahHit ? ' (dikonfirmasi)' : ''}`
    );
    if (!isSelf) {
      pushNotification(
        db,
        userId,
        null,
        'Penugasan Kelas Praktikum',
        `Anda ditambahkan ke ${target.mataKuliah} Kelas ${target.kelas} (${target.hari}, ${target.jamMulai.replace(':', '.')}–${target.jamSelesai.replace(':', '.')} WIB). Jadwal tetap dapat disesuaikan sebelum disahkan.`
      );
    }
    writeLocalDb(db);
    return target;
  },

  async removeClassAssistant(classId, userId, actor) {
    if (IS_REMOTE_API) {
      const res = await http.delete(`/classes/${enc(classId)}/assistants/${enc(userId)}`);
      return res?.data ?? res;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'master:manage');
    const target = db.classes.find((c) => c.id === classId);
    if (!target) throw new Error('Kelas tidak ditemukan.');
    if (isPeriodApproved(db, target.semesterId || target.periodeId)) {
      throw new Error('Jadwal semester ini sudah disahkan Kepala Lab dan terkunci.');
    }
    if (target.isCompleted) {
      throw new Error('Pertemuan sudah dikonfirmasi selesai. Buka kembali status selesai sebelum mengeluarkan asisten.');
    }
    const existing = target.asisten.find((a) => a.id === userId);
    if (!existing) throw new Error('Asisten tidak terdaftar di kelas tersebut.');
    target.asisten = target.asisten.filter((a) => a.id !== userId);
    const isSelf = realActor.id === userId;
    pushAudit(
      db,
      realActor,
      isSelf ? 'Batal Jadwal' : 'Keluarkan Asisten',
      isSelf
        ? `${target.mataKuliah} Kelas ${target.kelas}`
        : `${existing.nama} · ${target.mataKuliah} Kelas ${target.kelas}`,
      isSelf ? 'Dibatalkan' : 'Dikeluarkan'
    );
    if (!isSelf) {
      pushNotification(
        db,
        userId,
        null,
        'Perubahan Jadwal Mengajar',
        `Anda dikeluarkan dari ${target.mataKuliah} Kelas ${target.kelas} (${target.hari}, ${target.jamMulai.replace(':', '.')}–${target.jamSelesai.replace(':', '.')} WIB) oleh Koordinator Lab.`
      );
    }
    writeLocalDb(db);
    return target;
  },

  /* ---------------- KEPALA LAB: APPROVAL & HONORARIUM (FR-10, FR-11, PER SEMESTER) ---------------- */
  async approveSchedules(actor, semesterId = '') {
    if (IS_REMOTE_API) {
      const res = await http.post('/approvals/approve', semesterId ? { semesterId } : undefined);
      return res?.data ?? res;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'pengesahan:manage');

    const targetPeriodId = resolveSemesterId(db, semesterId);
    if (!targetPeriodId) throw new Error('Belum ada semester praktikum.');
    const currentApproval = getPeriodApproval(db, targetPeriodId);
    if (currentApproval.status === 'Disahkan') {
      throw new Error('Daftar asisten semester ini sudah disahkan sebelumnya.');
    }

    const periodClasses = db.classes.filter((c) => (c.semesterId || c.periodeId) === targetPeriodId);
    if (periodClasses.length === 0) throw new Error('Belum ada jadwal praktikum pada semester ini.');
    const underMin = periodClasses.filter((c) => c.asisten.length < c.minAsisten);
    if (underMin.length > 0) {
      throw new Error(`${underMin.length} pertemuan belum memenuhi kuota minimal asisten.`);
    }
    const uncompleted = periodClasses.filter((c) => !c.isCompleted);
    if (uncompleted.length > 0) {
      throw new Error(`${uncompleted.length} pertemuan belum dikonfirmasi selesai oleh Koordinator Lab.`);
    }

    const periodName = (db.semesters || []).find((s) => s.id === targetPeriodId)?.nama || targetPeriodId;
    const nextApproval = {
      status: 'Disahkan',
      tanggal: new Date().toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }),
      catatanRevisi: '',
      disahkanOleh: realActor.nama,
    };
    db.pengesahanByPeriod[targetPeriodId] = nextApproval;
    pushAudit(db, realActor, 'Pengesahan Daftar', `${periodName}: ${currentApproval.status}`, 'Disahkan');
    pushNotification(
      db,
      null,
      'mahasiswa',
      'Jadwal Disahkan',
      `Daftar penempatan asisten ${periodName} resmi disahkan Kepala Lab.`
    );
    pushNotification(
      db,
      null,
      'koordinator',
      'Jadwal Disahkan',
      `Kepala Lab mengesahkan jadwal praktikum ${periodName}.`
    );
    writeLocalDb(db);
    return nextApproval;
  },

  async reviseSchedules(catatan, actor, semesterId = '') {
    const clean = sanitizeText(catatan, 240);
    if (!clean) throw new Error('Catatan revisi wajib diisi.');

    if (IS_REMOTE_API) {
      const res = await http.post('/approvals/revise', {
        catatan: clean,
        semesterId: semesterId || undefined,
      });
      return res?.data ?? res;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'pengesahan:manage');

    const targetPeriodId = resolveSemesterId(db, semesterId);
    if (!targetPeriodId) throw new Error('Belum ada semester praktikum.');
    const currentApproval = getPeriodApproval(db, targetPeriodId);
    if (currentApproval.status === 'Disahkan') {
      throw new Error('Jadwal yang sudah disahkan tidak dapat dikembalikan untuk revisi.');
    }
    const periodClasses = db.classes.filter((c) => (c.semesterId || c.periodeId) === targetPeriodId);
    if (periodClasses.length === 0) {
      throw new Error('Belum ada jadwal praktikum pada semester ini untuk direvisi.');
    }

    const periodName = (db.semesters || []).find((s) => s.id === targetPeriodId)?.nama || targetPeriodId;
    const nextApproval = {
      status: 'Perlu Revisi',
      tanggal: null,
      catatanRevisi: clean,
      disahkanOleh: null,
    };
    db.pengesahanByPeriod[targetPeriodId] = nextApproval;
    pushAudit(db, realActor, 'Revisi Daftar', `${periodName}: ${currentApproval.status}`, clean);
    pushNotification(db, null, 'koordinator', `Revisi Jadwal (${periodName})`, clean);
    writeLocalDb(db);
    return nextApproval;
  },

  async clearRevision(actor, semesterId = '') {
    if (IS_REMOTE_API) {
      const res = await http.post(
        '/approvals/clear-revision',
        semesterId ? { semesterId } : undefined
      );
      return res?.data ?? res;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'pengesahan:manage');

    const targetPeriodId = resolveSemesterId(db, semesterId);
    if (!targetPeriodId) throw new Error('Belum ada semester praktikum.');
    const currentApproval = getPeriodApproval(db, targetPeriodId);
    if (currentApproval.status === 'Disahkan') {
      throw new Error('Jadwal semester ini sudah disahkan dan terkunci.');
    }

    const periodName = (db.semesters || []).find((s) => s.id === targetPeriodId)?.nama || targetPeriodId;
    const nextApproval = {
      status: 'Menunggu Pengesahan',
      tanggal: null,
      catatanRevisi: '',
      disahkanOleh: null,
    };
    if (currentApproval.status === 'Perlu Revisi' || currentApproval.catatanRevisi) {
      db.pengesahanByPeriod[targetPeriodId] = nextApproval;
      pushAudit(
        db,
        realActor,
        'Batalkan Revisi',
        `${periodName}: ${currentApproval.catatanRevisi || currentApproval.status}`,
        'Menunggu Pengesahan'
      );
      pushNotification(
        db,
        null,
        'koordinator',
        `Revisi Dibatalkan (${periodName})`,
        'Catatan revisi jadwal telah dibatalkan oleh Kepala Lab.'
      );
      writeLocalDb(db);
    }
    return nextApproval;
  },

  async updateHonorariumConfig(payload, actor, semesterId = '') {
    const numTarif = Number(
      payload?.tarifPerSks ?? payload?.tarifPerPertemuan ?? payload?.tarifPerJam
    );
    if (!Number.isFinite(numTarif) || numTarif < 1 || numTarif > 10_000_000) {
      throw new Error('Tarif per SKS harus antara Rp 1 hingga Rp 10.000.000.');
    }
    const cleanTarif = Math.round(numTarif);

    if (IS_REMOTE_API) {
      const res = await http.put('/honorarium/tariff', {
        tarifPerSks: cleanTarif,
        semesterId: semesterId || undefined,
      });
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'honorarium:manage');

    const targetPeriodId = resolveSemesterId(db, semesterId);
    if (!targetPeriodId) throw new Error('Belum ada semester praktikum.');
    if (!isPeriodApproved(db, targetPeriodId)) {
      throw new Error('Sahkan daftar asisten semester ini terlebih dahulu sebelum mengatur honorarium.');
    }

    const prev = getPeriodHonor(db, targetPeriodId);
    const next = {
      tarifPerSks: cleanTarif,
      tarifPerPertemuan: cleanTarif,
      tarifPerJam: cleanTarif,
      pertemuanPerSemester: 1,
    };
    db.honorariumByPeriod[targetPeriodId] = next;
    pushAudit(
      db,
      realActor,
      'Ubah Tarif Honor',
      `Rp ${prev.tarifPerSks ?? prev.tarifPerPertemuan}/SKS`,
      `Rp ${cleanTarif}/SKS`
    );
    writeLocalDb(db);
    return next;
  },

  /* ---------------- NOTIFICATIONS (FR-17) ---------------- */
  async markAllNotificationsRead(actor) {
    if (IS_REMOTE_API) {
      await http.patch('/notifications/read-all');
      return;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    db.notifications = db.notifications.map((n) =>
      n.targetUserId === realActor.id || n.targetRole === realActor.role ? { ...n, read: true } : n
    );
    writeLocalDb(db);
  },

  /* ---------------- INTERNAL FEEDBACK, COURSE DOCS & APPROVALS, OCR KRS ---------------- */
  async saveApplicationFeedback(appId, { feedbackBerkas, feedbackWawancara }) {
    if (IS_REMOTE_API) {
      const res = await http.patch(`/applications/${enc(appId)}/feedback`, {
        ...(feedbackBerkas !== undefined ? { feedbackBerkas: sanitizeText(feedbackBerkas, 500) } : {}),
        ...(feedbackWawancara !== undefined
          ? { feedbackWawancara: sanitizeText(feedbackWawancara, 500) }
          : {}),
      });
      return res?.data ?? res;
    }
    throw new Error('Fitur ini memerlukan server backend aktif.');
  },

  async uploadCourseDocument({ semesterId, kodeMk, mataKuliah, docType, file }) {
    if (IS_REMOTE_API) {
      const fd = new FormData();
      if (semesterId) fd.append('semesterId', semesterId);
      fd.append('kodeMk', kodeMk || '');
      fd.append('mataKuliah', mataKuliah || '');
      fd.append('docType', docType);
      fd.append('file', file);
      const res = await http.post('/course-documents', fd, { timeout: 60000 });
      return res?.data ?? res;
    }
    throw new Error('Fitur upload dokumen praktikum memerlukan server backend aktif.');
  },

  async loadCourseDocumentBlob(docId) {
    if (IS_REMOTE_API) {
      return http.blob(`/course-documents/${enc(docId)}/file`, { timeout: 60000 });
    }
    throw new Error('Fitur ini memerlukan server backend aktif.');
  },

  async deleteCourseDocument(docId) {
    if (IS_REMOTE_API) {
      return http.delete(`/course-documents/${enc(docId)}`);
    }
    throw new Error('Fitur ini memerlukan server backend aktif.');
  },

  async approveCourse({ semesterId, kodeMk, mataKuliah }) {
    if (IS_REMOTE_API) {
      const res = await http.post('/course-approvals/approve', { semesterId, kodeMk, mataKuliah });
      return res?.data ?? res;
    }
    throw new Error('Fitur ini memerlukan server backend aktif.');
  },

  async reviseCourse({ semesterId, kodeMk, mataKuliah, catatanRevisi }) {
    if (IS_REMOTE_API) {
      const res = await http.post('/course-approvals/revise', {
        semesterId,
        kodeMk,
        mataKuliah,
        catatanRevisi: sanitizeText(catatanRevisi, 500),
      });
      return res?.data ?? res;
    }
    throw new Error('Fitur ini memerlukan server backend aktif.');
  },

  async clearCourseRevision({ semesterId, kodeMk, mataKuliah }) {
    if (IS_REMOTE_API) {
      const res = await http.post('/course-approvals/clear-revision', {
        semesterId,
        kodeMk,
        mataKuliah,
      });
      return res?.data ?? res;
    }
    throw new Error('Fitur ini memerlukan server backend aktif.');
  },

  async scanKrsFile(file) {
    if (IS_REMOTE_API) {
      const fd = new FormData();
      fd.append('file', file);
      const res = await http.post('/ocr/krs', fd, { omitAuth: true, timeout: 45000 });
      return res?.schedules ?? res?.data?.schedules ?? [];
    }
    throw new Error('Fitur Scan KRS OCR memerlukan server backend aktif.');
  },
};
