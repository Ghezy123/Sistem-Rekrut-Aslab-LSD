import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Calendar, Lock, Trash2 } from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge, QuotaProgressBar, EmptyState } from '../../components/UI';
import {
  useApp,
  HARI_OPTIONS,
  isTimeOverlap,
  formatTimeDisplay,
  durationHours,
  formatHours,
} from '../../context/AppContext';

export default function PemilihanJadwalPage() {
  const {
    currentUser,
    activePeriod,
    applicants,
    classes,
    pengesahan,
    selectTeachingClass,
    cancelTeachingClass,
  } = useApp();

  const [alert, setAlert] = useState('');
  const [dayFilter, setDayFilter] = useState('Semua');
  const [busyId, setBusyId] = useState('');
  const busyRef = useRef(false);
  const scrollTimerRef = useRef(null);
  const alertRef = useRef(null);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    };
  }, []);

  // Strict active-period match — never fall back to another period's eligibility
  const myApp = activePeriod
    ? applicants.find((a) => a.userId === currentUser?.id && a.periodeId === activePeriod.id) || null
    : null;

  const isLulus = Boolean(
    myApp?.statusBerkas === 'Terverifikasi' && myApp?.diumumkan && myApp?.statusKelulusan === 'Lulus'
  );
  const mySchedules = classes.filter((c) =>
    (c.asisten || []).some((a) => a.id === currentUser?.id)
  );
  const totalHoursPerWeek = mySchedules.reduce(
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
      return { status: 'Sudah dipilih', detail: '' };
    }
    const kuliahHit = (myApp?.jadwalKuliah || []).find(
      (jk) =>
        jk.hari === cls.hari &&
        isTimeOverlap(jk.jamMulai, jk.jamSelesai, cls.jamMulai, cls.jamSelesai)
    );
    if (kuliahHit) {
      return {
        status: 'Bentrok kuliah',
        detail: `Bentrok ${kuliahHit.mataKuliah} (${formatTimeDisplay(kuliahHit.jamMulai, kuliahHit.jamSelesai)})`,
      };
    }
    const teachHit = mySchedules.find(
      (s) =>
        s.hari === cls.hari &&
        isTimeOverlap(s.jamMulai, s.jamSelesai, cls.jamMulai, cls.jamSelesai)
    );
    if (teachHit) {
      return {
        status: 'Bentrok jadwal',
        detail: `Bentrok ${teachHit.mataKuliah} ${teachHit.kelas}`,
      };
    }
    return { status: 'Tersedia', detail: '' };
  };

  const handleSelect = async (cls) => {
    if (busyRef.current || busyId) return;
    busyRef.current = true;
    setBusyId(cls.id);
    setAlert('');
    try {
      const res = await selectTeachingClass(cls.id);
      if (!res.ok) {
        setAlert(res.error);
        if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = window.setTimeout(() => {
          alertRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          scrollTimerRef.current = null;
        }, 30);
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

  if (!isLulus) {
    return (
      <DashboardLayout role="mahasiswa" title="Jadwal Mengajar" subtitle="Pemilihan kelas praktikum.">
        <EmptyState
          title="Belum berhak memilih jadwal"
          description="Terbuka setelah Anda dinyatakan Lulus pada periode aktif."
        />
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout
      role="mahasiswa"
      title="Jadwal Mengajar"
      subtitle="Pilih kelas tanpa bentrok jadwal kuliah."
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
            description="Menunggu Koordinator Lab menambahkan jadwal praktikum."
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
                  <div className="min-w-[560px]">
                    <div className="table-head grid grid-cols-[1.45fr_54px_108px_124px_86px] items-center gap-3 px-4 py-3">
                      <span>Mata Kuliah</span>
                      <span className="text-center">Kelas</span>
                      <span>Waktu</span>
                      <span>Asisten</span>
                      <span className="text-right">Aksi</span>
                    </div>
                    <div className="divide-y divide-[var(--border-default)]">
                      {visibleClasses.map((cls) => {
                        const { status, detail } = getClassConflict(cls);
                        const isPicked = status === 'Sudah dipilih';
                        const isConflict = status !== 'Tersedia' && !isPicked;
                        const assistantList = cls.asisten || [];
                        const disabled =
                          pengesahan.status === 'Disahkan' ||
                          Boolean(busyId) ||
                          isPicked ||
                          isConflict;
                        return (
                          <div
                            key={cls.id}
                            className="grid grid-cols-[1.45fr_54px_108px_124px_86px] items-center gap-3 px-4 py-3.5 transition hover:bg-[var(--bg-canvas)]"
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
                                <p className="mt-1 truncate text-[11px] font-medium text-[var(--status-danger-fg)]" title={detail}>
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
                                onClick={() => handleSelect(cls)}
                                disabled={disabled}
                                title={detail || undefined}
                                className={
                                  isPicked || isConflict
                                    ? 'btn-action w-full'
                                    : 'btn-primary min-h-[36px] w-full rounded-lg px-2.5 py-1.5 text-xs'
                                }
                              >
                                {busyId === cls.id
                                  ? '…'
                                  : isPicked
                                  ? 'Terpilih'
                                  : isConflict
                                  ? 'Bentrok'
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
                    const { status, detail } = getClassConflict(cls);
                    const isPicked = status === 'Sudah dipilih';
                    const isConflict = status !== 'Tersedia' && !isPicked;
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
                          <p className="text-[11px] font-medium text-[var(--status-danger-fg)]">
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
                          onClick={() => handleSelect(cls)}
                          disabled={
                            pengesahan.status === 'Disahkan' ||
                            Boolean(busyId) ||
                            isPicked ||
                            isConflict
                          }
                          className={isPicked || isConflict ? 'btn-action w-full' : 'btn-primary w-full'}
                        >
                          {busyId === cls.id
                            ? 'Memproses…'
                            : isPicked
                            ? 'Sudah Dipilih'
                            : isConflict
                            ? 'Bentrok Jadwal'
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
                      {mySchedules.length} kelas
                    </span>
                  </div>

                  <div className="mt-4 space-y-2.5">
                    {mySchedules.length === 0 ? (
                      <p className="rounded-xl bg-[var(--bg-canvas)] py-8 text-center text-xs text-[var(--ink-secondary)]">
                        Belum ada jadwal dipilih.
                      </p>
                    ) : (
                      mySchedules.map((cls) => (
                        <div
                          key={cls.id}
                          className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-bold text-[var(--ink-primary)]">
                              {cls.mataKuliah} · {cls.kelas}
                            </p>
                            <p className="tabular mt-0.5 truncate text-[11px] text-[var(--ink-secondary)]">
                              {cls.hari}, {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)} ·{' '}
                              {cls.lokasi}
                            </p>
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
                      ))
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
    </DashboardLayout>
  );
}
