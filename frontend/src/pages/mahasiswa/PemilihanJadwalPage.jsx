import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, Calendar, Lock, Trash2 } from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge, QuotaProgressBar, EmptyState, Modal } from '../../components/UI';
import {
  useApp,
  HARI_OPTIONS,
  isTimeOverlap,
  formatTimeDisplay,
  durationHours,
  formatHours,
} from '../../context/AppContext';

export default function PemilihanJadwalPage({ role = 'mahasiswa' }) {
  const {
    currentUser,
    activePeriod,
    selectedPeriod,
    applicants,
    mySchedules: personalKuliah,
    isCurrentUserAslab,
    classes,
    pengesahan,
    selectTeachingClass,
    cancelTeachingClass,
  } = useApp();

  const isKoordinator = role === 'koordinator';
  const periodView = isKoordinator ? selectedPeriod : activePeriod;

  const [alert, setAlert] = useState('');
  const [dayFilter, setDayFilter] = useState('Semua');
  const [busyId, setBusyId] = useState('');
  const [overrideModal, setOverrideModal] = useState(null); // { cls, detail }
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideErr, setOverrideErr] = useState('');
  const busyRef = useRef(false);
  const scrollTimerRef = useRef(null);
  const alertRef = useRef(null);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    };
  }, []);

  const myApp =
    !isKoordinator && activePeriod
      ? applicants.find((a) => a.userId === currentUser?.id && a.periodeId === activePeriod.id) || null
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
  const totalHoursPerWeek = myTeachingClasses.reduce(
    (sum, c) => sum + durationHours(c.jamMulai, c.jamSelesai),
    0
  );

  const presentDays = new Set(classes.map((c) => c.hari));
  const sortedDays = [
    ...HARI_OPTIONS.filter((h) => presentDays.has(h)),
    ...Array.from(presentDays).filter((h) => !HARI_OPTIONS.includes(h)),
  ];
  const days = ['Semua', ...sortedDays];
  const activeDay = days.includes(dayFilter) ? dayFilter : 'Semua';
  const visibleClasses =
    activeDay === 'Semua' ? classes : classes.filter((c) => c.hari === activeDay);

  const getClassConflict = (cls) => {
    if ((cls.asisten || []).some((a) => a.id === currentUser?.id)) {
      return { status: 'Sudah dipilih', detail: '', overridable: false };
    }
    // Check teaching-vs-teaching FIRST (always hard-blocked to prevent double honorarium)
    const teachHit = myTeachingClasses.find(
      (s) =>
        s.hari === cls.hari &&
        isTimeOverlap(s.jamMulai, s.jamSelesai, cls.jamMulai, cls.jamSelesai)
    );
    if (teachHit) {
      return {
        status: 'Bentrok jadwal',
        detail: `Bentrok mengajar ${teachHit.mataKuliah} ${teachHit.kelas}`,
        overridable: false,
      };
    }
    // Personal class schedule overlap is overridable with mandatory reason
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
      setOverrideReason('');
      setOverrideErr('');
      setOverrideModal({ cls, detail: conflictInfo.detail });
      return;
    }
    busyRef.current = true;
    setBusyId(cls.id);
    setAlert('');
    try {
      const res = await selectTeachingClass(cls.id);
      if (!res.ok) {
        if (res.code === 'OVERRIDE_REASON_REQUIRED') {
          setOverrideReason('');
          setOverrideErr('');
          setOverrideModal({ cls, detail: res.error });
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

  const handleConfirmOverride = async (e) => {
    e.preventDefault();
    if (!overrideModal || busyRef.current || busyId) return;
    const clean = overrideReason.trim();
    if (clean.length < 5) {
      return setOverrideErr('Alasan override minimal 5 karakter.');
    }
    busyRef.current = true;
    setBusyId(overrideModal.cls.id);
    setOverrideErr('');
    try {
      const res = await selectTeachingClass(overrideModal.cls.id, clean);
      if (!res.ok) {
        return setOverrideErr(res.error);
      }
      setOverrideModal(null);
      setOverrideReason('');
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
      <DashboardLayout role={role} title="Jadwal Mengajar" subtitle="Pemilihan kelas praktikum.">
        <EmptyState
          title="Belum berhak memilih jadwal"
          description="Menu ini terbuka setelah Anda dinyatakan Lulus seleksi asisten lab atau diaktifkan sebagai asisten lab."
        />
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout
      role={role}
      title="Jadwal Mengajar"
      subtitle={`${periodView?.nama ? `${periodView.nama} · ` : ''}Bentrok sesama praktikum diblokir; bentrok kuliah bisa diambil dengan alasan.`}
      headerRight={<StatusBadge status={pengesahan.status} showDot />}
    >
      <div className="space-y-5">
        {pengesahan.status === 'Disahkan' && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-success-fg)]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>
              Jadwal praktikum periode ini resmi disahkan
              {pengesahan.tanggal ? ` pada ${pengesahan.tanggal}` : ''} dan tidak dapat diubah.
            </span>
          </div>
        )}

        {pengesahan.status === 'Perlu Revisi' && pengesahan.catatanRevisi && (
          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-warn-fg)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words">Revisi: {pengesahan.catatanRevisi}</span>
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
            title="Belum ada kelas praktikum"
            description={
              isKoordinator
                ? 'Tambahkan kelas praktikum terlebih dahulu di menu Dashboard.'
                : 'Menunggu Koordinator Lab menambahkan jadwal praktikum.'
            }
          />
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {days.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDayFilter(d)}
                  className={`filter-pill ${
                    activeDay === d
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                      : 'border-[var(--border-default)] bg-white text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>

            <div className="grid gap-5 xl:grid-cols-[1.55fr_0.85fr] xl:items-start">
              <div className="min-w-0 space-y-3">
                {/* Desktop Table */}
                <section className="card hidden overflow-x-auto lg:block">
                  <div className="min-w-[590px]">
                    <div className="table-head grid grid-cols-[1.45fr_54px_108px_124px_106px] items-center gap-3 px-4 py-3">
                      <span>Mata Kuliah</span>
                      <span className="text-center">Kelas</span>
                      <span>Waktu</span>
                      <span>Asisten</span>
                      <span className="text-right">Aksi</span>
                    </div>
                    <div className="divide-y divide-[var(--border-default)]">
                      {visibleClasses.map((cls) => {
                        const info = getClassConflict(cls);
                        const { status, detail, overridable } = info;
                        const isPicked = status === 'Sudah dipilih';
                        const isHardBlock = status === 'Bentrok jadwal';
                        const assistantList = cls.asisten || [];
                        const disabled =
                          pengesahan.status === 'Disahkan' ||
                          Boolean(busyId) ||
                          isPicked ||
                          isHardBlock;
                        return (
                          <div
                            key={cls.id}
                            className="grid grid-cols-[1.45fr_54px_108px_124px_106px] items-center gap-3 px-4 py-3.5 transition hover:bg-[var(--bg-canvas)]"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                                {cls.mataKuliah}
                              </p>
                              {cls.lokasi && (
                                <p className="truncate text-[11px] text-[var(--ink-muted)]">
                                  {cls.lokasi}
                                </p>
                              )}
                              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                <StatusBadge status={status} />
                              </div>
                              {detail && (
                                <p
                                  className={`mt-1 truncate text-[11px] font-medium ${
                                    overridable
                                      ? 'text-[var(--status-warn-fg)]'
                                      : 'text-[var(--status-danger-fg)]'
                                  }`}
                                  title={detail}
                                >
                                  {detail}
                                </p>
                              )}
                            </div>
                            <div className="flex justify-center">
                              <span className="tabular inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-xs font-bold text-[var(--ink-primary)]">
                                {cls.kelas}
                              </span>
                            </div>
                            <div className="leading-tight">
                              <p className="text-xs font-semibold text-[var(--ink-primary)]">
                                {cls.hari}
                              </p>
                              <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                                {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}
                              </p>
                            </div>
                            <QuotaProgressBar count={assistantList.length} min={cls.minAsisten} />
                            <div className="flex justify-end">
                              <button
                                type="button"
                                onClick={() => handleSelect(cls, info)}
                                disabled={disabled}
                                title={
                                  overridable
                                    ? 'Tetap ambil dengan menyertakan alasan'
                                    : detail || undefined
                                }
                                className={
                                  isPicked || isHardBlock
                                    ? 'btn-action w-full'
                                    : overridable
                                    ? 'focus-ring inline-flex min-h-[36px] w-full items-center justify-center rounded-lg border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--status-warn-fg)] transition hover:brightness-95 disabled:opacity-50'
                                    : 'btn-primary min-h-[36px] w-full rounded-lg px-2.5 py-1.5 text-xs'
                                }
                              >
                                {busyId === cls.id
                                  ? '…'
                                  : isPicked
                                  ? 'Terpilih'
                                  : isHardBlock
                                  ? 'Bentrok'
                                  : overridable
                                  ? 'Ambil (Alasan)'
                                  : 'Pilih'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </section>

                {/* Mobile & Tablet Cards */}
                <section className="space-y-3 lg:hidden">
                  {visibleClasses.map((cls) => {
                    const info = getClassConflict(cls);
                    const { status, detail, overridable } = info;
                    const isPicked = status === 'Sudah dipilih';
                    const isHardBlock = status === 'Bentrok jadwal';
                    const assistantList = cls.asisten || [];
                    return (
                      <div key={cls.id} className="card space-y-3 p-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-bold text-[var(--ink-primary)]">
                              {cls.mataKuliah}
                            </p>
                            <p className="text-xs text-[var(--ink-secondary)]">
                              Kelas {cls.kelas} · {cls.lokasi}
                            </p>
                          </div>
                          <StatusBadge status={status} />
                        </div>
                        {detail && (
                          <p
                            className={`text-[11px] font-medium ${
                              overridable
                                ? 'text-[var(--status-warn-fg)]'
                                : 'text-[var(--status-danger-fg)]'
                            }`}
                          >
                            {detail}
                          </p>
                        )}
                        <span className="tabular inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-secondary)]">
                          <Calendar className="h-3.5 w-3.5 shrink-0" />
                          {cls.hari} · {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}
                        </span>
                        <QuotaProgressBar count={assistantList.length} min={cls.minAsisten} />
                        <button
                          type="button"
                          onClick={() => handleSelect(cls, info)}
                          disabled={
                            pengesahan.status === 'Disahkan' ||
                            Boolean(busyId) ||
                            isPicked ||
                            isHardBlock
                          }
                          className={
                            isPicked || isHardBlock
                              ? 'btn-action w-full'
                              : overridable
                              ? 'focus-ring inline-flex min-h-[40px] w-full items-center justify-center rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-4 text-xs font-semibold text-[var(--status-warn-fg)] disabled:opacity-50'
                              : 'btn-primary w-full'
                          }
                        >
                          {busyId === cls.id
                            ? 'Memproses…'
                            : isPicked
                            ? 'Sudah Dipilih'
                            : isHardBlock
                            ? 'Bentrok Mengajar'
                            : overridable
                            ? 'Tetap Ambil (Isi Alasan)'
                            : 'Pilih Jadwal'}
                        </button>
                      </div>
                    );
                  })}
                </section>
              </div>

              {/* Jadwal Saya Summary */}
              <aside className="card flex flex-col justify-between p-5 xl:sticky xl:top-6">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[15px] font-bold text-[var(--ink-primary)]">Jadwal Saya</h2>
                    <span className="tabular rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--accent-primary)]">
                      {myTeachingClasses.length} kelas
                    </span>
                  </div>

                  <div className="mt-4 space-y-2.5">
                    {myTeachingClasses.length === 0 ? (
                      <p className="rounded-xl bg-[var(--bg-canvas)] py-8 text-center text-xs text-[var(--ink-secondary)]">
                        Belum ada jadwal dipilih.
                      </p>
                    ) : (
                      myTeachingClasses.map((cls) => {
                        const myEntry = (cls.asisten || []).find((a) => a.id === currentUser?.id);
                        const reason = myEntry?.conflictReason || '';
                        return (
                          <div
                            key={cls.id}
                            className="flex items-start justify-between gap-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="truncate text-xs font-bold text-[var(--ink-primary)]">
                                  {cls.mataKuliah} · {cls.kelas}
                                </p>
                                {reason && (
                                  <span
                                    title={`Alasan override: ${reason}`}
                                    className="rounded-full bg-[var(--status-warn-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--status-warn-fg)]"
                                  >
                                    Override
                                  </span>
                                )}
                              </div>
                              <p className="tabular mt-0.5 truncate text-[11px] text-[var(--ink-secondary)]">
                                {cls.hari}, {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)} ·{' '}
                                {cls.lokasi}
                              </p>
                              {reason && (
                                <p className="mt-1 break-words text-[10px] text-[var(--status-warn-fg)]">
                                  Alasan: {reason}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCancel(cls.id)}
                              disabled={pengesahan.status === 'Disahkan' || Boolean(busyId)}
                              className="focus-ring inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)] disabled:opacity-35"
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
                    {formatHours(totalHoursPerWeek)} jam / minggu
                  </span>
                </div>
              </aside>
            </div>
          </>
        )}
      </div>

      {/* Modal Alasan Override Bentrok Kuliah */}
      <Modal
        open={Boolean(overrideModal)}
        onClose={busyId ? () => {} : () => setOverrideModal(null)}
        title="Konfirmasi Ambil Jadwal Bentrok"
      >
        {overrideModal && (
          <form onSubmit={handleConfirmOverride} className="space-y-4" noValidate>
            <div className="rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3.5 py-3 text-xs text-[var(--status-warn-fg)]">
              <p className="font-bold">
                {overrideModal.cls.mataKuliah} · Kelas {overrideModal.cls.kelas} ({overrideModal.cls.hari}{' '}
                {formatTimeDisplay(overrideModal.cls.jamMulai, overrideModal.cls.jamSelesai)})
              </p>
              <p className="mt-1">{overrideModal.detail}</p>
              <p className="mt-1.5 text-[11px]">
                Alasan Anda akan dikirim sebagai notifikasi ke Koordinator Lab dan ditampilkan pada halaman Pengesahan Kepala Lab.
              </p>
            </div>

            {overrideErr && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{overrideErr}</span>
              </div>
            )}

            <div>
              <label htmlFor="ovr-reason" className="mb-1.5 block text-xs font-semibold">
                Alasan Tetap Mengambil Jadwal *
              </label>
              <textarea
                id="ovr-reason"
                rows={3}
                maxLength={200}
                disabled={Boolean(busyId)}
                value={overrideReason}
                onChange={(e) => {
                  setOverrideReason(e.target.value);
                  if (overrideErr) setOverrideErr('');
                }}
                placeholder="Contoh: Kelas kuliah tersebut dipindahkan dosen / tidak bentrok tiap pekan (min. 5 karakter)…"
                className="input-field resize-none text-xs"
                required
              />
            </div>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => setOverrideModal(null)}
                className="btn-outline w-full sm:w-auto"
              >
                Batal
              </button>
              <button type="submit" disabled={Boolean(busyId)} className="btn-primary w-full sm:w-auto">
                {busyId ? 'Menyimpan…' : 'Tetap Ambil Kelas'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </DashboardLayout>
  );
}
