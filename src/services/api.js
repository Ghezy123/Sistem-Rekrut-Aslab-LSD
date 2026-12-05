/**
 * RekrutAslab API Service Layer (100% Backend-Ready, Security-Hardened).
 * - If VITE_API_BASE_URL is defined: dispatches real REST API requests via httpClient.
 * - If VITE_API_BASE_URL is empty: executes against persistent browser storage
 *   (localStorage + IndexedDB for authentic binary PDF files) with strict service-layer
 *   RBAC, ownership (IDOR), Mass Assignment, state-machine, and PDF magic-byte guards.
 */

import { http, IS_REMOTE_API, setAuthToken } from './httpClient';
import { savePdfBlob, getPdfRecord, deletePdfBlob } from './fileStorage';
import {
  VALID_DAYS,
  VALID_DOC_TYPES,
  generateId,
  generateSalt,
  hashPassword,
  verifyPassword,
  validatePasswordStrength,
  validatePdfFile,
  hasValidPdfSignature,
  sanitizeText,
  isValidEmail,
  isValidNimNip,
  isValidRole,
  isValidTime24,
  isValidIsoDate,
  isSafeApiPath,
  hasPermission,
} from '../utils/security';

const STORAGE_KEY = 'rekrutaslab_db_v2';
const SESSION_USER_KEY = 'rekrutaslab_session_user_v2';

const DEFAULT_APPROVAL = {
  status: 'Menunggu Pengesahan',
  tanggal: null,
  catatanRevisi: '',
  disahkanOleh: null,
};

const DEFAULT_HONOR = {
  tarifPerJam: 50000,
  pertemuanPerSemester: 16,
};

const ALLOWED_BERKAS_STATUS = ['Menunggu Verifikasi', 'Terverifikasi', 'Tidak Lolos'];
const ALLOWED_KELULUSAN = ['', 'Lulus', 'Tidak Lulus'];
const ALLOWED_PERIOD_STATUS = ['Dibuka', 'Ditutup'];
const ALLOWED_KONFIRMASI = ['Hadir', 'Reschedule'];
const ALLOWED_GRADE_FIELDS = ['nilaiWawancara', 'nilaiLatihan', 'nilaiTB', 'statusKelulusan'];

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

function stripCreds(u) {
  if (!u || typeof u !== 'object') return null;
  const { passwordHash, salt, ...safe } = u;
  return safe;
}

function enc(segment) {
  return encodeURIComponent(String(segment ?? ''));
}

function normalizeDb(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!Array.isArray(raw.users) || raw.users.length === 0) return null;
  const validUsers = raw.users.filter(
    (u) => u && typeof u.id === 'string' && typeof u.email === 'string' && isValidRole(u.role)
  );
  if (validUsers.length === 0) return null;

  return {
    seedVersion: Number(raw.seedVersion) || 1,
    users: validUsers,
    periods: Array.isArray(raw.periods) ? raw.periods : [],
    classes: Array.isArray(raw.classes)
      ? raw.classes.map((c) => ({
          ...c,
          minAsisten: Math.max(6, Math.min(50, Math.round(Number(c?.minAsisten) || 6))),
          asisten: Array.isArray(c?.asisten) ? c.asisten : [],
        }))
      : [],
    applications: Array.isArray(raw.applications) ? raw.applications : [],
    pengesahan:
      raw.pengesahan && typeof raw.pengesahan === 'object'
        ? { ...DEFAULT_APPROVAL, ...raw.pengesahan }
        : { ...DEFAULT_APPROVAL },
    honorariumConfig:
      raw.honorariumConfig && typeof raw.honorariumConfig === 'object'
        ? {
            tarifPerJam: Math.max(
              1,
              Math.min(10_000_000, Math.round(Number(raw.honorariumConfig.tarifPerJam) || 50000))
            ),
            pertemuanPerSemester: Math.max(
              1,
              Math.min(32, Math.round(Number(raw.honorariumConfig.pertemuanPerSemester) || 16))
            ),
          }
        : { ...DEFAULT_HONOR },
    hasilDiumumkan: Boolean(raw.hasilDiumumkan),
    notifications: Array.isArray(raw.notifications) ? raw.notifications : [],
    auditLogs: Array.isArray(raw.auditLogs) ? raw.auditLogs : [],
  };
}

const SEED_VERSION = 2;

const DEFAULT_SEED_ACCOUNTS = [
  { id: 'u-admin', nimNip: 'admin', nama: 'Admin', email: 'admin@lsd.ac.id', role: 'admin', salt: 'lsd-adm-2' },
  { id: 'u-koor', nimNip: 'koordinator', nama: 'Koordinator Lab', email: 'koordinator@lsd.ac.id', role: 'koordinator', salt: 'lsd-koor-2' },
  { id: 'u-kalab', nimNip: 'kepala', nama: 'Kepala Lab', email: 'kepalalab@lsd.ac.id', role: 'kepala', salt: 'lsd-kalab-2' },
  { id: 'u-mhs', nimNip: 'mahasiswa', nama: 'Mahasiswa', email: 'mahasiswa@lsd.ac.id', role: 'mahasiswa', salt: 'lsd-mhs-2' },
];

async function buildSeedUsers() {
  return Promise.all(
    DEFAULT_SEED_ACCOUNTS.map(async (u) => ({
      ...u,
      passwordHash: await hashPassword('aslab123', u.salt),
    }))
  );
}

async function createInitialLocalDb() {
  // Temporary bootstrap accounts (1 per role) for standalone frontend testing before backend exists.
  // No fake PDF files, no fake grades, no fake submitted applications.
  const users = await buildSeedUsers();

  const db = {
    seedVersion: SEED_VERSION,
    users,
    periods: [
      {
        id: 'per-2026-genap',
        nama: 'Genap 2026/2027',
        label: 'Rekrutmen Asisten Genap 2026/2027',
        tanggalMulai: '2026-12-01',
        tanggalTutup: '2026-12-20',
        status: 'Dibuka',
      },
    ],
    classes: [],
    applications: [],
    pengesahan: { ...DEFAULT_APPROVAL },
    honorariumConfig: { ...DEFAULT_HONOR },
    hasilDiumumkan: false,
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
  const existing = readLocalDbSync();
  if (existing) {
    // One-time migration so updated temporary bootstrap accounts apply without clearing user data
    if (existing.seedVersion !== SEED_VERSION) {
      const freshSeeds = await buildSeedUsers();
      const seedMap = new Map(freshSeeds.map((u) => [u.id, u]));
      existing.users = existing.users.map((u) => seedMap.get(u.id) || u);
      freshSeeds.forEach((s) => {
        if (!existing.users.some((u) => u.id === s.id)) {
          existing.users.push(s);
        }
        cascadeUserIdentity(existing, s);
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
  if (!realUser) {
    setSessionUserSync(null);
    throw new Error('Akun tidak ditemukan atau telah dihapus.');
  }
  return stripCreds(realUser);
}

function assertPerm(actor, perm) {
  if (!hasPermission(actor, perm)) {
    throw new Error('Akses ditolak untuk peran Anda.');
  }
}

function cascadeUserIdentity(db, updatedUser) {
  db.applications = db.applications.map((a) =>
    a.userId === updatedUser.id
      ? {
          ...a,
          nim: updatedUser.nimNip,
          nama: updatedUser.nama,
          email: updatedUser.email,
        }
      : a
  );
  db.classes = db.classes.map((c) => ({
    ...c,
    asisten: c.asisten.map((as) =>
      as.id === updatedUser.id
        ? { ...as, nim: updatedUser.nimNip, nama: updatedUser.nama }
        : as
    ),
  }));
}

function getActivePeriod(db) {
  return db.periods.find((p) => p.status === 'Dibuka') || db.periods[0] || null;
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

  /* ---------------- AUTH ---------------- */
  async getSession() {
    if (IS_REMOTE_API) {
      try {
        const res = await http.get('/auth/me', { skipAuthHandler: true });
        const user = res?.data ?? res;
        return user && isValidRole(user.role) ? user : null;
      } catch {
        return null;
      }
    }
    const db = await getDb();
    const stored = getSessionUserSync();
    if (!stored) return null;
    const real = db.users.find((u) => u.id === stored.id);
    if (!real || !isValidRole(real.role)) {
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
        { skipAuthHandler: true }
      );
      const payload = res?.data ?? res;
      const user = payload?.user ?? payload;
      if (!user || !isValidRole(user.role)) {
        throw new Error('Respons akun server tidak valid.');
      }
      if (payload?.token) setAuthToken(payload.token);
      return user;
    }

    const db = await getDb();
    const clean = sanitizeText(identifier, 100).toLowerCase();
    if (!clean || typeof password !== 'string' || !password) {
      throw new Error('NIM/Email dan kata sandi wajib diisi.');
    }
    const alias =
      clean === 'koordinator lab' ? 'koordinator' : clean === 'kepala lab' ? 'kepala' : clean;
    const user = db.users.find(
      (u) => u.email.toLowerCase() === alias || u.nimNip.toLowerCase() === alias
    );
    if (!user) throw new Error('NIM/Email atau kata sandi salah.');
    const ok = await verifyPassword(password, user.passwordHash, user.salt);
    if (!ok) throw new Error('NIM/Email atau kata sandi salah.');
    const safe = stripCreds(user);
    setSessionUserSync(safe);
    return safe;
  },

  async logout() {
    if (IS_REMOTE_API) {
      try {
        await http.post('/auth/logout', undefined, { skipAuthHandler: true });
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
    if (!cleanNama) throw new Error('Nama lengkap wajib diisi.');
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
      return res?.data ?? res;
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

  /* ---------------- BOOTSTRAP DATA ---------------- */
  async fetchWorkspaceState(actor) {
    if (IS_REMOTE_API) {
      const [periods, classes, applications, approval, honor, notifications, users, auditLogs] =
        await Promise.all([
          http.get('/periods'),
          http.get('/classes'),
          actor.role === 'mahasiswa'
            ? http.get('/applications/me').then((r) => {
                const d = r?.data ?? r;
                return d ? (Array.isArray(d) ? d : [d]) : [];
              })
            : ['koordinator', 'kepala'].includes(actor.role)
            ? http.get('/applications')
            : Promise.resolve([]),
          http.get('/approvals/current').catch(() => ({ ...DEFAULT_APPROVAL })),
          actor.role === 'kepala'
            ? http.get('/honorarium/config').catch(() => ({ ...DEFAULT_HONOR }))
            : Promise.resolve({ ...DEFAULT_HONOR }),
          http.get('/notifications').catch(() => []),
          actor.role === 'admin' ? http.get('/users') : Promise.resolve([]),
          ['admin', 'kepala'].includes(actor.role)
            ? http.get('/audit-logs').catch(() => [])
            : Promise.resolve([]),
        ]);

      const unwrap = (x) => (x && typeof x === 'object' && 'data' in x ? x.data : x);
      const appsArr = unwrap(applications) || [];
      return {
        users: unwrap(users) || [],
        periods: unwrap(periods) || [],
        classes: unwrap(classes) || [],
        applications: Array.isArray(appsArr) ? appsArr : [],
        pengesahan: unwrap(approval) || { ...DEFAULT_APPROVAL },
        honorariumConfig: unwrap(honor) || { ...DEFAULT_HONOR },
        hasilDiumumkan: Array.isArray(appsArr) && appsArr.some((a) => a.diumumkan),
        notifications: unwrap(notifications) || [],
        auditLogs: unwrap(auditLogs) || [],
      };
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    const scopedApps =
      realActor.role === 'mahasiswa'
        ? db.applications.filter((a) => a.userId === realActor.id)
        : ['koordinator', 'kepala'].includes(realActor.role)
        ? db.applications
        : [];

    return {
      users: realActor.role === 'admin' ? db.users.map(stripCreds) : [],
      periods: db.periods,
      classes: db.classes,
      applications: scopedApps,
      pengesahan: db.pengesahan,
      honorariumConfig: realActor.role === 'kepala' ? db.honorariumConfig : { ...DEFAULT_HONOR },
      hasilDiumumkan: db.hasilDiumumkan,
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
    if (!isValidNimNip(cleanNim)) throw new Error('NIM/NIP 4–24 karakter alfanumerik.');
    if (!cleanNama) throw new Error('Nama lengkap wajib diisi.');
    if (!isValidEmail(cleanEmail)) throw new Error('Format email tidak valid.');
    if (!isValidRole(role)) throw new Error('Peran akun tidak valid.');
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
    if (!isValidNimNip(cleanNim)) throw new Error('NIM/NIP 4–24 karakter alfanumerik.');
    if (!cleanNama) throw new Error('Nama lengkap wajib diisi.');
    if (!isValidEmail(cleanEmail)) throw new Error('Format email tidak valid.');
    if (!isValidRole(role)) throw new Error('Peran akun tidak valid.');

    if (IS_REMOTE_API) {
      const res = await http.patch(`/users/${enc(id)}`, {
        nimNip: cleanNim,
        nama: cleanNama,
        email: cleanEmail,
        role,
      });
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'users:manage');

    const idx = db.users.findIndex((u) => u.id === id);
    if (idx === -1) throw new Error('Akun tidak ditemukan.');
    const prev = db.users[idx];

    // Prevent losing the last administrator or self-demotion lockout
    if (prev.role === 'admin' && role !== 'admin') {
      const adminCount = db.users.filter((u) => u.role === 'admin').length;
      if (id === realActor.id) {
        throw new Error('Tidak dapat mengubah peran akun Admin yang sedang dipakai.');
      }
      if (adminCount <= 1) {
        throw new Error('Minimal harus tersisa 1 akun Admin aktif.');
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

    if (target.role === 'admin') {
      const adminCount = db.users.filter((u) => u.role === 'admin').length;
      if (adminCount <= 1) throw new Error('Minimal harus tersisa 1 akun Admin aktif.');
    }

    const isAssigned = db.classes.some((c) => c.asisten.some((a) => a.id === id));
    if (isAssigned && db.pengesahan.status === 'Disahkan') {
      throw new Error('Tidak dapat menghapus asisten yang sudah masuk jadwal disahkan.');
    }

    // Collect orphan PDF blob IDs for cleanup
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

    // Only 1 active open period at a time
    if (clean.status === 'Dibuka') {
      db.periods = db.periods.map((p) => (p.id === data?.id ? p : { ...p, status: 'Ditutup' }));
    }

    if (data?.id) {
      const idx = db.periods.findIndex((p) => p.id === data.id);
      if (idx === -1) throw new Error('Periode tidak ditemukan.');
      const prev = db.periods[idx];
      db.periods[idx] = { ...prev, ...clean };
      if (prev.nama !== clean.nama) {
        db.applications = db.applications.map((a) =>
          a.periodeId === data.id ? { ...a, periodeNama: clean.nama } : a
        );
      }
      pushAudit(db, realActor, 'Edit Periode', `${prev.nama} (${prev.status})`, `${clean.nama} (${clean.status})`);
      writeLocalDb(db);
      return db.periods[idx];
    }

    const created = { id: generateId('per'), ...clean };
    db.periods.unshift(created);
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
    const hasApps = db.applications.some((a) => a.periodeId === id);
    if (hasApps) {
      throw new Error('Periode yang sudah memiliki pendaftar tidak dapat dihapus (tutup saja statusnya).');
    }
    db.periods = db.periods.filter((p) => p.id !== id);
    pushAudit(db, realActor, 'Hapus Periode', target.nama, 'Dihapus');
    writeLocalDb(db);
  },

  /* ---------------- KOORDINATOR: CLASSES (FR-13) ---------------- */
  async saveClass(data, actor) {
    const rawMin = Number(data?.minAsisten);
    const minAsisten = Number.isFinite(rawMin) ? Math.round(rawMin) : 6;
    const clean = {
      kodeMk: sanitizeText(data?.kodeMk || '', 16).toUpperCase(),
      mataKuliah: sanitizeText(data?.mataKuliah, 80),
      kelas: sanitizeText(data?.kelas, 10).toUpperCase(),
      hari: data?.hari,
      jamMulai: data?.jamMulai,
      jamSelesai: data?.jamSelesai,
      lokasi: sanitizeText(data?.lokasi || 'Lab System Development', 50) || 'Lab System Development',
      minAsisten: Math.max(6, Math.min(50, minAsisten)),
    };
    if (!clean.mataKuliah || !clean.kelas) {
      throw new Error('Mata kuliah dan kelas wajib diisi.');
    }
    if (!VALID_DAYS.includes(clean.hari)) {
      throw new Error('Hari praktikum tidak valid.');
    }
    if (!isValidTime24(clean.jamMulai) || !isValidTime24(clean.jamSelesai)) {
      throw new Error('Format jam tidak valid (HH:MM).');
    }
    if (timeToMinutes(clean.jamMulai) >= timeToMinutes(clean.jamSelesai)) {
      throw new Error('Jam selesai harus lebih besar dari jam mulai.');
    }
    if (data?.minAsisten !== undefined && (!Number.isFinite(rawMin) || rawMin < 6 || rawMin > 50)) {
      throw new Error('Minimal asisten harus antara 6 hingga 50 orang.');
    }

    if (IS_REMOTE_API) {
      const res = data?.id
        ? await http.patch(`/classes/${enc(data.id)}`, clean)
        : await http.post('/classes', clean);
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'master:manage');

    if (db.pengesahan.status === 'Disahkan') {
      throw new Error('Jadwal sudah disahkan Kepala Lab dan terkunci.');
    }

    const dup = db.classes.some(
      (c) =>
        c.id !== data?.id &&
        c.mataKuliah.toLowerCase() === clean.mataKuliah.toLowerCase() &&
        c.kelas.toLowerCase() === clean.kelas.toLowerCase()
    );
    if (dup) throw new Error('Mata kuliah dan kelas tersebut sudah terdaftar.');

    if (data?.id) {
      const idx = db.classes.findIndex((c) => c.id === data.id);
      if (idx === -1) throw new Error('Kelas tidak ditemukan.');
      const existing = db.classes[idx];

      // Prevent introducing hidden schedule conflicts for already-assigned assistants
      const timeChanged =
        existing.hari !== clean.hari ||
        existing.jamMulai !== clean.jamMulai ||
        existing.jamSelesai !== clean.jamSelesai;
      if (timeChanged && existing.asisten.length > 0) {
        for (const as of existing.asisten) {
          const activePer = getActivePeriod(db);
          const asApp =
            db.applications.find((a) => a.userId === as.id && a.periodeId === activePer?.id) ||
            db.applications.find((a) => a.userId === as.id);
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
              other.asisten.some((x) => x.id === as.id) &&
              other.hari === clean.hari &&
              isTimeOverlap(other.jamMulai, other.jamSelesai, clean.jamMulai, clean.jamSelesai)
          );
          if (conflictTeach) {
            throw new Error(
              `Perubahan jam bentrok dengan kelas mengajar ${as.nama} (${conflictTeach.mataKuliah} ${conflictTeach.kelas}).`
            );
          }
        }
      }

      db.classes[idx] = { ...existing, ...clean };
      pushAudit(
        db,
        realActor,
        'Edit Kelas',
        `${existing.mataKuliah} ${existing.kelas}`,
        `${clean.mataKuliah} ${clean.kelas}`
      );
      writeLocalDb(db);
      return db.classes[idx];
    }

    const created = { id: generateId('cls'), ...clean, asisten: [] };
    db.classes.push(created);
    pushAudit(db, realActor, 'Tambah Kelas', '—', `${clean.mataKuliah} ${clean.kelas}`);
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
    if (db.pengesahan.status === 'Disahkan') {
      throw new Error('Kelas tidak dapat dihapus setelah jadwal disahkan.');
    }
    const target = db.classes.find((c) => c.id === id);
    if (!target) throw new Error('Kelas tidak ditemukan.');
    db.classes = db.classes.filter((c) => c.id !== id);
    pushAudit(db, realActor, 'Hapus Kelas', `${target.mataKuliah} ${target.kelas}`, 'Dihapus');
    writeLocalDb(db);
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
      const res = await http.post('/applications', fd);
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
        `${realActor.nama} mengirim berkas pendaftaran.`
      );
      writeLocalDb(db);
      return created;
    } catch (err) {
      // Atomic rollback of binary blobs on partial failure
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
        fileMeta?.url && isSafeApiPath(fileMeta.url)
          ? fileMeta.url
          : `/applications/${enc(applicationId)}/files/${enc(docType)}`;
      const blob = await http.blob(candidatePath);
      const validSig = await hasValidPdfSignature(blob);
      if (!validSig) {
        throw new Error('Respons server bukan file PDF yang valid.');
      }
      // Enforce application/pdf MIME so a misconfigured backend cannot execute HTML/SVG XSS inside blob: iframe
      const buf = await blob.arrayBuffer();
      return new Blob([buf], { type: 'application/pdf' });
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    const app = db.applications.find((a) => a.id === applicationId);
    if (!app) throw new Error('Data pendaftaran tidak ditemukan.');

    // Strict IDOR / RBAC guard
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
  async verifyApplication(appId, statusBerkas, catatanBerkas = '', actor) {
    if (!ALLOWED_BERKAS_STATUS.includes(statusBerkas)) {
      throw new Error('Status verifikasi tidak valid.');
    }
    const cleanNote = sanitizeText(catatanBerkas, 200);

    if (IS_REMOTE_API) {
      const res = await http.patch(`/applications/${enc(appId)}/verify`, {
        statusBerkas,
        catatanBerkas: cleanNote,
      });
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'berkas:verify');

    const idx = db.applications.findIndex((a) => a.id === appId);
    if (idx === -1) throw new Error('Data pendaftar tidak ditemukan.');
    const prev = db.applications[idx];

    const isAssigned = db.classes.some((c) => c.asisten.some((as) => as.id === prev.userId));
    if (statusBerkas !== 'Terverifikasi' && isAssigned && db.pengesahan.status === 'Disahkan') {
      throw new Error('Tidak dapat menolak berkas asisten yang jadwalnya sudah disahkan.');
    }

    let nextKelulusan = prev.statusKelulusan;
    let nextDiumumkan = prev.diumumkan;
    if (statusBerkas === 'Tidak Lolos') {
      nextKelulusan = 'Tidak Lulus';
      // Remove from unapproved class selections if invalidated
      db.classes = db.classes.map((c) => ({
        ...c,
        asisten: c.asisten.filter((as) => as.id !== prev.userId),
      }));
    } else if (statusBerkas === 'Terverifikasi' && prev.statusBerkas === 'Tidak Lolos') {
      // Reset stale auto-assigned 'Tidak Lulus' when reverting accidental rejection
      nextKelulusan = '';
      nextDiumumkan = false;
    }

    db.applications[idx] = {
      ...prev,
      statusBerkas,
      catatanBerkas: statusBerkas === 'Terverifikasi' ? '' : cleanNote,
      statusKelulusan: nextKelulusan,
      diumumkan: nextDiumumkan,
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
      tanggal: sanitizeText(schedule?.tanggal, 40),
      jam: sanitizeText(schedule?.jam, 30),
      ruang: sanitizeText(schedule?.ruang, 50),
      pewawancara: sanitizeText(schedule?.pewawancara || 'Tim Seleksi Lab', 60) || 'Tim Seleksi Lab',
      status: schedule?.status === 'Lolos' ? 'Lolos' : 'Dijadwalkan',
    };
    if (!clean.tanggal || !clean.jam || !clean.ruang) {
      throw new Error('Tanggal, waktu, dan ruangan wawancara wajib diisi.');
    }

    if (IS_REMOTE_API) {
      const res = await http.patch(`/applications/${enc(appId)}/interview-schedule`, clean);
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'berkas:verify');

    const idx = db.applications.findIndex((a) => a.id === appId);
    if (idx === -1) throw new Error('Data pendaftar tidak ditemukan.');
    const app = db.applications[idx];
    if (app.statusBerkas !== 'Terverifikasi') {
      throw new Error('Verifikasi berkas terlebih dahulu sebelum menjadwalkan wawancara.');
    }

    app.wawancara = {
      ...clean,
      konfirmasi: 'Menunggu',
    };
    pushAudit(db, realActor, 'Atur Jadwal Wawancara', app.nama, `${clean.tanggal} ${clean.jam}`);
    pushNotification(
      db,
      app.userId,
      null,
      'Jadwal Wawancara',
      `${clean.tanggal} · ${clean.jam} (${clean.ruang})`
    );
    writeLocalDb(db);
    return app;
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
    if (app.statusBerkas !== 'Terverifikasi') {
      throw new Error('Verifikasi berkas terlebih dahulu sebelum menjadwalkan upgrading.');
    }

    app.upgrading = clean;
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
    const w = db.applications[idx].wawancara;
    if (w.status === 'Lolos') {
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

  /* ---------------- KOORDINATOR: GRADES (FR-07, FR-14) ---------------- */
  async updateGrade(appId, updates, actor) {
    if (!updates || typeof updates !== 'object') {
      throw new Error('Data nilai tidak valid.');
    }
    // Strict field whitelist (prevents Mass Assignment vulnerability)
    const cleanUpdates = {};
    for (const key of Object.keys(updates)) {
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

    if (db.pengesahan.status === 'Disahkan') {
      throw new Error('Nilai & kelulusan terkunci setelah jadwal disahkan.');
    }

    const idx = db.applications.findIndex((a) => a.id === appId);
    if (idx === -1) throw new Error('Pendaftar tidak ditemukan.');
    const prev = db.applications[idx];
    if (prev.statusBerkas !== 'Terverifikasi') {
      throw new Error('Hanya peserta terverifikasi yang dapat dinilai.');
    }

    const next = { ...prev, ...cleanUpdates };
    // If reverting an already-selected assistant away from 'Lulus' before approval, release their seats
    if (prev.statusKelulusan === 'Lulus' && next.statusKelulusan !== 'Lulus') {
      db.classes = db.classes.map((c) => ({
        ...c,
        asisten: c.asisten.filter((as) => as.id !== prev.userId),
      }));
    }

    db.applications[idx] = next;
    const keys = Object.keys(cleanUpdates).join(', ');
    pushAudit(db, realActor, `Ubah Nilai (${keys})`, prev.nama, JSON.stringify(cleanUpdates));
    writeLocalDb(db);
    return next;
  },

  async announceResults(actor) {
    if (IS_REMOTE_API) {
      await http.post('/applications/announce');
      return;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'nilai:manage');

    const ready = db.applications.filter(
      (a) =>
        a.statusBerkas === 'Terverifikasi' &&
        (a.statusKelulusan === 'Lulus' || a.statusKelulusan === 'Tidak Lulus')
    );
    if (ready.length === 0) {
      throw new Error('Belum ada peserta terverifikasi yang memiliki status Lulus/Tidak Lulus.');
    }

    let notifiedCount = 0;
    db.applications = db.applications.map((a) => {
      if (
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
            `Hasil seleksi Anda: ${a.statusKelulusan}.`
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
    db.hasilDiumumkan = true;
    pushAudit(
      db,
      realActor,
      'Umumkan Hasil',
      'Draf',
      `${ready.length} peserta (${notifiedCount} notifikasi baru)`
    );
    writeLocalDb(db);
  },

  /* ---------------- ASISTEN: SCHEDULE SELECTION (FR-08, FR-09) ---------------- */
  async selectSchedule(classId, actor) {
    if (IS_REMOTE_API) {
      const res = await http.post('/schedules/select', { classId });
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'jadwal:select');

    if (db.pengesahan.status === 'Disahkan') {
      throw new Error('Jadwal sudah disahkan Kepala Lab dan terkunci.');
    }
    const target = db.classes.find((c) => c.id === classId);
    if (!target) throw new Error('Kelas tidak ditemukan.');

    const activePer = getActivePeriod(db);
    const activeApp = activePer
      ? db.applications.find((a) => a.userId === realActor.id && a.periodeId === activePer.id)
      : null;
    const myApp =
      activeApp ||
      db.applications.find((a) => a.userId === realActor.id && a.diumumkan && a.statusKelulusan === 'Lulus');

    if (!myApp || !myApp.diumumkan || myApp.statusKelulusan !== 'Lulus') {
      throw new Error('Hanya asisten yang dinyatakan Lulus pada periode aktif yang berhak memilih jadwal.');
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
        c.asisten.some((a) => a.id === realActor.id) &&
        c.hari === target.hari &&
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
    if (db.pengesahan.status === 'Disahkan') {
      throw new Error('Jadwal sudah disahkan dan tidak dapat diubah.');
    }
    const target = db.classes.find((c) => c.id === classId);
    if (!target) throw new Error('Kelas tidak ditemukan.');
    if (!target.asisten.some((a) => a.id === realActor.id)) {
      throw new Error('Anda tidak terdaftar di kelas tersebut.');
    }
    target.asisten = target.asisten.filter((a) => a.id !== realActor.id);
    pushAudit(db, realActor, 'Batal Jadwal', `${target.mataKuliah} Kelas ${target.kelas}`, 'Dibatalkan');
    writeLocalDb(db);
  },

  /* ---------------- KEPALA LAB: APPROVAL & HONORARIUM (FR-10, FR-11) ---------------- */
  async approveSchedules(actor) {
    if (IS_REMOTE_API) {
      const res = await http.post('/approvals/approve');
      return res?.data ?? res;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'pengesahan:manage');
    if (db.pengesahan.status === 'Disahkan') {
      throw new Error('Daftar asisten sudah disahkan sebelumnya.');
    }
    if (db.classes.length === 0) throw new Error('Belum ada jadwal praktikum tersedia.');
    const underMin = db.classes.filter((c) => c.asisten.length < c.minAsisten);
    if (underMin.length > 0) {
      throw new Error(`${underMin.length} kelas belum memenuhi kuota minimal asisten.`);
    }
    const prevStatus = db.pengesahan.status;
    db.pengesahan = {
      status: 'Disahkan',
      tanggal: new Date().toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }),
      catatanRevisi: '',
      disahkanOleh: realActor.nama,
    };
    pushAudit(db, realActor, 'Pengesahan Daftar', prevStatus, 'Disahkan');
    pushNotification(
      db,
      null,
      'mahasiswa',
      'Jadwal Disahkan',
      'Daftar penempatan asisten resmi disahkan Kepala Lab.'
    );
    pushNotification(
      db,
      null,
      'koordinator',
      'Jadwal Disahkan',
      'Kepala Lab telah mengesahkan jadwal praktikum.'
    );
    writeLocalDb(db);
    return db.pengesahan;
  },

  async reviseSchedules(catatan, actor) {
    const clean = sanitizeText(catatan, 240);
    if (!clean) throw new Error('Catatan revisi wajib diisi.');

    if (IS_REMOTE_API) {
      const res = await http.post('/approvals/revise', { catatan: clean });
      return res?.data ?? res;
    }
    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'pengesahan:manage');
    if (db.pengesahan.status === 'Disahkan') {
      throw new Error('Jadwal yang sudah disahkan tidak dapat dikembalikan untuk revisi.');
    }
    if (db.classes.length === 0) {
      throw new Error('Belum ada jadwal praktikum untuk direvisi.');
    }
    const prevStatus = db.pengesahan.status;
    db.pengesahan = {
      status: 'Perlu Revisi',
      tanggal: null,
      catatanRevisi: clean,
      disahkanOleh: null,
    };
    pushAudit(db, realActor, 'Revisi Daftar', prevStatus, `Perlu Revisi: ${clean}`);
    pushNotification(db, null, 'mahasiswa', 'Revisi Jadwal', clean);
    pushNotification(db, null, 'koordinator', 'Revisi Jadwal', clean);
    writeLocalDb(db);
    return db.pengesahan;
  },

  async updateHonorariumConfig({ tarifPerJam, pertemuanPerSemester }, actor) {
    const numTarif = Number(tarifPerJam);
    const numPert = Number(pertemuanPerSemester);
    if (!Number.isFinite(numTarif) || numTarif < 1 || numTarif > 10_000_000) {
      throw new Error('Tarif honorarium harus antara Rp 1 hingga Rp 10.000.000.');
    }
    if (!Number.isFinite(numPert) || numPert < 1 || numPert > 32) {
      throw new Error('Jumlah pertemuan harus antara 1 hingga 32.');
    }
    const cleanTarif = Math.round(numTarif);
    const cleanPert = Math.round(numPert);

    if (IS_REMOTE_API) {
      const res = await http.put('/honorarium/tariff', {
        tarifPerJam: cleanTarif,
        pertemuanPerSemester: cleanPert,
      });
      return res?.data ?? res;
    }

    const db = await getDb();
    const realActor = resolveActor(db, actor);
    assertPerm(realActor, 'honorarium:manage');
    if (db.pengesahan.status !== 'Disahkan') {
      throw new Error('Sahkan daftar asisten terlebih dahulu sebelum mengatur honorarium.');
    }
    const prev = db.honorariumConfig;
    db.honorariumConfig = {
      tarifPerJam: cleanTarif,
      pertemuanPerSemester: cleanPert,
    };
    pushAudit(
      db,
      realActor,
      'Ubah Tarif Honor',
      `Rp ${prev.tarifPerJam} (${prev.pertemuanPerSemester}x)`,
      `Rp ${cleanTarif} (${cleanPert}x)`
    );
    writeLocalDb(db);
    return db.honorariumConfig;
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
};
