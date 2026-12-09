import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Calendar, ChevronDown, Lock, Trash2 } from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import {
  StatusBadge,
  QuotaProgressBar,
  EmptyState,
  ConfirmModal,
  AlertPopupModal,
  RevisionBadge,
} from '../../components/UI';
import { normalizeCourseKeyClient } from '../../components/CourseDocsModal';
import {
  useApp,
  HARI_OPTIONS,
  isTimeOverlap,
  sameSessionDay,
  formatTimeDisplay,
} from '../../context/AppContext';
import {
  computeStudentSemester,
  formatIsoDateId,
  getSessionTimeState,
} from '../../utils/security';

export default function PemilihanJadwalPage({ role = 'mahasiswa' }) {
  const {
    currentUser,
    activePeriod,
    semesters,
    activeSemester,
    selectedSemester,
    applicants,
    allApplicants,
    mySchedules: personalKuliah,
    isCurrentUserAslab,
    classes,
    courseApprovals,
    pengesahan,
    selectTeachingClass,
    cancelTeachingClass,
  } = useApp();

  const approvedCourseKeys = new Set(
    (courseApprovals || [])
      .filter((a) => a.status === 'Disetujui')
      .map((a) => a.courseKey)
  );

  const isKoordinator = role === 'koordinator';
  const semesterView = isKoordinator ? selectedSemester : activeSemester;

  const [alert, setAlert] = useState('');
  const [dayFilter, setDayFilter] = useState('Semua');
  const [busyId, setBusyId] = useState('');
  const [confirmConflict, setConfirmConflict] = useState(null); // { cls, detail }
  const [nowTick, setNowTick] = useState(() => Date.now());
  const busyRef = useRef(false);
  const scrollTimerRef = useRef(null);
  const alertRef = useRef(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => {
      window.clearInterval(timer);
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    };
  }, []);

  const myApp = !isKoordinator
    ? (activePeriod
        ? applicants.find((a) => a.userId === currentUser?.id && a.periodeId === activePeriod.id)
        : null) ||
      allApplicants.find((a) => a.userId === currentUser?.id) ||
      null
    : null;

  // Option A: Koordinator always eligible; Mahasiswa eligible if isCurrentUserAslab (direct admin-created OR ever passed OR)
  const canPickSchedule = isKoordinator || isCurrentUserAslab;

  // Prefer live personal class schedule (user_schedules); fallback to period application snapshot
  const activeKuliahList =
    Array.isArray(personalKuliah) && personalKuliah.length > 0
      ? personalKuliah
      : myApp?.jadwalKuliah || [];

  const myTeachingClasses = classes.filter((c) =>
    (c.asisten || []).some((a) => a.id === currentUser?.id)
  );
  const totalSks = myTeachingClasses.reduce((sum, c) => {
    const mine = (c.asisten || []).find((a) => a.id === currentUser?.id);
    const eff = mine?.sksAktual != null ? Number(mine.sksAktual) : Number(c.sks) || 2;
    return sum + eff;
  }, 0);
  const myStudentSemester = computeStudentSemester(currentUser?.nimNip, semesterView?.nama);

  const getRowTiming = (cls) => {
    if (cls.isCompleted) {
      return { hasStarted: true, sessionStatus: 'Selesai' };
    }
    const local = getSessionTimeState(
      cls.tanggal,
      cls.jamMulai,
      cls.jamSelesai,
      false,
      new Date(nowTick)
    );
    if (cls.hasEnded || local.hasEnded) {
      return { hasStarted: true, sessionStatus: 'Menunggu Konfirmasi' };
    }
    if (cls.hasStarted || local.hasStarted) {
      return { hasStarted: true, sessionStatus: 'Berlangsung' };
    }
    return { hasStarted: false, sessionStatus: 'Terjadwal' };
  };

  const dayCounts = classes.reduce((map, cls) => {
    map.set(cls.hari, (map.get(cls.hari) || 0) + 1);
    return map;
  }, new Map());
  const extraDays = Array.from(dayCounts.keys()).filter((h) => !HARI_OPTIONS.includes(h));
  const dayOptions = [...HARI_OPTIONS, ...extraDays];
  const activeDay = dayFilter === 'Semua' || dayOptions.includes(dayFilter) ? dayFilter : 'Semua';
  const visibleClasses =
    activeDay === 'Semua' ? classes : classes.filter((c) => c.hari === activeDay);

  const getClassConflict = (cls) => {
    if ((cls.asisten || []).some((a) => a.id === currentUser?.id)) {
      return { status: 'Sudah dipilih', detail: '', overridable: false };
    }
    // Cohort rule: student semester (derived from 2-digit NIM prefix) must be strictly above course semester
    if (
      cls.semesterMatkul != null &&
      myStudentSemester !== null &&
      myStudentSemester <= cls.semesterMatkul
    ) {
      return {
        status: 'Smt tidak sesuai',
        detail: `Matkul Smt ${cls.semesterMatkul} (Anda di Smt ${myStudentSemester})`,
        overridable: false,
      };
    }
    // Check teaching-vs-teaching FIRST (always hard-blocked to prevent double honorarium)
    const teachHit = myTeachingClasses.find(
      (s) =>
        sameSessionDay(s, cls) &&
        isTimeOverlap(s.jamMulai, s.jamSelesai, cls.jamMulai, cls.jamSelesai)
    );
    if (teachHit) {
      const dtLabel = teachHit.tanggal ? ` · ${formatIsoDateId(teachHit.tanggal)}` : '';
      return {
        status: 'Bentrok jadwal',
        detail: `Bentrok mengajar ${teachHit.mataKuliah} ${teachHit.kelas}${dtLabel}`,
        overridable: false,
      };
    }
    // Personal class schedule overlap requires 1-click confirmation
    const kuliahHits = activeKuliahList.filter(
      (jk) =>
        jk.hari === cls.hari &&
        isTimeOverlap(jk.jamMulai, jk.jamSelesai, cls.jamMulai, cls.jamSelesai)
    );
    if (kuliahHits.length > 0) {
      const label = kuliahHits
        .map((k) => `${k.mataKuliah} (${formatTimeDisplay(k.jamMulai, k.jamSelesai)})`)
        .join(', ');
      return {
        status: 'Bentrok kuliah',
        detail: `Bentrok kuliah: ${label}`,
        overridable: true,
      };
    }
    return { status: 'Tersedia', detail: '', overridable: false };
  };

  const scrollAlert = () => {
    if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = window.setTimeout(() => {
      alertRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      scrollTimerRef.current = null;
    }, 30);
  };

  const handleSelect = async (cls, conflictInfo) => {
    if (busyRef.current || busyId) return;
    if (conflictInfo?.overridable) {
      setConfirmConflict({ cls, detail: conflictInfo.detail });
      return;
    }
    busyRef.current = true;
    setBusyId(cls.id);
    setAlert('');
    try {
      const res = await selectTeachingClass(cls.id);
      if (!res.ok) {
        if (res.code === 'OVERRIDE_REASON_REQUIRED') {
          setConfirmConflict({ cls, detail: res.error });
          return;
        }
        setAlert(res.error);
        scrollAlert();
      }
    } finally {
      busyRef.current = false;
      setBusyId('');
    }
  };

  const handleConfirmConflict = async () => {
    if (!confirmConflict || busyRef.current || busyId) return;
    const target = confirmConflict;
    busyRef.current = true;
    setBusyId(target.cls.id);
    setAlert('');
    try {
      const res = await selectTeachingClass(target.cls.id, true);
      setConfirmConflict(null);
      if (!res.ok) {
        setAlert(res.error);
        scrollAlert();
      }
    } finally {
      busyRef.current = false;
      setBusyId('');
    }
  };

  const handleCancel = async (classId) => {
    if (busyRef.current || busyId) return;
    busyRef.current = true;
    setBusyId(classId);
    setAlert('');
    try {
      await cancelTeachingClass(classId);
    } finally {
      busyRef.current = false;
      setBusyId('');
    }
  };

  if (!canPickSchedule) {
    return (
      <DashboardLayout role={role} title="Jadwal Mengajar">
        <EmptyState
          title="Belum berhak memilih jadwal"
          description="Terbuka setelah lulus seleksi atau diaktifkan sebagai asisten."
        />
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout
      role={role}
      title="Jadwal Mengajar"
      subtitle={
        !(isKoordinator && semesters.length > 1) && semesterView?.nama
          ? `Semester ${semesterView.nama}`
          : undefined
      }
      switcherMode={isKoordinator ? 'semester' : 'none'}
      headerRight={
        isKoordinator && pengesahan.status === 'Perlu Revisi' && pengesahan.catatanRevisi ? (
          <RevisionBadge note={pengesahan.catatanRevisi} periodName={semesterView?.nama} />
        ) : null
      }
    >
      <div className="space-y-5">
        {pengesahan.status === 'Disahkan' && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-success-fg)]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>
              Jadwal semester ini sudah disetujui Kepala Lab{pengesahan.tanggal ? ` (${pengesahan.tanggal})` : ''} dan terkunci.
            </span>
          </div>
        )}

        {alert && (
          <div
            ref={alertRef}
            role="alert"
            className="flex items-center gap-2.5 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-danger-fg)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words">{alert}</span>
          </div>
        )}

        {classes.length === 0 ? (
          <EmptyState
            title="Belum ada jadwal praktikum"
            description={
              isKoordinator
                ? 'Tambahkan pertemuan praktikum terlebih dahulu di menu Jadwal Praktikum.'
                : 'Menunggu Koordinator Lab menambahkan jadwal praktikum.'
            }
            action={
              isKoordinator ? (
                <Link to="/koordinator/praktikum" className="btn-primary">
                  Buka Jadwal Praktikum
                </Link>
              ) : null
            }
          />
        ) : (
          <>
            <div className="flex items-center justify-between gap-3">
              <div className="relative w-full sm:inline-flex sm:w-auto sm:max-w-[280px]">
                <Calendar
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                  aria-hidden="true"
                />
                <select
                  aria-label="Filter hari praktikum"
                  value={activeDay}
                  onChange={(e) => setDayFilter(e.target.value)}
                  className="input-field w-full cursor-pointer appearance-none pl-9 pr-9 font-medium sm:w-auto sm:min-w-[216px] sm:max-w-full"
                >
                  <option value="Semua">Semua Hari ({classes.length})</option>
                  {dayOptions.map((d) => {
                    const count = dayCounts.get(d) || 0;
                    return (
                      <option key={d} value={d}>
                        {count > 0 ? `${d} (${count})` : d}
                      </option>
                    );
                  })}
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                  aria-hidden="true"
                />
              </div>
            </div>

            <div className="grid gap-5 xl:grid-cols-[1.55fr_0.85fr] xl:items-start">
              <div className="min-w-0 space-y-3">
                {/* Desktop Table */}
                <section className="card hidden overflow-x-auto lg:block">
                  <div className="min-w-[680px]">
                    <div className="table-head grid grid-cols-[minmax(170px,1.4fr)_minmax(52px,0.45fr)_minmax(136px,1fr)_minmax(116px,0.9fr)_108px] items-center gap-3 px-6 py-3">
                      <span>Mata Kuliah</span>
                      <span className="text-center">Kelas</span>
                      <span>Waktu</span>
                      <span>Asisten</span>
                      <span className="text-right">Aksi</span>
                    </div>
                    <div className="divide-y divide-[var(--border-default)]">
                      {visibleClasses.length === 0 ? (
                        <div className="flex flex-col items-center justify-center gap-2 px-5 py-10 text-center">
                          <p className="text-xs text-[var(--ink-secondary)]">
                            Tidak ada kelas praktikum pada hari {activeDay}.
                          </p>
                          <button
                            type="button"
                            onClick={() => setDayFilter('Semua')}
                            className="focus-ring rounded-lg px-2.5 py-1 text-xs font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-soft)]"
                          >
                            Tampilkan semua hari
                          </button>
                        </div>
                      ) : (
                        visibleClasses.map((cls) => {
                        const info = getClassConflict(cls);
                        const { status, detail, overridable } = info;
                        const isPicked = status === 'Sudah dipilih';
                        const isCohortBlock = status === 'Smt tidak sesuai';
                        const isHardBlock = status === 'Bentrok jadwal' || isCohortBlock;
                        const assistantList = cls.asisten || [];
                        const { hasStarted, sessionStatus } = getRowTiming(cls);
                        const isFull =
                          cls.maxAsisten != null && assistantList.length >= cls.maxAsisten;
                        const isSelfLocked = hasStarted;
                        const metaText = [
                          `${cls.sks || 2} SKS`,
                          cls.semesterMatkul ? `Smt ${cls.semesterMatkul}` : '',
                          cls.lokasi || '',
                        ]
                          .filter(Boolean)
                          .join(' · ');
                        const courseApproved = approvedCourseKeys.has(
                          normalizeCourseKeyClient(cls.kodeMk, cls.mataKuliah)
                        );
                        const disabled =
                          pengesahan.status === 'Disahkan' ||
                          courseApproved ||
                          Boolean(busyId) ||
                          isPicked ||
                          isHardBlock ||
                          isSelfLocked ||
                          isFull;
                        const btnTitle = isPicked
                          ? undefined
                          : courseApproved
                          ? 'Mata kuliah ini sudah disetujui Kepala Lab'
                          : cls.isCompleted
                          ? 'Pertemuan sudah dikonfirmasi selesai'
                          : isSelfLocked
                          ? isKoordinator
                            ? 'Sudah dimulai — ubah lewat Jadwal Praktikum → Kelola Asisten'
                            : 'Pendaftaran mandiri ditutup karena praktikum sudah dimulai'
                          : isFull
                          ? `Kuota maksimal (${cls.maxAsisten} orang) sudah penuh`
                          : overridable
                          ? 'Tetap ambil meski bentrok kuliah'
                          : detail || undefined;
                        return (
                          <div
                            key={cls.id}
                            className="grid grid-cols-[minmax(170px,1.4fr)_minmax(52px,0.45fr)_minmax(136px,1fr)_minmax(116px,0.9fr)_108px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
                          >
                            <div className="min-w-0 leading-tight">
                              <div className="flex min-w-0 flex-nowrap items-center gap-1.5">
                                <p
                                  title={cls.mataKuliah}
                                  className="min-w-0 truncate text-[13px] font-semibold text-[var(--ink-primary)]"
                                >
                                  {cls.mataKuliah}
                                </p>
                                {detail && !isSelfLocked && (
                                  <span
                                    title={detail}
                                    aria-label={detail}
                                    className={`inline-flex shrink-0 ${
                                      overridable
                                        ? 'text-[var(--status-warn-fg)]'
                                        : 'text-[var(--status-danger-fg)]'
                                    }`}
                                  >
                                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                                  </span>
                                )}
                                {sessionStatus !== 'Terjadwal' && (
                                  <StatusBadge
                                    status={sessionStatus}
                                    title={
                                      sessionStatus === 'Selesai'
                                        ? 'Sudah dikonfirmasi selesai oleh Koordinator Lab'
                                        : sessionStatus === 'Berlangsung'
                                        ? 'Sedang berlangsung (WIB) — pilihan mandiri terkunci'
                                        : 'Jam selesai sudah lewat — menunggu konfirmasi Koordinator Lab'
                                    }
                                  />
                                )}
                              </div>
                              <p
                                title={metaText}
                                className="tabular mt-0.5 truncate text-[11px] text-[var(--ink-muted)]"
                              >
                                {metaText}
                              </p>
                            </div>
                            <div className="flex justify-center">
                              <span className="tabular inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-xs font-bold text-[var(--ink-primary)]">
                                {cls.kelas}
                              </span>
                            </div>
                            <div className="min-w-0 leading-tight">
                              <p className="tabular truncate text-xs font-semibold text-[var(--ink-primary)]">
                                {cls.tanggal ? formatIsoDateId(cls.tanggal) : cls.hari}
                              </p>
                              <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                                {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}
                              </p>
                            </div>
                            <QuotaProgressBar
                              count={assistantList.length}
                              min={cls.minAsisten}
                              max={cls.maxAsisten}
                            />
                            <div className="flex justify-end">
                              <button
                                type="button"
                                onClick={() => handleSelect(cls, info)}
                                disabled={disabled}
                                title={btnTitle}
                                className={
                                  isPicked || isHardBlock || isSelfLocked || isFull
                                    ? 'btn-action w-full'
                                    : overridable
                                    ? 'btn-warn-sm w-full'
                                    : 'btn-primary-sm w-full'
                                }
                              >
                                {busyId === cls.id
                                  ? '…'
                                  : isPicked
                                  ? 'Terpilih'
                                  : cls.isCompleted
                                  ? 'Selesai'
                                  : isSelfLocked
                                  ? 'Ditutup'
                                  : isCohortBlock
                                  ? 'Smt <'
                                  : isHardBlock
                                  ? 'Bentrok'
                                  : isFull
                                  ? 'Penuh'
                                  : overridable
                                  ? 'Tetap Ambil'
                                  : 'Pilih'}
                              </button>
                            </div>
                          </div>
                        );
                        })
                      )}
                    </div>
                  </div>
                </section>

                {/* Mobile & Tablet Cards */}
                <section className="space-y-3 lg:hidden">
                  {visibleClasses.length === 0 ? (
                    <div className="card flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
                      <p className="text-xs text-[var(--ink-secondary)]">
                        Tidak ada kelas praktikum pada hari {activeDay}.
                      </p>
                      <button
                        type="button"
                        onClick={() => setDayFilter('Semua')}
                        className="focus-ring rounded-lg px-2.5 py-1 text-xs font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-soft)]"
                      >
                        Tampilkan semua hari
                      </button>
                    </div>
                  ) : (
                    visibleClasses.map((cls) => {
                    const info = getClassConflict(cls);
                    const { status, detail, overridable } = info;
                    const isPicked = status === 'Sudah dipilih';
                    const isCohortBlock = status === 'Smt tidak sesuai';
                    const isHardBlock = status === 'Bentrok jadwal' || isCohortBlock;
                    const assistantList = cls.asisten || [];
                    const { hasStarted, sessionStatus } = getRowTiming(cls);
                    const isFull =
                      cls.maxAsisten != null && assistantList.length >= cls.maxAsisten;
                    const isSelfLocked = hasStarted;
                    return (
                      <div key={cls.id} className="card space-y-3 p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-[var(--ink-primary)]">
                              {cls.mataKuliah}
                            </p>
                            <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                              Kelas {cls.kelas} · {cls.sks || 2} SKS
                              {cls.semesterMatkul ? ` · Smt ${cls.semesterMatkul}` : ''}
                              {cls.lokasi ? ` · ${cls.lokasi}` : ''}
                            </p>
                          </div>
                          {sessionStatus !== 'Terjadwal' && (
                            <StatusBadge status={sessionStatus} />
                          )}
                        </div>
                        {detail && !isSelfLocked && (
                          <p
                            className={`flex items-start gap-1.5 text-[11px] font-medium ${
                              overridable
                                ? 'text-[var(--status-warn-fg)]'
                                : 'text-[var(--status-danger-fg)]'
                            }`}
                          >
                            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                            <span className="min-w-0 break-words">{detail}</span>
                          </p>
                        )}
                        <span className="tabular inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-secondary)]">
                          <Calendar className="h-3.5 w-3.5 shrink-0" />
                          {cls.tanggal ? formatIsoDateId(cls.tanggal) : cls.hari} ·{' '}
                          {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}
                        </span>
                        <QuotaProgressBar
                          count={assistantList.length}
                          min={cls.minAsisten}
                          max={cls.maxAsisten}
                        />
                        <button
                          type="button"
                          onClick={() => handleSelect(cls, info)}
                          disabled={
                            pengesahan.status === 'Disahkan' ||
                            approvedCourseKeys.has(
                              normalizeCourseKeyClient(cls.kodeMk, cls.mataKuliah)
                            ) ||
                            Boolean(busyId) ||
                            isPicked ||
                            isHardBlock ||
                            isSelfLocked ||
                            isFull
                          }
                          className={
                            isPicked || isHardBlock || isSelfLocked || isFull
                              ? 'btn-action w-full'
                              : overridable
                              ? 'btn-warn w-full'
                              : 'btn-primary w-full'
                          }
                        >
                          {busyId === cls.id
                            ? 'Memproses…'
                            : isPicked
                            ? 'Sudah Dipilih'
                            : cls.isCompleted
                            ? 'Selesai'
                            : isSelfLocked
                            ? 'Sudah Dimulai'
                            : isCohortBlock
                            ? 'Semester Belum Memenuhi'
                            : isHardBlock
                            ? 'Bentrok Mengajar'
                            : isFull
                            ? 'Kuota Penuh'
                            : overridable
                            ? 'Tetap Ambil'
                            : 'Pilih Jadwal'}
                        </button>
                      </div>
                    );
                    })
                  )}
                </section>
              </div>

              {/* Jadwal Saya Summary */}
              <aside className="card flex flex-col justify-between p-5 sm:p-6 xl:sticky xl:top-6">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-[var(--ink-primary)]">Jadwal Saya</h2>
                    <span className="chip-blue tabular">
                      {myTeachingClasses.length} pertemuan
                    </span>
                  </div>

                  <div className="mt-4 space-y-2.5">
                    {myTeachingClasses.length === 0 ? (
                      <p className="rounded-xl bg-[var(--bg-canvas)] py-8 text-center text-xs text-[var(--ink-secondary)]">
                        Belum ada jadwal dipilih.
                      </p>
                    ) : (
                      myTeachingClasses.map((cls) => {
                        const mine = (cls.asisten || []).find((a) => a.id === currentUser?.id);
                        const clsSks = cls.sks || 2;
                        const effSks = mine?.sksAktual != null ? mine.sksAktual : clsSks;
                        const { hasStarted } = getRowTiming(cls);
                        const cancelDisabled =
                          pengesahan.status === 'Disahkan' ||
                          approvedCourseKeys.has(
                            normalizeCourseKeyClient(cls.kodeMk, cls.mataKuliah)
                          ) ||
                          Boolean(busyId) ||
                          hasStarted;
                        return (
                          <div
                            key={cls.id}
                            className="flex items-start justify-between gap-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p
                                  title={`${cls.mataKuliah} · Kelas ${cls.kelas}`}
                                  className="truncate text-xs font-bold text-[var(--ink-primary)]"
                                >
                                  {cls.mataKuliah} · {cls.kelas}
                                </p>
                                <span
                                  className={`tabular rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                                    mine?.isCustomSks
                                      ? 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]'
                                      : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
                                  }`}
                                >
                                  {mine?.isCustomSks ? `${effSks}/${clsSks}` : effSks} SKS
                                </span>
                              </div>
                              <p
                                title={`${cls.tanggal ? formatIsoDateId(cls.tanggal) : cls.hari}, ${formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}${cls.lokasi ? ` · ${cls.lokasi}` : ''}`}
                                className="tabular mt-0.5 truncate text-[11px] text-[var(--ink-secondary)]"
                              >
                                {cls.tanggal ? formatIsoDateId(cls.tanggal) : cls.hari},{' '}
                                {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)} · {cls.lokasi}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCancel(cls.id)}
                              disabled={cancelDisabled}
                              title={
                                hasStarted
                                  ? isKoordinator
                                    ? 'Sudah dimulai/selesai — ubah lewat Jadwal Praktikum → Kelola Asisten'
                                    : 'Sudah dimulai/selesai — hubungi Koordinator Lab jika butuh backup'
                                  : undefined
                              }
                              className="focus-ring inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)] disabled:cursor-not-allowed disabled:opacity-35"
                              aria-label={`Batalkan ${cls.mataKuliah}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-[var(--border-default)] pt-4">
                  <span className="text-xs font-medium text-[var(--ink-secondary)]">
                    Total Beban
                  </span>
                  <span className="tabular text-sm font-bold text-[var(--ink-primary)]">
                    {myTeachingClasses.length} pertemuan · {totalSks} SKS
                  </span>
                </div>
              </aside>
            </div>
          </>
        )}
      </div>

      {/* Konfirmasi 1 klik saat bentrok kuliah */}
      <ConfirmModal
        open={Boolean(confirmConflict)}
        onClose={() => setConfirmConflict(null)}
        onConfirm={handleConfirmConflict}
        title="Bentrok Jadwal Kuliah"
        message={
          confirmConflict
            ? `${confirmConflict.cls.mataKuliah} Kelas ${confirmConflict.cls.kelas} (${
                confirmConflict.cls.tanggal
                  ? formatIsoDateId(confirmConflict.cls.tanggal)
                  : confirmConflict.cls.hari
              }, ${formatTimeDisplay(
                confirmConflict.cls.jamMulai,
                confirmConflict.cls.jamSelesai
              )}) — ${confirmConflict.detail}. Tetap ambil jadwal ini?`
            : ''
        }
        confirmLabel="Tetap Ambil"
        tone="primary"
      />

      <AlertPopupModal
        open={Boolean(alert)}
        onClose={() => setAlert('')}
        title="Tidak Dapat Mengambil Jadwal"
        message={alert}
        tone="danger"
      />
    </DashboardLayout>
  );
}
