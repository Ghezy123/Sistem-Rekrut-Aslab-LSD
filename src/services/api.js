/**
 * RekrutAslab API Service Layer (100% Backend-Ready).
 * - If VITE_API_BASE_URL is defined: dispatches real REST API requests via httpClient.
 * - If VITE_API_BASE_URL is empty: executes against persistent browser storage
 *   (localStorage + IndexedDB for authentic binary PDF files).
 */

import { http, IS_REMOTE_API, setAuthToken } from './httpClient';
import { savePdfBlob, getPdfRecord, deletePdfBlob } from './fileStorage';
import {
  hashPassword,
  verifyPassword,
  sanitizeText,
  hasPermission,
} from '../utils/security';

const STORAGE_KEY = 'rekrutaslab_db_v2';
const SESSION_USER_KEY = 'rekrutaslab_session_user_v2';

export function timeToMinutes(t) {
  if (!t || !t.includes(':')) return NaN;
  const [h, m] = t.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return NaN;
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
  if (!u) return null;
  const { passwordHash, salt, ...safe } = u;
  return safe;
}

async function createInitialLocalDb() {
  // Minimal bootstrap accounts (1 per role) so system can be operated immediately before backend exists.
  // No fake PDF files, no fake grades, no fake submitted applications.
  const seedUsers = [
    { id: 'u-admin', nimNip: 'ADM001', nama: 'Administrator Lab', email: 'admin@lsd.ac.id', role: 'admin', salt: 'lsd-adm-1' },
    { id: 'u-koor', nimNip: '198705162015041001', nama: 'Dwi Prasetyo', email: 'koordinator@lsd.ac.id', role: 'koordinator', salt: 'lsd-koor-1' },
    { id: 'u-kalab', nimNip: '197904122008011003', nama: 'Dr. Arief Wibowo, M.Kom.', email: 'kepalalab@lsd.ac.id', role: 'kepala', salt: 'lsd-kalab-1' },
    { id: 'u-mhs', nimNip: '2310511042', nama: 'Nadia Putri Ramadhani', email: 'nadia@student.lsd.ac.id', role: 'mahasiswa', salt: 'lsd-mhs-1' },
  ];
  const users = await Promise.all(
    seedUsers.map(async (u) => ({
      ...u,
      passwordHash: await hashPassword('Aslab2026!', u.salt),
    }))
  );

  const db = {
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
    pengesahan: {
      status: 'Menunggu Pengesahan',
      tanggal: null,
      catatanRevisi: '',
      disahkanOleh: null,
    },
    honorariumConfig: {
      tarifPerJam: 50000,
      pertemuanPerSemester: 16,
    },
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
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLocalDb(db) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
}

async function getDb() {
  const existing = readLocalDbSync();
  if (existing && Array.isArray(existing.users) && existing.users.length > 0) {
    return existing;
  }
  return createInitialLocalDb();
}

function getSessionUserSync() {
  try {
    const raw = window.sessionStorage.getItem(SESSION_USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function setSessionUserSync(user) {
  try {
    if (user) window.sessionStorage.setItem(SESSION_USER_KEY, JSON.stringify(stripCreds(user)));
    else window.sessionStorage.removeItem(SESSION_USER_KEY);
  } catch {
    // Ignore
  }
}

function pushAudit(db, actor, action, oldValue, newValue) {
  db.auditLogs.unshift({
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    time: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
    user: actor?.nama || 'Sistem',
    role: actor?.role || 'system',
    action,
    oldValue: String(oldValue ?? '—'),
    newValue: String(newValue ?? '—'),
  });
  db.auditLogs = db.auditLogs.slice(0, 200);
}

function pushNotification(db, targetUserId, targetRole, title, message) {
  db.notifications.unshift({
    id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    targetUserId: targetUserId || null,
    targetRole: targetRole || null,
    title,
    message,
    read: false,
    createdAt: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
  });
  db.notifications = db.notifications.slice(0, 100);
}

function assertPerm(actor, perm) {
  if (!hasPermission(actor, perm)) {
    throw new Error('Akses ditolak untuk peran Anda.');
  }
}

export const api = {
  isRemote: IS_REMOTE_API,

  /* ---------------- AUTH ---------------- */
  async getSession() {
    if (IS_REMOTE_API) {
      try {
        const res = await http.get('/auth/me');
        return res?.data ?? res;
      } catch {
        return null;
      }
    }
    await getDb();
    return getSessionUserSync();
  },

  async login({ identifier, password }) {
    if (IS_REMOTE_API) {
      const res = await http.post('/auth/login', { identifier, password });
      const payload = res?.data ?? res;
      if (payload?.token) setAuthToken(payload.token);
      return payload?.user ?? payload;
    }

    const db = await getDb();
    const clean = sanitizeText(identifier, 100).toLowerCase();
    const user = db.users.find(
      (u) => u.email.toLowerCase() === clean || u.nimNip.toLowerCase() === clean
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
        await http.post('/auth/logout');
      } finally {
        setAuthToken('');
      }
      return;
    }
    setSessionUserSync(null);
  },

  async updateProfile({ nama, email, currentPassword, newPassword }) {
    if (IS_REMOTE_API) {
      const res = await http.patch('/auth/profile', {
        nama,
        email,
        currentPassword,
        newPassword,
      });
      return res?.data ?? res;
    }

    const db = await getDb();
    const session = getSessionUserSync();
    if (!session) throw new Error('Belum login.');
    const idx = db.users.findIndex((u) => u.id === session.id);
    if (idx === -1) throw new Error('Akun tidak ditemukan.');

    const cleanNama = sanitizeText(nama, 80);
    const cleanEmail = sanitizeText(email, 100).toLowerCase();
    const dupEmail = db.users.some((u) => u.id !== session.id && u.email.toLowerCase() === cleanEmail);
    if (dupEmail) throw new Error('Email sudah digunakan akun lain.');

    const user = { ...db.users[idx], nama: cleanNama, email: cleanEmail };

    if (newPassword) {
      const validOld = await verifyPassword(currentPassword || '', user.passwordHash, user.salt);
      if (!validOld) throw new Error('Kata sandi saat ini salah.');
      user.passwordHash = await hashPassword(newPassword, user.salt);
      pushAudit(db, session, 'Ubah Password', user.nimNip, 'Hash diperbarui');
    }

    db.users[idx] = user;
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
          http.get('/approvals/current').catch(() => ({
            status: 'Menunggu Pengesahan',
            tanggal: null,
            catatanRevisi: '',
          })),
          actor.role === 'kepala'
            ? http.get('/honorarium/config').catch(() => ({ tarifPerJam: 50000, pertemuanPerSemester: 16 }))
            : Promise.resolve({ tarifPerJam: 50000, pertemuanPerSemester: 16 }),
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
        applications: appsArr,
        pengesahan: unwrap(approval) || { status: 'Menunggu Pengesahan', tanggal: null, catatanRevisi: '' },
        honorariumConfig: unwrap(honor) || { tarifPerJam: 50000, pertemuanPerSemester: 16 },
        hasilDiumumkan: appsArr.some((a) => a.diumumkan),
        notifications: unwrap(notifications) || [],
        auditLogs: unwrap(auditLogs) || [],
      };
    }

    const db = await getDb();
    return {
      users: actor?.role === 'admin' ? db.users.map(stripCreds) : [],
      periods: db.periods,
      classes: db.classes,
      applications:
        actor?.role === 'mahasiswa'
          ? db.applications.filter((a) => a.userId === actor.id)
          : db.applications,
      pengesahan: db.pengesahan,
      honorariumConfig: db.honorariumConfig,
      hasilDiumumkan: db.hasilDiumumkan,
      notifications: db.notifications.filter(
        (n) =>
          (n.targetUserId && n.targetUserId === actor?.id) ||
          (n.targetRole && n.targetRole === actor?.role)
      ),
      auditLogs: ['admin', 'kepala'].includes(actor?.role) ? db.auditLogs : [],
    };
  },

  /* ---------------- ADMIN: USERS (FR-01A) ---------------- */
  async createUser(data, actor) {
    if (IS_REMOTE_API) {
      const res = await http.post('/users', data);
      return res?.data ?? res;
    }
    assertPerm(actor, 'users:manage');
    const db = await getDb();
    const cleanNim = sanitizeText(data.nimNip, 24);
    const cleanNama = sanitizeText(data.nama, 80);
    const cleanEmail = sanitizeText(data.email, 100).toLowerCase();

    if (db.users.some((u) => u.nimNip.toLowerCase() === cleanNim.toLowerCase() || u.email.toLowerCase() === cleanEmail)) {
      throw new Error('NIM/NIP atau email sudah terdaftar.');
    }
    const salt = `lsd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const user = {
      id: `u-${Date.now()}`,
      nimNip: cleanNim,
      nama: cleanNama,
      email: cleanEmail,
      role: data.role,
      salt,
      passwordHash: await hashPassword(data.password, salt),
    };
    db.users.unshift(user);
    pushAudit(db, actor, 'Tambah Akun', '—', `${cleanNama} (${data.role})`);
    writeLocalDb(db);
    return stripCreds(user);
  },

  async updateUser(id, data, actor) {
    if (IS_REMOTE_API) {
      const res = await http.patch(`/users/${id}`, data);
      return res?.data ?? res;
    }
    assertPerm(actor, 'users:manage');
    const db = await getDb();
    const idx = db.users.findIndex((u) => u.id === id);
    if (idx === -1) throw new Error('Akun tidak ditemukan.');
    const prev = db.users[idx];
    const cleanNim = sanitizeText(data.nimNip, 24);
    const cleanNama = sanitizeText(data.nama, 80);
    const cleanEmail = sanitizeText(data.email, 100).toLowerCase();

    const dup = db.users.some(
      (u) =>
        u.id !== id &&
        (u.nimNip.toLowerCase() === cleanNim.toLowerCase() || u.email.toLowerCase() === cleanEmail)
    );
    if (dup) throw new Error('NIM/NIP atau email sudah dipakai akun lain.');

    db.users[idx] = { ...prev, nimNip: cleanNim, nama: cleanNama, email: cleanEmail, role: data.role };
    pushAudit(db, actor, 'Edit Akun', `${prev.nama} (${prev.role})`, `${cleanNama} (${data.role})`);
    writeLocalDb(db);
    return stripCreds(db.users[idx]);
  },

  async resetUserPassword(id, newPassword, actor) {
    if (IS_REMOTE_API) {
      await http.post(`/users/${id}/reset-password`, { newPassword });
      return;
    }
    assertPerm(actor, 'users:manage');
    const db = await getDb();
    const idx = db.users.findIndex((u) => u.id === id);
    if (idx === -1) throw new Error('Akun tidak ditemukan.');
    db.users[idx].passwordHash = await hashPassword(newPassword, db.users[idx].salt);
    pushAudit(db, actor, 'Reset Password', db.users[idx].nama, 'Hash password diperbarui');
    writeLocalDb(db);
  },

  async deleteUser(id, actor) {
    if (IS_REMOTE_API) {
      await http.delete(`/users/${id}`);
      return;
    }
    assertPerm(actor, 'users:manage');
    if (id === actor.id) throw new Error('Tidak dapat menghapus akun sendiri.');
    const db = await getDb();
    const target = db.users.find((u) => u.id === id);
    if (!target) throw new Error('Akun tidak ditemukan.');
    db.users = db.users.filter((u) => u.id !== id);
    pushAudit(db, actor, 'Hapus Akun', `${target.nama} (${target.role})`, 'Dihapus');
    writeLocalDb(db);
  },

  /* ---------------- KOORDINATOR: PERIODS (FR-13) ---------------- */
  async savePeriod(data, actor) {
    if (IS_REMOTE_API) {
      const res = data.id
        ? await http.patch(`/periods/${data.id}`, data)
        : await http.post('/periods', data);
      return res?.data ?? res;
    }
    assertPerm(actor, 'master:manage');
    const db = await getDb();
    const clean = {
      nama: sanitizeText(data.nama, 60),
      label: sanitizeText(data.label || `Rekrutmen Asisten ${data.nama}`, 90),
      tanggalMulai: data.tanggalMulai,
      tanggalTutup: data.tanggalTutup,
      status: data.status,
    };
    if (clean.tanggalMulai && clean.tanggalTutup && clean.tanggalMulai > clean.tanggalTutup) {
      throw new Error('Tanggal tutup harus setelah tanggal mulai.');
    }
    // Only 1 active open period at a time
    if (clean.status === 'Dibuka') {
      db.periods = db.periods.map((p) => (p.id === data.id ? p : { ...p, status: 'Ditutup' }));
    }

    if (data.id) {
      const idx = db.periods.findIndex((p) => p.id === data.id);
      if (idx === -1) throw new Error('Periode tidak ditemukan.');
      const prev = db.periods[idx];
      db.periods[idx] = { ...prev, ...clean };
      pushAudit(db, actor, 'Edit Periode', `${prev.nama} (${prev.status})`, `${clean.nama} (${clean.status})`);
      writeLocalDb(db);
      return db.periods[idx];
    }

    if (db.periods.some((p) => p.nama.toLowerCase() === clean.nama.toLowerCase())) {
      throw new Error('Nama periode sudah ada.');
    }
    const created = { id: `per-${Date.now()}`, ...clean };
    db.periods.unshift(created);
    pushAudit(db, actor, 'Tambah Periode', '—', `${clean.nama} (${clean.status})`);
    writeLocalDb(db);
    return created;
  },

  async deletePeriod(id, actor) {
    if (IS_REMOTE_API) {
      await http.delete(`/periods/${id}`);
      return;
    }
    assertPerm(actor, 'master:manage');
    const db = await getDb();
    const target = db.periods.find((p) => p.id === id);
    db.periods = db.periods.filter((p) => p.id !== id);
    pushAudit(db, actor, 'Hapus Periode', target?.nama || id, 'Dihapus');
    writeLocalDb(db);
  },

  /* ---------------- KOORDINATOR: CLASSES (FR-13) ---------------- */
  async saveClass(data, actor) {
    if (IS_REMOTE_API) {
      const res = data.id
        ? await http.patch(`/classes/${data.id}`, data)
        : await http.post('/classes', data);
      return res?.data ?? res;
    }
    assertPerm(actor, 'master:manage');
    const db = await getDb();
    const clean = {
      kodeMk: sanitizeText(data.kodeMk || '', 16).toUpperCase(),
      mataKuliah: sanitizeText(data.mataKuliah, 80),
      kelas: sanitizeText(data.kelas, 10).toUpperCase(),
      hari: data.hari,
      jamMulai: data.jamMulai,
      jamSelesai: data.jamSelesai,
      lokasi: sanitizeText(data.lokasi || 'Lab System Development', 50),
      minAsisten: Math.max(6, Number(data.minAsisten) || 6),
    };
    if (timeToMinutes(clean.jamMulai) >= timeToMinutes(clean.jamSelesai)) {
      throw new Error('Jam selesai harus lebih besar dari jam mulai.');
    }
    const dup = db.classes.some(
      (c) =>
        c.id !== data.id &&
        c.mataKuliah.toLowerCase() === clean.mataKuliah.toLowerCase() &&
        c.kelas.toLowerCase() === clean.kelas.toLowerCase()
    );
    if (dup) throw new Error('Mata kuliah dan kelas tersebut sudah terdaftar.');

    if (data.id) {
      const idx = db.classes.findIndex((c) => c.id === data.id);
      if (idx === -1) throw new Error('Kelas tidak ditemukan.');
      db.classes[idx] = { ...db.classes[idx], ...clean };
      pushAudit(db, actor, 'Edit Kelas', data.id, `${clean.mataKuliah} ${clean.kelas}`);
      writeLocalDb(db);
      return db.classes[idx];
    }

    const created = { id: `cls-${Date.now()}`, ...clean, asisten: [] };
    db.classes.push(created);
    pushAudit(db, actor, 'Tambah Kelas', '—', `${clean.mataKuliah} ${clean.kelas}`);
    writeLocalDb(db);
    return created;
  },

  async deleteClass(id, actor) {
    if (IS_REMOTE_API) {
      await http.delete(`/classes/${id}`);
      return;
    }
    assertPerm(actor, 'master:manage');
    const db = await getDb();
    const target = db.classes.find((c) => c.id === id);
    db.classes = db.classes.filter((c) => c.id !== id);
    pushAudit(db, actor, 'Hapus Kelas', `${target?.mataKuliah} ${target?.kelas}`, 'Dihapus');
    writeLocalDb(db);
  },

  /* ---------------- MAHASISWA: APPLICATION + REAL PDF UPLOAD (FR-02,03,04,12) ---------------- */
  async submitApplication({ periodeId, jadwalKuliah, cvFileObj, cvMeta, transkripFileObj, transkripMeta }, actor) {
    if (IS_REMOTE_API) {
      const fd = new FormData();
      fd.append('periode_id', periodeId);
      fd.append('jadwal_kuliah', JSON.stringify(jadwalKuliah));
      fd.append('cv', cvFileObj);
      fd.append('transkrip', transkripFileObj);
      const res = await http.post('/applications', fd);
      return res?.data ?? res;
    }

    assertPerm(actor, 'pendaftaran:submit');
    const db = await getDb();
    const period = db.periods.find((p) => p.id === periodeId);
    if (!period || period.status !== 'Dibuka') {
      throw new Error('Periode pendaftaran sedang ditutup.');
    }
    const duplicate = db.applications.some(
      (a) => a.userId === actor.id && a.periodeId === periodeId
    );
    if (duplicate) {
      throw new Error('Anda sudah mendaftar pada periode ini.');
    }
    if (!cvFileObj || !transkripFileObj) {
      throw new Error('File CV dan Transkrip PDF wajib diunggah.');
    }

    const appId = `app-${Date.now()}`;
    const cvBlobId = `${appId}-cv`;
    const trBlobId = `${appId}-transkrip`;

    // Persist authentic binary PDFs to IndexedDB
    await savePdfBlob(cvBlobId, cvFileObj, { name: cvMeta.name, sizeLabel: cvMeta.size });
    await savePdfBlob(trBlobId, transkripFileObj, { name: transkripMeta.name, sizeLabel: transkripMeta.size });

    const created = {
      id: appId,
      userId: actor.id,
      nim: actor.nimNip,
      nama: actor.nama,
      email: actor.email,
      periodeId,
      periodeNama: period.nama,
      statusBerkas: 'Menunggu Verifikasi',
      catatanBerkas: '',
      cvFile: {
        id: cvBlobId,
        name: cvMeta.name,
        size: cvMeta.size,
        mime: 'application/pdf',
        uploadedAt: new Date().toISOString(),
      },
      transkripFile: {
        id: trBlobId,
        name: transkripMeta.name,
        size: transkripMeta.size,
        mime: 'application/pdf',
        uploadedAt: new Date().toISOString(),
      },
      jadwalKuliah: jadwalKuliah.map((j) => ({
        id: j.id,
        mataKuliah: sanitizeText(j.mataKuliah, 80),
        hari: j.hari,
        jamMulai: j.jamMulai,
        jamSelesai: j.jamSelesai,
      })),
      wawancara: null,
      upgrading: null,
      nilaiWawancara: '',
      nilaiLatihan: '',
      nilaiTB: '',
      statusKelulusan: '',
      diumumkan: false,
      tanggalDaftar: new Date().toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }),
    };

    db.applications.unshift(created);
    pushAudit(db, actor, 'Kirim Pendaftaran', '—', `${actor.nama} (${period.nama})`);
    pushNotification(db, null, 'koordinator', 'Pendaftar Baru', `${actor.nama} mengirim berkas pendaftaran.`);
    writeLocalDb(db);
    return created;
  },

  async fetchApplicationPdfBlob(applicationId, docType, fileMeta) {
    if (IS_REMOTE_API) {
      const path = fileMeta?.url || `/applications/${applicationId}/files/${docType}`;
      return http.blob(path);
    }
    const rec = await getPdfRecord(fileMeta?.id);
    if (!rec) throw new Error('File PDF tidak ditemukan di penyimpanan.');
    return rec.blob;
  },

  async deleteApplicationLocalFile(fileId) {
    if (!IS_REMOTE_API && fileId) await deletePdfBlob(fileId);
  },

  /* ---------------- KOORDINATOR: VERIFY & SCHEDULE (FR-06, P2) ---------------- */
  async verifyApplication(appId, statusBerkas, catatanBerkas = '', actor) {
    if (IS_REMOTE_API) {
      const res = await http.patch(`/applications/${appId}/verify`, { statusBerkas, catatanBerkas });
      return res?.data ?? res;
    }
    assertPerm(actor, 'berkas:verify');
    const db = await getDb();
    const idx = db.applications.findIndex((a) => a.id === appId);
    if (idx === -1) throw new Error('Data pendaftar tidak ditemukan.');
    const prev = db.applications[idx];
    db.applications[idx] = {
      ...prev,
      statusBerkas,
      catatanBerkas: sanitizeText(catatanBerkas, 200),
      statusKelulusan: statusBerkas === 'Tidak Lolos' ? 'Tidak Lulus' : prev.statusKelulusan,
    };
    pushAudit(db, actor, 'Verifikasi Berkas', `${prev.nama}: ${prev.statusBerkas}`, statusBerkas);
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
    if (IS_REMOTE_API) {
      const res = await http.patch(`/applications/${appId}/interview-schedule`, schedule);
      return res?.data ?? res;
    }
    assertPerm(actor, 'berkas:verify');
    const db = await getDb();
    const idx = db.applications.findIndex((a) => a.id === appId);
    if (idx === -1) throw new Error('Data pendaftar tidak ditemukan.');
    const app = db.applications[idx];
    app.wawancara = {
      tanggal: sanitizeText(schedule.tanggal, 40),
      jam: sanitizeText(schedule.jam, 30),
      ruang: sanitizeText(schedule.ruang, 50),
      pewawancara: sanitizeText(schedule.pewawancara || 'Tim Seleksi Lab', 60),
      status: schedule.status || 'Dijadwalkan',
      konfirmasi: 'Menunggu',
    };
    pushAudit(db, actor, 'Atur Jadwal Wawancara', app.nama, `${app.wawancara.tanggal} ${app.wawancara.jam}`);
    pushNotification(
      db,
      app.userId,
      null,
      'Jadwal Wawancara',
      `${app.wawancara.tanggal} · ${app.wawancara.jam} (${app.wawancara.ruang})`
    );
    writeLocalDb(db);
    return app;
  },

  async setUpgradingSchedule(appId, schedule, actor) {
    if (IS_REMOTE_API) {
      const res = await http.patch(`/applications/${appId}/upgrading-schedule`, schedule);
      return res?.data ?? res;
    }
    assertPerm(actor, 'berkas:verify');
    const db = await getDb();
    const idx = db.applications.findIndex((a) => a.id === appId);
    if (idx === -1) throw new Error('Data pendaftar tidak ditemukan.');
    const app = db.applications[idx];
    app.upgrading = {
      tanggal: sanitizeText(schedule.tanggal, 40),
      jam: sanitizeText(schedule.jam, 30),
      ruang: sanitizeText(schedule.ruang, 50),
      status: schedule.status || 'Dijadwalkan',
    };
    if (app.wawancara && app.wawancara.status === 'Dijadwalkan') {
      app.wawancara.status = 'Lolos';
    }
    pushAudit(db, actor, 'Atur Jadwal Upgrading', app.nama, `${app.upgrading.tanggal} ${app.upgrading.jam}`);
    pushNotification(
      db,
      app.userId,
      null,
      'Jadwal Upgrading',
      `${app.upgrading.tanggal} · ${app.upgrading.jam} (${app.upgrading.ruang})`
    );
    writeLocalDb(db);
    return app;
  },

  async confirmInterview(appId, konfirmasi, actor) {
    if (IS_REMOTE_API) {
      const res = await http.patch(`/applications/${appId}/interview-confirm`, { konfirmasi });
      return res?.data ?? res;
    }
    assertPerm(actor, 'wawancara:confirm');
    const db = await getDb();
    const idx = db.applications.findIndex((a) => a.id === appId && a.userId === actor.id);
    if (idx === -1 || !db.applications[idx].wawancara) {
      throw new Error('Jadwal wawancara tidak ditemukan.');
    }
    db.applications[idx].wawancara.konfirmasi = konfirmasi;
    pushAudit(db, actor, 'Konfirmasi Wawancara', 'Menunggu', konfirmasi);
    pushNotification(
      db,
      null,
      'koordinator',
      konfirmasi === 'Hadir' ? 'Konfirmasi Wawancara' : 'Permintaan Reschedule',
      `${actor.nama}: ${konfirmasi}.`
    );
    writeLocalDb(db);
    return db.applications[idx];
  },

  /* ---------------- KOORDINATOR: GRADES (FR-07, FR-14) ---------------- */
  async updateGrade(appId, updates, actor) {
    if (IS_REMOTE_API) {
      const res = await http.patch(`/applications/${appId}/grades`, updates);
      return res?.data ?? res;
    }
    assertPerm(actor, 'nilai:manage');
    const db = await getDb();
    const idx = db.applications.findIndex((a) => a.id === appId);
    if (idx === -1) throw new Error('Pendaftar tidak ditemukan.');
    const prev = db.applications[idx];
    const next = { ...prev, ...updates };
    db.applications[idx] = next;
    const keys = Object.keys(updates).join(', ');
    pushAudit(db, actor, `Ubah Nilai (${keys})`, prev.nama, JSON.stringify(updates));
    writeLocalDb(db);
    return next;
  },

  async announceResults(actor) {
    if (IS_REMOTE_API) {
      await http.post('/applications/announce');
      return;
    }
    assertPerm(actor, 'nilai:manage');
    const db = await getDb();
    const ready = db.applications.filter(
      (a) => a.statusBerkas === 'Terverifikasi' && (a.statusKelulusan === 'Lulus' || a.statusKelulusan === 'Tidak Lulus')
    );
    if (ready.length === 0) {
      throw new Error('Belum ada peserta terverifikasi yang memiliki status Lulus/Tidak Lulus.');
    }
    db.applications = db.applications.map((a) => {
      if (a.statusBerkas === 'Terverifikasi' && a.statusKelulusan) {
        pushNotification(
          db,
          a.userId,
          null,
          'Pengumuman Kelulusan',
          `Hasil seleksi Anda: ${a.statusKelulusan}.`
        );
        return {
          ...a,
          diumumkan: true,
          upgrading: a.upgrading
            ? { ...a.upgrading, status: a.statusKelulusan === 'Lulus' ? 'Lolos' : 'Tidak Lolos' }
            : a.upgrading,
        };
      }
      return a;
    });
    db.hasilDiumumkan = true;
    pushAudit(db, actor, 'Umumkan Hasil', 'Draf', `${ready.length} peserta diumumkan`);
    writeLocalDb(db);
  },

  /* ---------------- ASISTEN: SCHEDULE SELECTION (FR-08, FR-09) ---------------- */
  async selectSchedule(classId, actor) {
    if (IS_REMOTE_API) {
      const res = await http.post('/schedules/select', { classId });
      return res?.data ?? res;
    }
    assertPerm(actor, 'jadwal:select');
    const db = await getDb();
    if (db.pengesahan.status === 'Disahkan') {
      throw new Error('Jadwal sudah disahkan Kepala Lab dan terkunci.');
    }
    const target = db.classes.find((c) => c.id === classId);
    if (!target) throw new Error('Kelas tidak ditemukan.');

    const myApp = db.applications.find((a) => a.userId === actor.id && a.diumumkan && a.statusKelulusan === 'Lulus');
    if (!myApp) throw new Error('Hanya asisten yang dinyatakan Lulus yang berhak memilih jadwal.');

    if (target.asisten.some((a) => a.id === actor.id)) {
      throw new Error(`${target.mataKuliah} Kelas ${target.kelas} sudah dipilih.`);
    }

    const kuliahConflict = (myApp.jadwalKuliah || []).find(
      (jk) => jk.hari === target.hari && isTimeOverlap(jk.jamMulai, jk.jamSelesai, target.jamMulai, target.jamSelesai)
    );
    if (kuliahConflict) {
      throw new Error(
        `Bentrok kuliah "${kuliahConflict.mataKuliah}" (${target.hari} ${kuliahConflict.jamMulai}–${kuliahConflict.jamSelesai}).`
      );
    }

    const teachConflict = db.classes.find(
      (c) =>
        c.id !== classId &&
        c.asisten.some((a) => a.id === actor.id) &&
        c.hari === target.hari &&
        isTimeOverlap(c.jamMulai, c.jamSelesai, target.jamMulai, target.jamSelesai)
    );
    if (teachConflict) {
      throw new Error(`Bentrok jadwal mengajar ${teachConflict.mataKuliah} Kelas ${teachConflict.kelas}.`);
    }

    target.asisten.push({ id: actor.id, nim: actor.nimNip, nama: actor.nama });
    pushAudit(db, actor, 'Pilih Jadwal', '—', `${target.mataKuliah} Kelas ${target.kelas}`);
    writeLocalDb(db);
    return target;
  },

  async cancelSchedule(classId, actor) {
    if (IS_REMOTE_API) {
      await http.delete(`/schedules/${classId}`);
      return;
    }
    assertPerm(actor, 'jadwal:select');
    const db = await getDb();
    if (db.pengesahan.status === 'Disahkan') {
      throw new Error('Jadwal sudah disahkan dan tidak dapat diubah.');
    }
    const target = db.classes.find((c) => c.id === classId);
    if (!target) throw new Error('Kelas tidak ditemukan.');
    target.asisten = target.asisten.filter((a) => a.id !== actor.id);
    pushAudit(db, actor, 'Batal Jadwal', `${target.mataKuliah} Kelas ${target.kelas}`, 'Dibatalkan');
    writeLocalDb(db);
  },

  /* ---------------- KEPALA LAB: APPROVAL & HONORARIUM (FR-10, FR-11) ---------------- */
  async approveSchedules(actor) {
    if (IS_REMOTE_API) {
      const res = await http.post('/approvals/approve');
      return res?.data ?? res;
    }
    assertPerm(actor, 'pengesahan:manage');
    const db = await getDb();
    if (db.classes.length === 0) throw new Error('Belum ada jadwal praktikum tersedia.');
    const underMin = db.classes.filter((c) => c.asisten.length < c.minAsisten);
    if (underMin.length > 0) {
      throw new Error(`${underMin.length} kelas masih kurang dari 6 asisten.`);
    }
    db.pengesahan = {
      status: 'Disahkan',
      tanggal: new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }),
      catatanRevisi: '',
      disahkanOleh: actor.nama,
    };
    pushAudit(db, actor, 'Pengesahan Daftar', 'Menunggu Pengesahan', 'Disahkan');
    pushNotification(db, null, 'mahasiswa', 'Jadwal Disahkan', 'Daftar penempatan asisten resmi disahkan Kepala Lab.');
    pushNotification(db, null, 'koordinator', 'Jadwal Disahkan', 'Kepala Lab telah mengesahkan jadwal praktikum.');
    writeLocalDb(db);
    return db.pengesahan;
  },

  async reviseSchedules(catatan, actor) {
    if (IS_REMOTE_API) {
      const res = await http.post('/approvals/revise', { catatan });
      return res?.data ?? res;
    }
    assertPerm(actor, 'pengesahan:manage');
    const db = await getDb();
    const clean = sanitizeText(catatan, 240);
    if (!clean) throw new Error('Catatan revisi wajib diisi.');
    const prevStatus = db.pengesahan.status;
    db.pengesahan = {
      status: 'Perlu Revisi',
      tanggal: null,
      catatanRevisi: clean,
      disahkanOleh: null,
    };
    pushAudit(db, actor, 'Revisi Daftar', prevStatus, `Perlu Revisi: ${clean}`);
    pushNotification(db, null, 'mahasiswa', 'Revisi Jadwal', clean);
    writeLocalDb(db);
    return db.pengesahan;
  },

  async updateHonorariumConfig({ tarifPerJam, pertemuanPerSemester }, actor) {
    if (IS_REMOTE_API) {
      const res = await http.put('/honorarium/tariff', { tarifPerJam, pertemuanPerSemester });
      return res?.data ?? res;
    }
    assertPerm(actor, 'honorarium:manage');
    const db = await getDb();
    const prev = db.honorariumConfig.tarifPerJam;
    db.honorariumConfig = {
      tarifPerJam: Number(tarifPerJam),
      pertemuanPerSemester: Math.max(1, Number(pertemuanPerSemester) || 16),
    };
    pushAudit(db, actor, 'Ubah Tarif Honor', `Rp ${prev}`, `Rp ${db.honorariumConfig.tarifPerJam}`);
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
    db.notifications = db.notifications.map((n) =>
      n.targetUserId === actor.id || n.targetRole === actor.role ? { ...n, read: true } : n
    );
    writeLocalDb(db);
  },
};
