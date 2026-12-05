import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, timeToMinutes, isTimeOverlap } from '../services/api';
import { setUnauthorizedHandler } from '../services/httpClient';

const AppContext = createContext(null);

export const HARI_OPTIONS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
export { timeToMinutes, isTimeOverlap };

export function formatTimeDisplay(start, end) {
  const fmt = (v) => (v ? v.replace(':', '.') : '');
  return `${fmt(start)}–${fmt(end)}`;
}

export function durationHours(start, end) {
  const diff = timeToMinutes(end) - timeToMinutes(start);
  return diff > 0 ? +(diff / 60).toFixed(1) : 0;
}

const EMPTY_APPROVAL = {
  status: 'Menunggu Pengesahan',
  tanggal: null,
  catatanRevisi: '',
  disahkanOleh: null,
};

export function AppProvider({ children }) {
  const [initializing, setInitializing] = useState(true);
  const [loading, setLoading] = useState(false);
  const [syncError, setSyncError] = useState('');

  const [currentUser, setCurrentUser] = useState(null);
  const [users, setUsers] = useState([]);
  const [periods, setPeriods] = useState([]);
  const [classes, setClasses] = useState([]);
  const [applicants, setApplicants] = useState([]);
  const [pengesahan, setPengesahan] = useState(EMPTY_APPROVAL);
  const [honorariumConfig, setHonorariumConfig] = useState({
    tarifPerJam: 50000,
    pertemuanPerSemester: 16,
  });
  const [hasilDiumumkan, setHasilDiumumkan] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [toast, setToast] = useState(null);

  // Client-side brute-force throttle (OWASP A07)
  const [loginAttempts, setLoginAttempts] = useState(0);
  const [lockoutUntil, setLockoutUntil] = useState(0);

  const showToast = useCallback((message, type = 'success') => {
    setToast({ message, type });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3400);
  }, []);

  const clearWorkspace = useCallback(() => {
    setUsers([]);
    setPeriods([]);
    setClasses([]);
    setApplicants([]);
    setPengesahan(EMPTY_APPROVAL);
    setHasilDiumumkan(false);
    setNotifications([]);
    setAuditLogs([]);
    setSyncError('');
  }, []);

  const refreshWorkspace = useCallback(async (actorOverride) => {
    const actor = actorOverride ?? currentUser;
    if (!actor) return;
    setLoading(true);
    setSyncError('');
    try {
      const state = await api.fetchWorkspaceState(actor);
      setUsers(state.users);
      setPeriods(state.periods);
      setClasses(state.classes);
      setApplicants(state.applications);
      setPengesahan(state.pengesahan);
      setHonorariumConfig(state.honorariumConfig);
      setHasilDiumumkan(state.hasilDiumumkan);
      setNotifications(state.notifications);
      setAuditLogs(state.auditLogs);
    } catch (err) {
      setSyncError(err?.message || 'Gagal memuat data.');
    } finally {
      setLoading(false);
    }
  }, [currentUser]);

  // Register 401 unauthorized auto-logout handler
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setCurrentUser(null);
      clearWorkspace();
      showToast('Sesi login berakhir. Silakan masuk kembali.', 'warning');
    });
    return () => setUnauthorizedHandler(null);
  }, [clearWorkspace, showToast]);

  // Bootstrap session on mount
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const sessionUser = await api.getSession();
        if (!active) return;
        if (sessionUser) {
          setCurrentUser(sessionUser);
          await refreshWorkspace(sessionUser);
        }
      } finally {
        if (active) setInitializing(false);
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activePeriod = periods.find((p) => p.status === 'Dibuka') || periods[0] || null;
  const unreadNotifCount = notifications.filter((n) => !n.read).length;

  const login = async ({ identifier, password }) => {
    const now = Date.now();
    if (lockoutUntil > now) {
      const secs = Math.ceil((lockoutUntil - now) / 1000);
      return { ok: false, error: `Terlalu banyak percobaan. Coba ${secs} detik lagi.` };
    }
    try {
      const user = await api.login({ identifier, password });
      setLoginAttempts(0);
      setLockoutUntil(0);
      setCurrentUser(user);
      await refreshWorkspace(user);
      return { ok: true, user };
    } catch (err) {
      const next = loginAttempts + 1;
      setLoginAttempts(next);
      if (next >= 5) {
        setLockoutUntil(Date.now() + 30_000);
        setLoginAttempts(0);
        return { ok: false, error: 'Terkunci 30 detik setelah 5× gagal login.' };
      }
      return { ok: false, error: err?.message || 'Kredensial tidak valid.' };
    }
  };

  const logout = async () => {
    await api.logout();
    setCurrentUser(null);
    clearWorkspace();
  };

  const updateProfile = async (payload) => {
    try {
      const updated = await api.updateProfile(payload);
      setCurrentUser(updated);
      await refreshWorkspace(updated);
      showToast('Profil diperbarui.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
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
      await api.updateUser(id, data, currentUser);
      await refreshWorkspace();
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

  /* ---------------- KOORDINATOR: MASTER DATA ---------------- */
  const savePeriod = async (data) => {
    try {
      await api.savePeriod(data, currentUser);
      await refreshWorkspace();
      showToast('Periode disimpan.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };

  const deletePeriod = async (id) => {
    try {
      await api.deletePeriod(id, currentUser);
      await refreshWorkspace();
      showToast('Periode dihapus.');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  const saveClass = async (data) => {
    try {
      await api.saveClass(data, currentUser);
      await refreshWorkspace();
      showToast(data.id ? 'Kelas diperbarui.' : 'Kelas ditambahkan.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };

  const deleteClass = async (id) => {
    try {
      await api.deleteClass(id, currentUser);
      await refreshWorkspace();
      showToast('Kelas dihapus.');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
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
    return api.fetchApplicationPdfBlob(applicationId, docType, fileMeta);
  }, []);

  const verifyBerkas = async (appId, statusBerkas, catatan = '') => {
    try {
      await api.verifyApplication(appId, statusBerkas, catatan, currentUser);
      await refreshWorkspace();
      showToast(`Status berkas: ${statusBerkas}.`);
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  const setInterviewSchedule = async (appId, schedule) => {
    try {
      await api.setInterviewSchedule(appId, schedule, currentUser);
      await refreshWorkspace();
      showToast('Jadwal wawancara disimpan.');
      return { ok: true };
    } catch (err) {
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

  const updateApplicantGrade = async (appId, field, value) => {
    try {
      await api.updateGrade(appId, { [field]: value }, currentUser);
      setApplicants((prev) =>
        prev.map((a) => (a.id === appId ? { ...a, [field]: value } : a))
      );
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const announceResults = async () => {
    try {
      await api.announceResults(currentUser);
      await refreshWorkspace();
      showToast('Hasil seleksi diumumkan.');
      return { ok: true };
    } catch (err) {
      showToast(err.message, 'error');
      return { ok: false, error: err.message };
    }
  };

  /* ---------------- SCHEDULES ---------------- */
  const selectTeachingClass = async (classId) => {
    try {
      await api.selectSchedule(classId, currentUser);
      await refreshWorkspace();
      showToast('Jadwal praktikum dipilih.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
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

  /* ---------------- APPROVAL & HONORARIUM ---------------- */
  const approveAllSchedules = async () => {
    try {
      await api.approveSchedules(currentUser);
      await refreshWorkspace();
      showToast('Daftar asisten resmi disahkan.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };

  const requestScheduleRevision = async (catatan) => {
    try {
      await api.reviseSchedules(catatan, currentUser);
      await refreshWorkspace();
      showToast('Daftar dikembalikan untuk revisi.', 'warning');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };

  const updateTarifHonorarium = async (tarifPerJam, pertemuanPerSemester) => {
    try {
      await api.updateHonorariumConfig(
        {
          tarifPerJam,
          pertemuanPerSemester: pertemuanPerSemester ?? honorariumConfig.pertemuanPerSemester,
        },
        currentUser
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
    if (!currentUser || unreadNotifCount === 0) return;
    await api.markAllNotificationsRead(currentUser);
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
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
        users,
        periods,
        activePeriod,
        classes,
        applicants,
        hasilDiumumkan,
        pengesahan,
        tarifPerJam: honorariumConfig.tarifPerJam,
        pertemuanPerSemester: honorariumConfig.pertemuanPerSemester,
        notifications,
        unreadNotifCount,
        markNotificationsRead,
        auditLogs,
        toast,
        showToast,
        login,
        logout,
        updateProfile,
        addUser,
        updateUser,
        resetUserPassword,
        deleteUser,
        savePeriod,
        deletePeriod,
        saveClass,
        deleteClass,
        submitPendaftaran,
        loadPdfBlob,
        verifyBerkas,
        setInterviewSchedule,
        setUpgradingSchedule,
        updateWawancaraKonfirmasi,
        updateApplicantGrade,
        announceResults,
        selectTeachingClass,
        cancelTeachingClass,
        approveAllSchedules,
        requestScheduleRevision,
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
