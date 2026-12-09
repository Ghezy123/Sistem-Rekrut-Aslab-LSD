import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, timeToMinutes, isTimeOverlap, sameSessionDay } from '../services/api';
import { setUnauthorizedHandler } from '../services/httpClient';
import { VALID_DAYS } from '../utils/security';

const AppContext = createContext(null);

export const HARI_OPTIONS = VALID_DAYS;
export { timeToMinutes, isTimeOverlap, sameSessionDay };

export function formatTimeDisplay(start, end) {
  const fmt = (v) => (v ? v.replace(':', '.') : '');
  return `${fmt(start)}–${fmt(end)}`;
}

export function durationHours(start, end) {
  const diff = timeToMinutes(end) - timeToMinutes(start);
  if (Number.isNaN(diff) || diff <= 0) return 0;
  return diff / 60;
}

export function formatHours(value) {
  const num = Number(value) || 0;
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(num);
}

const EMPTY_APPROVAL = {
  status: 'Menunggu Pengesahan',
  tanggal: null,
  catatanRevisi: '',
  disahkanOleh: null,
};

const LOGIN_GUARD_KEY = 'rekrutaslab_login_guard';
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_MS = 30_000;

const REGISTER_GUARD_KEY = 'rekrutaslab_register_guard';
const MAX_REGISTER_PER_MIN = 3;
const REGISTER_WINDOW_MS = 60_000;

function getRegisterRateLimitError() {
  try {
    const raw = window.sessionStorage.getItem(REGISTER_GUARD_KEY);
    const now = Date.now();
    const list = raw ? JSON.parse(raw) : [];
    const recent = Array.isArray(list)
      ? list.filter((ts) => Number.isFinite(ts) && ts <= now && now - ts < REGISTER_WINDOW_MS)
      : [];
    if (recent.length >= MAX_REGISTER_PER_MIN) {
      const oldest = Math.min(...recent);
      const waitSecs = Math.max(1, Math.ceil((REGISTER_WINDOW_MS - (now - oldest)) / 1000));
      return `Terlalu banyak percobaan pendaftaran. Coba ${waitSecs} detik lagi.`;
    }
    return '';
  } catch {
    return '';
  }
}

function recordRegisterAttempt() {
  try {
    const raw = window.sessionStorage.getItem(REGISTER_GUARD_KEY);
    const now = Date.now();
    const list = raw ? JSON.parse(raw) : [];
    const recent = Array.isArray(list)
      ? list.filter((ts) => Number.isFinite(ts) && ts <= now && now - ts < REGISTER_WINDOW_MS)
      : [];
    recent.push(now);
    window.sessionStorage.setItem(REGISTER_GUARD_KEY, JSON.stringify(recent));
  } catch {
    // Ignore storage restriction
  }
}

function readLoginGuard() {
  try {
    const raw = window.sessionStorage.getItem(LOGIN_GUARD_KEY);
    if (!raw) return { attempts: 0, lockoutUntil: 0 };
    const parsed = JSON.parse(raw);
    const now = Date.now();
    const lockoutUntil = Number(parsed?.lockoutUntil) || 0;
    if (lockoutUntil > now && lockoutUntil <= now + LOCKOUT_MS + 1000) {
      return { attempts: 0, lockoutUntil };
    }
    const attempts = Math.max(0, Math.min(MAX_LOGIN_ATTEMPTS, Number(parsed?.attempts) || 0));
    return { attempts, lockoutUntil: 0 };
  } catch {
    return { attempts: 0, lockoutUntil: 0 };
  }
}

function writeLoginGuard(guard) {
  try {
    if (!guard.attempts && !guard.lockoutUntil) {
      window.sessionStorage.removeItem(LOGIN_GUARD_KEY);
    } else {
      window.sessionStorage.setItem(LOGIN_GUARD_KEY, JSON.stringify(guard));
    }
  } catch {
    // Ignore storage restriction
  }
}

export function AppProvider({ children }) {
  const [initializing, setInitializing] = useState(true);
  const [loading, setLoading] = useState(false);
  const [syncError, setSyncError] = useState('');

  const [currentUser, setCurrentUser] = useState(null);
  const [publicPeriod, setPublicPeriod] = useState(null);
  const [publicPeriodError, setPublicPeriodError] = useState('');
  const [users, setUsers] = useState([]);
  const [periods, setPeriods] = useState([]);
  const [selectedPeriodId, setSelectedPeriodIdState] = useState('');
  const [semesters, setSemesters] = useState([]);
  const [selectedSemesterId, setSelectedSemesterIdState] = useState('');
  const [classes, setClasses] = useState([]);
  const [applicants, setApplicants] = useState([]);
  const [allApplicants, setAllApplicants] = useState([]);
  const [mySchedules, setMySchedules] = useState([]);
  const [mySchedulesMeta, setMySchedulesMeta] = useState({ updatedAt: null, changeReason: '' });
  const [upgradingSchedules, setUpgradingSchedules] = useState([]);
  const [interviewers, setInterviewers] = useState([]);
  const [criteria, setCriteria] = useState([]);
  const [courseDocuments, setCourseDocuments] = useState([]);
  const [courseApprovals, setCourseApprovals] = useState([]);
  const [pengesahan, setPengesahan] = useState(EMPTY_APPROVAL);
  const [honorariumConfig, setHonorariumConfig] = useState({
    tarifPerSks: 50000,
    tarifPerPertemuan: 50000,
    tarifPerJam: 50000,
    pertemuanPerSemester: 1,
  });
  const [hasilDiumumkan, setHasilDiumumkan] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [toast, setToast] = useState(null);

  const toastTimerRef = useRef(null);
  const workspaceReqIdRef = useRef(0);
  const currentUserRef = useRef(null);
  const selectedPeriodIdRef = useRef('');
  const selectedSemesterIdRef = useRef('');
  const lastPublicFetchRef = useRef(0);
  const gradeSeqRef = useRef(new Map());
  const markingNotifRef = useRef(false);
  currentUserRef.current = currentUser;
  selectedPeriodIdRef.current = selectedPeriodId;
  selectedSemesterIdRef.current = selectedSemesterId;

  const showToast = useCallback((message, type = 'success') => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    const id = Date.now() + Math.random();
    setToast({ id, message, type });
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
      toastTimerRef.current = null;
    }, 3400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const clearWorkspace = useCallback(() => {
    workspaceReqIdRef.current += 1;
    setUsers([]);
    setPeriods([]);
    setSelectedPeriodIdState('');
    selectedPeriodIdRef.current = '';
    setSemesters([]);
    setSelectedSemesterIdState('');
    selectedSemesterIdRef.current = '';
    setClasses([]);
    setApplicants([]);
    setAllApplicants([]);
    setMySchedules([]);
    setMySchedulesMeta({ updatedAt: null, changeReason: '' });
    setUpgradingSchedules([]);
    setInterviewers([]);
    setCriteria([]);
    setCourseDocuments([]);
    setCourseApprovals([]);
    setPengesahan(EMPTY_APPROVAL);
    setHonorariumConfig({
      tarifPerSks: 50000,
      tarifPerPertemuan: 50000,
      tarifPerJam: 50000,
      pertemuanPerSemester: 1,
    });
    setHasilDiumumkan(false);
    setNotifications([]);
    setAuditLogs([]);
    setSyncError('');
    setLoading(false);
  }, []);

  const refreshWorkspace = useCallback(async (actorOverride, periodOverride, semesterOverride) => {
    const actor = actorOverride ?? currentUserRef.current;
    if (!actor) return;
    const periodToLoad =
      periodOverride !== undefined ? periodOverride : selectedPeriodIdRef.current;
    const semesterToLoad =
      semesterOverride !== undefined ? semesterOverride : selectedSemesterIdRef.current;
    const reqId = ++workspaceReqIdRef.current;
    setLoading(true);
    setSyncError('');
    try {
      const state = await api.fetchWorkspaceState(actor, periodToLoad, semesterToLoad);
      if (reqId !== workspaceReqIdRef.current) return;
      setUsers(state.users);
      setPeriods(state.periods);
      setSelectedPeriodIdState(state.resolvedPeriodId || '');
      selectedPeriodIdRef.current = state.resolvedPeriodId || '';
      setSemesters(state.semesters || []);
      setSelectedSemesterIdState(state.resolvedSemesterId || '');
      selectedSemesterIdRef.current = state.resolvedSemesterId || '';
      setClasses(state.classes);
      setApplicants(state.applications);
      setAllApplicants(state.allApplications || []);
      setMySchedules(state.mySchedules || []);
      setMySchedulesMeta(state.mySchedulesMeta || { updatedAt: null, changeReason: '' });
      setUpgradingSchedules(state.upgradingSchedules || []);
      setInterviewers(state.interviewers || []);
      setCriteria(state.criteria || []);
      setCourseDocuments(state.courseDocuments || []);
      setCourseApprovals(state.courseApprovals || []);
      setPengesahan(state.pengesahan);
      setHonorariumConfig(state.honorariumConfig);
      setHasilDiumumkan(state.hasilDiumumkan);
      setNotifications(state.notifications);
      setAuditLogs(state.auditLogs);
    } catch (err) {
      if (reqId !== workspaceReqIdRef.current) return;
      setSyncError(err?.message || 'Gagal memuat data.');
    } finally {
      if (reqId === workspaceReqIdRef.current) {
        setLoading(false);
      }
    }
  }, []);

  const selectPeriod = useCallback(
    async (periodeId) => {
      await refreshWorkspace(undefined, periodeId, undefined);
    },
    [refreshWorkspace]
  );

  const selectSemester = useCallback(
    async (semesterId) => {
      await refreshWorkspace(undefined, undefined, semesterId);
    },
    [refreshWorkspace]
  );

  // Register 401 unauthorized auto-logout handler (deduplicated across parallel requests)
  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (!currentUserRef.current) return;
      currentUserRef.current = null;
      setCurrentUser(null);
      clearWorkspace();
      showToast('Sesi login berakhir. Silakan masuk kembali.', 'warning');
    });
    return () => setUnauthorizedHandler(null);
  }, [clearWorkspace, showToast]);

  const refreshPublicPeriod = useCallback(async (force = false) => {
    const now = Date.now();
    if (!force && lastPublicFetchRef.current && now - lastPublicFetchRef.current < 5000) {
      return;
    }
    try {
      const p = await api.getPublicOpenPeriod();
      lastPublicFetchRef.current = Date.now();
      setPublicPeriod(p);
      setPublicPeriodError('');
    } catch (err) {
      // Preserve last known publicPeriod on transient network errors instead of unmounting active form
      setPublicPeriodError(err?.message || 'Gagal memuat info periode pendaftaran.');
    }
  }, []);

  // Bootstrap session & public Open Recruitment info on mount
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [sessionUser, pubResult] = await Promise.all([
          api.getSession().catch(() => null),
          api
            .getPublicOpenPeriod()
            .then((data) => ({ ok: true, data }))
            .catch((err) => ({ ok: false, error: err?.message || 'Gagal memuat info periode.' })),
        ]);
        if (!active) return;
        if (pubResult.ok) {
          lastPublicFetchRef.current = Date.now();
          setPublicPeriod(pubResult.data);
          setPublicPeriodError('');
        } else {
          setPublicPeriodError(pubResult.error);
        }
        if (sessionUser) {
          currentUserRef.current = sessionUser;
          await refreshWorkspace(sessionUser, '', '');
          if (active) setCurrentUser(sessionUser);
        }
      } catch {
        // Prevent unhandled rejection during initial bootstrap
      } finally {
        if (active) setInitializing(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshWorkspace]);

  const activePeriod =
    periods.find((p) => p.status === 'Dibuka' && !p.isFinalized) ||
    periods.find((p) => !p.isFinalized) ||
    periods[0] ||
    null;
  const selectedPeriod = periods.find((p) => p.id === selectedPeriodId) || activePeriod;

  const activeSemester = semesters.find((s) => !s.isApproved) || semesters[0] || null;
  const selectedSemester = semesters.find((s) => s.id === selectedSemesterId) || activeSemester;
  const unreadNotifCount = notifications.filter((n) => !n.read).length;
  const isCurrentUserAslab = Boolean(
    currentUser &&
      (currentUser.role === 'koordinator' ||
        currentUser.isAslab ||
        (currentUser.role === 'mahasiswa' &&
          allApplicants.some(
            (a) =>
              a.statusBerkas === 'Terverifikasi' &&
              a.diumumkan &&
              a.statusKelulusan === 'Lulus'
          )))
  );

  const login = async ({ identifier, password }) => {
    const guard = readLoginGuard();
    const now = Date.now();
    if (guard.lockoutUntil > now) {
      const secs = Math.ceil((guard.lockoutUntil - now) / 1000);
      return { ok: false, error: `Terlalu banyak percobaan. Coba ${secs} detik lagi.` };
    }
    try {
      const user = await api.login({ identifier, password });
      writeLoginGuard({ attempts: 0, lockoutUntil: 0 });
      currentUserRef.current = user;
      selectedPeriodIdRef.current = '';
      selectedSemesterIdRef.current = '';
      // Pre-load workspace BEFORE setting currentUser so target page doesn't flash empty state
      await refreshWorkspace(user, '', '');
      setCurrentUser(user);
      return { ok: true, user };
    } catch (err) {
      // Only increment local brute-force counter on genuine 401 invalid credentials
      if (err?.status === 401) {
        const next = guard.attempts + 1;
        if (next >= MAX_LOGIN_ATTEMPTS) {
          writeLoginGuard({ attempts: 0, lockoutUntil: Date.now() + LOCKOUT_MS });
          return { ok: false, error: 'Terkunci 30 detik setelah 5× gagal login.' };
        }
        writeLoginGuard({ attempts: next, lockoutUntil: 0 });
      }
      return { ok: false, error: err?.message || 'Kredensial tidak valid.' };
    }
  };

  const logout = async () => {
    try {
      await api.logout();
    } finally {
      currentUserRef.current = null;
      setCurrentUser(null);
      clearWorkspace();
      refreshPublicPeriod(true);
    }
  };

  const submitPublicRegistration = async (payload) => {
    const rateErr = getRegisterRateLimitError();
    if (rateErr) return { ok: false, error: rateErr };
    try {
      const receipt = await api.submitPublicRegistration(payload);
      recordRegisterAttempt();
      showToast('Pendaftaran terkirim. Menunggu aktivasi Admin.');
      return { ok: true, receipt };
    } catch (err) {
      // Only burn rate-limit quota if request actually hit server (not client validation/network offline)
      if (typeof err?.status === 'number' && err.status >= 400 && err.status !== 408) {
        recordRegisterAttempt();
      }
      return { ok: false, error: err?.message || 'Gagal mengirim pendaftaran.' };
    }
  };

  const updateProfile = async (payload) => {
    try {
      const updated = await api.updateProfile(payload);
      currentUserRef.current = updated;
      setCurrentUser(updated);
      await refreshWorkspace(updated);
      showToast('Profil diperbarui.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };

  const uploadAvatar = async (blobOrFile) => {
    try {
      const updated = await api.uploadAvatar(blobOrFile);
      currentUserRef.current = updated;
      setCurrentUser(updated);
      await refreshWorkspace(updated);
      showToast('Foto profil diperbarui.');
      return { ok: true, data: updated };
    } catch (err) {
      const msg = err?.message || 'Gagal mengunggah foto profil.';
      showToast(msg, 'error');
      return { ok: false, error: msg };
    }
  };

  const deleteAvatar = async () => {
    try {
      const updated = await api.deleteAvatar();
      currentUserRef.current = updated;
      setCurrentUser(updated);
      await refreshWorkspace(updated);
      showToast('Foto profil dihapus.');
      return { ok: true, data: updated };
    } catch (err) {
      const msg = err?.message || 'Gagal menghapus foto profil.';
      showToast(msg, 'error');
      return { ok: false, error: msg };
    }
  };

  const saveMySchedules = async (payload) => {
    try {
      const res = await api.saveMySchedules(payload);
      await refreshWorkspace();
      showToast(
        res?.conflicts?.length > 0
          ? 'Jadwal kuliah disimpan & bentrok dilaporkan ke Koordinator.'
          : 'Jadwal kuliah berhasil diperbarui.'
      );
      return { ok: true, data: res };
    } catch (err) {
      return {
        ok: false,
        error: err?.message || 'Gagal menyimpan jadwal kuliah.',
        code: err?.code || null,
        details: err?.details || null,
      };
    }
  };

  /* ---------------- ADMIN: USERS ---------------- */
  const addUser = async (data) => {
    try {
      await api.createUser(data, currentUser);
      await refreshWorkspace();
      showToast('Akun ditambahkan.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };

  const updateUser = async (id, data) => {
    try {
      const updated = await api.updateUser(id, data, currentUser);
      if (id === currentUser?.id && updated) {
        setCurrentUser(updated);
        await refreshWorkspace(updated);
      } else {
        await refreshWorkspace();
      }
      showToast('Akun diperbarui.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };

  const resetUserPassword = async (id, newPassword) => {
    try {
      await api.resetUserPassword(id, newPassword, currentUser);
      await refreshWorkspace();
      showToast('Password berhasil direset.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };

  const deleteUser = async (id) => {
    try {
      await api.deleteUser(id, currentUser);
      await refreshWorkspace();
      showToast('Akun dihapus.');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  const approvePendingUser = async (id) => {
    try {
      await api.approvePendingUser(id, currentUser);
      await refreshWorkspace();
      showToast('Akun pendaftar diaktifkan.');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  const rejectPendingUser = async (id) => {
    try {
      await api.rejectPendingUser(id, currentUser);
      await refreshWorkspace();
      showToast('Pendaftar ditolak & data dibersihkan.', 'warning');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  const deactivateUser = async (id) => {
    try {
      await api.deactivateUser(id, currentUser);
      await refreshWorkspace();
      showToast('Akun dinonaktifkan. Riwayat periode yang disahkan tetap aman.', 'warning');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  const reactivateUser = async (id) => {
    try {
      await api.reactivateUser(id, currentUser);
      await refreshWorkspace();
      showToast('Akun berhasil diaktifkan kembali.');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  /* ---------------- KOORDINATOR: MASTER DATA ---------------- */
  const savePeriod = async (data) => {
    try {
      const saved = await api.savePeriod(data, currentUser);
      // Automatically switch view to newly created or freshly opened period
      const nextPeriodId =
        !data?.id || saved?.status === 'Dibuka' ? saved?.id : selectedPeriodIdRef.current;
      await refreshWorkspace(undefined, nextPeriodId || '');
      refreshPublicPeriod(true);
      showToast('Periode disimpan.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || 'Gagal menyimpan periode.' };
    }
  };

  const deletePeriod = async (id) => {
    try {
      await api.deletePeriod(id, currentUser);
      const nextPeriodId = selectedPeriodIdRef.current === id ? '' : selectedPeriodIdRef.current;
      await refreshWorkspace(undefined, nextPeriodId);
      refreshPublicPeriod(true);
      showToast('Periode dihapus.');
      return { ok: true };
    } catch (err) {
      const msg = err?.message || 'Gagal menghapus periode.';
      showToast(msg, 'error');
      return { ok: false, error: msg };
    }
  };

  const extendPeriod = async (id, payload) => {
    try {
      await api.extendPeriod(id, payload, currentUser);
      await refreshWorkspace(undefined, id, undefined);
      refreshPublicPeriod(true);
      showToast(`Periode OR diperpanjang hingga ${payload.tanggalTutup}.`);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || 'Gagal memperpanjang periode OR.' };
    }
  };

  const finalizePeriod = async (id) => {
    try {
      const res = await api.finalizePeriod(id, currentUser);
      await refreshWorkspace(undefined, id, undefined);
      refreshPublicPeriod(true);
      const pending = Number(res?.pendingCount) || 0;
      showToast(
        pending > 0
          ? `Periode OR selesai & terkunci. Admin diberi tahu soal ${pending} akun Pending tersisa.`
          : 'Periode OR ditandai selesai dan terkunci.'
      );
      return { ok: true, data: res };
    } catch (err) {
      const msg = err?.message || 'Gagal menyelesaikan periode OR.';
      showToast(msg, 'error');
      return { ok: false, error: msg };
    }
  };

  const saveSemester = async (data) => {
    try {
      const saved = await api.saveSemester(data, currentUser);
      const nextSemesterId = !data?.id ? saved?.id : selectedSemesterIdRef.current;
      await refreshWorkspace(undefined, undefined, nextSemesterId || '');
      showToast(data?.id ? 'Semester diperbarui.' : 'Semester baru dibuat.');
      return { ok: true, data: saved };
    } catch (err) {
      return { ok: false, error: err?.message || 'Gagal menyimpan semester.' };
    }
  };

  const deleteSemester = async (id) => {
    try {
      await api.deleteSemester(id, currentUser);
      const nextSemesterId =
        selectedSemesterIdRef.current === id ? '' : selectedSemesterIdRef.current;
      await refreshWorkspace(undefined, undefined, nextSemesterId);
      showToast('Semester dihapus.');
      return { ok: true };
    } catch (err) {
      const msg = err?.message || 'Gagal menghapus semester.';
      showToast(msg, 'error');
      return { ok: false, error: msg };
    }
  };

  const saveClass = async (data) => {
    try {
      await api.saveClass(data, currentUser, selectedSemesterIdRef.current);
      await refreshWorkspace();
      showToast(data.id ? 'Jadwal praktikum diperbarui.' : 'Jadwal praktikum ditambahkan.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };

  const deleteClass = async (id) => {
    try {
      await api.deleteClass(id, currentUser);
      await refreshWorkspace();
      showToast('Jadwal praktikum dihapus.');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  const setClassCompleted = async (classId, completed) => {
    try {
      const updated = await api.setClassCompleted(classId, completed, currentUserRef.current);
      if (updated?.id) {
        setClasses((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      }
      await refreshWorkspace();
      showToast(completed ? 'Pertemuan ditandai selesai.' : 'Status selesai dibuka kembali.');
      return { ok: true, data: updated };
    } catch (err) {
      const msg = err?.message || 'Gagal memperbarui status pertemuan.';
      showToast(msg, 'error');
      return { ok: false, error: msg };
    }
  };

  const updateClassAssistantSks = async (classId, userId, sksAktual) => {
    try {
      const updated = await api.updateClassAssistantSks(
        classId,
        userId,
        sksAktual,
        currentUserRef.current
      );
      if (updated?.id) {
        setClasses((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      }
      await refreshWorkspace();
      showToast('SKS asisten diperbarui.');
      return { ok: true, data: updated };
    } catch (err) {
      const msg = err?.message || 'Gagal memperbarui SKS asisten.';
      showToast(msg, 'error');
      return { ok: false, error: msg };
    }
  };

  /* ---------------- APPLICATIONS & REAL PDF FILES ---------------- */
  const submitPendaftaran = async (payload) => {
    try {
      await api.submitApplication(payload, currentUser);
      await refreshWorkspace();
      showToast('Pendaftaran terkirim.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };

  const loadPdfBlob = useCallback(async (applicationId, docType, fileMeta) => {
    return api.fetchApplicationPdfBlob(applicationId, docType, fileMeta, currentUserRef.current);
  }, []);

  const verifyBerkas = async (appId, statusBerkas, catatan = '', feedbackBerkas = undefined) => {
    try {
      await api.verifyApplication(appId, statusBerkas, catatan, currentUser, feedbackBerkas);
      await refreshWorkspace();
      showToast(`Status berkas: ${statusBerkas}.`);
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  const saveApplicationFeedback = async (appId, payload) => {
    try {
      await api.saveApplicationFeedback(appId, payload);
      await refreshWorkspace();
      showToast('Feedback disimpan.');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  const uploadCourseDocument = async (payload) => {
    try {
      await api.uploadCourseDocument(payload);
      await refreshWorkspace();
      showToast('Dokumen praktikum diunggah.');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  const loadCourseDocumentBlob = useCallback(async (docId) => {
    return api.loadCourseDocumentBlob(docId);
  }, []);

  const deleteCourseDocument = async (docId) => {
    try {
      await api.deleteCourseDocument(docId);
      await refreshWorkspace();
      showToast('Dokumen praktikum dihapus.');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  const approveCourse = async (payload) => {
    try {
      await api.approveCourse(payload);
      await refreshWorkspace();
      showToast('Mata kuliah disetujui.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };

  const reviseCourse = async (payload) => {
    try {
      await api.reviseCourse(payload);
      await refreshWorkspace();
      showToast('Catatan revisi dikirim ke Koordinator Lab.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };

  const clearCourseRevision = async (payload) => {
    try {
      await api.clearCourseRevision(payload);
      await refreshWorkspace();
      showToast('Revisi mata kuliah dibatalkan.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };

  const scanKrsFile = useCallback(async (file) => {
    try {
      const schedules = await api.scanKrsFile(file);
      return { ok: true, schedules };
    } catch (err) {
      return { ok: false, error: err?.message || 'Gagal memindai file KRS.' };
    }
  }, []);

  const setInterviewSchedule = async (appId, schedule) => {
    try {
      await api.setInterviewSchedule(appId, schedule, currentUser);
      await refreshWorkspace();
      showToast('Jadwal wawancara disimpan.');
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err?.message || 'Gagal menyimpan jadwal wawancara.',
        code: err?.code || null,
        details: err?.details || null,
      };
    }
  };

  const setInterviewStatus = async (appId, status) => {
    try {
      await api.setInterviewStatus(appId, status, currentUser);
      await refreshWorkspace();
      showToast(status === 'Lolos' ? 'Peserta ditandai lolos wawancara.' : 'Status wawancara dikembalikan ke Dijadwalkan.');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  const previewUpgradingConflicts = useCallback(async (payload) => {
    return api.previewUpgradingConflicts({
      ...payload,
      periodeId: payload?.periodeId || selectedPeriodIdRef.current,
    });
  }, []);

  const saveUpgradingSchedule = async (data) => {
    try {
      await api.saveUpgradingSchedule(data, currentUser, selectedPeriodIdRef.current);
      await refreshWorkspace();
      showToast(data?.id ? 'Jadwal upgrading diperbarui.' : 'Jadwal upgrading diterbitkan.');
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err?.message || 'Gagal menyimpan jadwal upgrading.',
        code: err?.code || null,
        details: err?.details || null,
      };
    }
  };

  const deleteUpgradingSchedule = async (id) => {
    try {
      await api.deleteUpgradingSchedule(id, currentUser);
      await refreshWorkspace();
      showToast('Sesi upgrading dihapus.');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  const setUpgradingSchedule = async (appId, schedule) => {
    try {
      await api.setUpgradingSchedule(appId, schedule, currentUser);
      await refreshWorkspace();
      showToast('Jadwal upgrading disimpan.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };

  const updateWawancaraKonfirmasi = async (appId, konfirmasi) => {
    try {
      await api.confirmInterview(appId, konfirmasi, currentUser);
      await refreshWorkspace();
      showToast(konfirmasi === 'Hadir' ? 'Kehadiran dikonfirmasi.' : 'Permintaan reschedule dikirim.');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  const saveCriteria = async (items) => {
    try {
      const saved = await api.saveCriteria(items, currentUserRef.current, selectedPeriodIdRef.current);
      if (Array.isArray(saved)) setCriteria(saved);
      await refreshWorkspace();
      showToast('Kriteria & bobot SAW disimpan.');
      return { ok: true, data: saved };
    } catch (err) {
      return { ok: false, error: err?.message || 'Gagal menyimpan kriteria.' };
    }
  };

  const updateApplicantGrade = async (appId, updatesOrField, value) => {
    const updates =
      typeof updatesOrField === 'string' ? { [updatesOrField]: value } : updatesOrField;
    const fields = Object.keys(updates || {});
    const seqByField = {};
    const seqByScoreId = {};
    fields.forEach((f) => {
      if (f === 'scores' && updates.scores && typeof updates.scores === 'object') {
        Object.keys(updates.scores).forEach((cid) => {
          const mapKey = `${appId}:score:${cid}`;
          const nextSeq = (gradeSeqRef.current.get(mapKey) || 0) + 1;
          gradeSeqRef.current.set(mapKey, nextSeq);
          seqByScoreId[cid] = nextSeq;
        });
      } else {
        const mapKey = `${appId}:${f}`;
        const nextSeq = (gradeSeqRef.current.get(mapKey) || 0) + 1;
        gradeSeqRef.current.set(mapKey, nextSeq);
        seqByField[f] = nextSeq;
      }
    });

    try {
      const saved = await api.updateGrade(appId, updates, currentUser);
      if (saved) {
        setApplicants((prev) =>
          prev.map((a) => {
            if (a.id !== appId) return a;
            const patch = {};
            fields.forEach((f) => {
              if (f === 'scores') return;
              if (gradeSeqRef.current.get(`${appId}:${f}`) === seqByField[f] && f in saved) {
                patch[f] = saved[f];
              }
            });
            const scoreIds = Object.keys(seqByScoreId);
            if (scoreIds.length > 0 && saved.scores && typeof saved.scores === 'object') {
              const mergedScores = { ...(a.scores && typeof a.scores === 'object' ? a.scores : {}) };
              let touched = false;
              scoreIds.forEach((cid) => {
                if (gradeSeqRef.current.get(`${appId}:score:${cid}`) === seqByScoreId[cid]) {
                  touched = true;
                  if (cid in saved.scores && saved.scores[cid] !== '' && saved.scores[cid] !== null) {
                    mergedScores[cid] = saved.scores[cid];
                  } else {
                    delete mergedScores[cid];
                  }
                }
              });
              if (touched) {
                patch.scores = mergedScores;
                if ('nilaiWawancara' in saved) patch.nilaiWawancara = saved.nilaiWawancara;
                if ('nilaiLatihan' in saved) patch.nilaiLatihan = saved.nilaiLatihan;
                if ('nilaiTB' in saved) patch.nilaiTB = saved.nilaiTB;
              }
            }
            if (
              'statusKelulusan' in patch &&
              gradeSeqRef.current.get(`${appId}:statusKelulusan`) === seqByField.statusKelulusan
            ) {
              patch.diumumkan = saved.diumumkan;
              if ('lastAnnouncedStatus' in saved) patch.lastAnnouncedStatus = saved.lastAnnouncedStatus;
              if ('upgrading' in saved) patch.upgrading = saved.upgrading;
            }
            return Object.keys(patch).length > 0 ? { ...a, ...patch } : a;
          })
        );
      }
      if ('statusKelulusan' in updates) {
        await refreshWorkspace();
      }
      return { ok: true };
    } catch (err) {
      const msg = err?.message || 'Gagal memperbarui nilai.';
      showToast(msg, 'error');
      await refreshWorkspace();
      return { ok: false, error: msg };
    }
  };

  const announceResults = async () => {
    try {
      await api.announceResults(currentUser, selectedPeriodIdRef.current);
      await refreshWorkspace();
      showToast('Hasil seleksi diumumkan.');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  /* ---------------- SCHEDULES ---------------- */
  const selectTeachingClass = async (classId, confirmConflict = false) => {
    try {
      await api.selectSchedule(classId, currentUser, confirmConflict);
      await refreshWorkspace();
      showToast('Jadwal praktikum dipilih.');
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err?.message || 'Gagal memilih jadwal.',
        code: err?.code || null,
        details: err?.details || null,
      };
    }
  };

  const cancelTeachingClass = async (classId) => {
    try {
      await api.cancelSchedule(classId, currentUser);
      await refreshWorkspace();
      showToast('Pilihan jadwal dibatalkan.');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  const getClassCandidates = useCallback(async (classId) => {
    return api.getClassCandidates(classId, currentUserRef.current);
  }, []);

  const assignClassAssistant = async (classId, userId, confirmConflict = false) => {
    try {
      const updated = await api.assignClassAssistant(
        classId,
        userId,
        currentUserRef.current,
        confirmConflict
      );
      if (updated?.id) {
        setClasses((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      }
      await refreshWorkspace();
      showToast('Asisten ditambahkan ke kelas.');
      return { ok: true, data: updated };
    } catch (err) {
      return {
        ok: false,
        error: err?.message || 'Gagal menambahkan asisten.',
        code: err?.code || null,
        details: err?.details || null,
      };
    }
  };

  const removeClassAssistant = async (classId, userId) => {
    try {
      const updated = await api.removeClassAssistant(classId, userId, currentUserRef.current);
      if (updated?.id) {
        setClasses((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      }
      await refreshWorkspace();
      showToast('Asisten dikeluarkan dari kelas.');
      return { ok: true, data: updated };
    } catch (err) {
      const msg = err?.message || 'Gagal mengeluarkan asisten.';
      showToast(msg, 'error');
      return { ok: false, error: msg };
    }
  };

  /* ---------------- APPROVAL & HONORARIUM (PER SEMESTER) ---------------- */
  const approveAllSchedules = async () => {
    try {
      await api.approveSchedules(currentUser, selectedSemesterIdRef.current);
      await refreshWorkspace();
      showToast('Daftar asisten semester resmi disahkan.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || 'Gagal mengesahkan jadwal.' };
    }
  };

  const requestScheduleRevision = async (catatan) => {
    try {
      await api.reviseSchedules(catatan, currentUser, selectedSemesterIdRef.current);
      await refreshWorkspace();
      showToast('Daftar dikembalikan untuk revisi.', 'warning');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };

  const clearScheduleRevision = async () => {
    try {
      await api.clearRevision(currentUser, selectedSemesterIdRef.current);
      await refreshWorkspace();
      showToast('Catatan revisi dibatalkan.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || 'Gagal membatalkan revisi.' };
    }
  };

  const updateTarifHonorarium = async (tarifPerSks) => {
    try {
      await api.updateHonorariumConfig(
        { tarifPerSks },
        currentUser,
        selectedSemesterIdRef.current
      );
      await refreshWorkspace();
      showToast('Tarif honorarium diperbarui.');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  const markNotificationsRead = async () => {
    if (!currentUser || unreadNotifCount === 0 || markingNotifRef.current) return;
    const targetIds = new Set(notifications.filter((n) => !n.read).map((n) => n.id));
    markingNotifRef.current = true;
    try {
      await api.markAllNotificationsRead(currentUser);
      setNotifications((prev) =>
        prev.map((n) => (targetIds.has(n.id) ? { ...n, read: true } : n))
      );
    } catch {
      // Non-fatal UI error
    } finally {
      markingNotifRef.current = false;
    }
  };

  return (
    <AppContext.Provider
      value={{
        isRemoteApi: api.isRemote,
        initializing,
        loading,
        syncError,
        refreshWorkspace,
        currentUser,
        publicPeriod,
        publicPeriodError,
        refreshPublicPeriod,
        users,
        periods,
        activePeriod,
        selectedPeriod,
        selectedPeriodId,
        selectPeriod,
        semesters,
        activeSemester,
        selectedSemester,
        selectedSemesterId,
        selectSemester,
        classes,
        applicants,
        allApplicants,
        mySchedules,
        mySchedulesMeta,
        upgradingSchedules,
        interviewers,
        criteria,
        courseDocuments,
        courseApprovals,
        isCurrentUserAslab,
        hasilDiumumkan,
        pengesahan,
        tarifPerSks:
          honorariumConfig.tarifPerSks ??
          honorariumConfig.tarifPerPertemuan ??
          honorariumConfig.tarifPerJam,
        tarifPerPertemuan:
          honorariumConfig.tarifPerSks ??
          honorariumConfig.tarifPerPertemuan ??
          honorariumConfig.tarifPerJam,
        tarifPerJam:
          honorariumConfig.tarifPerSks ??
          honorariumConfig.tarifPerPertemuan ??
          honorariumConfig.tarifPerJam,
        pertemuanPerSemester: honorariumConfig.pertemuanPerSemester ?? 1,
        notifications,
        unreadNotifCount,
        markNotificationsRead,
        auditLogs,
        toast,
        showToast,
        login,
        logout,
        submitPublicRegistration,
        updateProfile,
        uploadAvatar,
        deleteAvatar,
        saveMySchedules,
        addUser,
        updateUser,
        resetUserPassword,
        deleteUser,
        approvePendingUser,
        rejectPendingUser,
        deactivateUser,
        reactivateUser,
        savePeriod,
        deletePeriod,
        extendPeriod,
        finalizePeriod,
        saveSemester,
        deleteSemester,
        saveClass,
        deleteClass,
        setClassCompleted,
        updateClassAssistantSks,
        submitPendaftaran,
        loadPdfBlob,
        verifyBerkas,
        saveApplicationFeedback,
        uploadCourseDocument,
        loadCourseDocumentBlob,
        deleteCourseDocument,
        approveCourse,
        reviseCourse,
        clearCourseRevision,
        scanKrsFile,
        setInterviewSchedule,
        setInterviewStatus,
        setUpgradingSchedule,
        previewUpgradingConflicts,
        saveUpgradingSchedule,
        deleteUpgradingSchedule,
        updateWawancaraKonfirmasi,
        saveCriteria,
        updateApplicantGrade,
        announceResults,
        selectTeachingClass,
        cancelTeachingClass,
        getClassCandidates,
        assignClassAssistant,
        removeClassAssistant,
        approveAllSchedules,
        requestScheduleRevision,
        clearScheduleRevision,
        updateTarifHonorarium,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
