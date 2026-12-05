import React, { useState } from 'react';
import { AlertTriangle, Calendar, Trash2 } from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge, QuotaProgressBar, EmptyState } from '../../components/UI';
import {
  useApp,
  isTimeOverlap,
  formatTimeDisplay,
  durationHours,
} from '../../context/AppContext';

export default function PemilihanJadwalPage() {
  const {
    currentUser,
    applicants,
    classes,
    pengesahan,
    selectTeachingClass,
    cancelTeachingClass,
  } = useApp();

  const [alert, setAlert] = useState('');
  const [dayFilter, setDayFilter] = useState('Semua');
  const [busyId, setBusyId] = useState('');

  const myApp = applicants.find((a) => a.userId === currentUser?.id);
  const isLulus = Boolean(myApp?.diumumkan && myApp?.statusKelulusan === 'Lulus');
  const mySchedules = classes.filter((c) => c.asisten.some((a) => a.id === currentUser?.id));
  const totalHoursPerWeek = mySchedules.reduce(
    (sum, c) => sum + durationHours(c.jamMulai, c.jamSelesai),
    0
  );

  const days = ['Semua', ...Array.from(new Set(classes.map((c) => c.hari)))];
  const visibleClasses =
    dayFilter === 'Semua' ? classes : classes.filter((c) => c.hari === dayFilter);

  const getClassStatus = (cls) => {
    if (cls.asisten.some((a) => a.id === currentUser?.id)) return 'Sudah dipilih';
    const kuliahConflict = (myApp?.jadwalKuliah || []).some(
      (jk) => jk.hari === cls.hari && isTimeOverlap(jk.jamMulai, jk.jamSelesai, cls.jamMulai, cls.jamSelesai)
    );
    if (kuliahConflict) return 'Bentrok kuliah';
    const teachConflict = mySchedules.some(
      (s) => s.hari === cls.hari && isTimeOverlap(s.jamMulai, s.jamSelesai, cls.jamMulai, cls.jamSelesai)
    );
    if (teachConflict) return 'Bentrok jadwal';
    return 'Tersedia';
  };

  const handleSelect = async (cls) => {
    setBusyId(cls.id);
    setAlert('');
    const res = await selectTeachingClass(cls.id);
    setBusyId('');
    if (!res.ok) setAlert(res.error);
  };

  const handleCancel = async (classId) => {
    setBusyId(classId);
    await cancelTeachingClass(classId);
    setBusyId('');
  };

  if (!isLulus) {
    return (
      <DashboardLayout role="mahasiswa" title="Jadwal Mengajar" subtitle="Pemilihan kelas praktikum.">
        <EmptyState
          title="Belum berhak memilih jadwal"
          description="Terbuka setelah Anda dinyatakan Lulus oleh Koordinator Lab."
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
        {pengesahan.status === 'Perlu Revisi' && (
          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-warn-fg)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>Revisi: {pengesahan.catatanRevisi}</span>
          </div>
        )}

        {alert && (
          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-danger-fg)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{alert}</span>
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
                    dayFilter === d
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                      : 'border-[var(--border-default)] bg-white text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>

            <div className="grid gap-5 xl:grid-cols-[1.55fr_0.9fr]">
              <div className="space-y-3">
                <div className="card hidden overflow-hidden md:block">
                  <div className="grid grid-cols-[1.5fr_64px_124px_128px_100px] border-b border-[var(--border-default)] bg-[var(--bg-canvas)] px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <span>Mata Kuliah</span>
                    <span>Kelas</span>
                    <span>Waktu</span>
                    <span>Asisten</span>
                    <span className="text-right">Aksi</span>
                  </div>
                  <div className="divide-y divide-[var(--border-default)]">
                    {visibleClasses.map((cls) => {
                      const status = getClassStatus(cls);
                      const disabled =
                        pengesahan.status === 'Disahkan' || busyId === cls.id;
                      return (
                        <div
                          key={cls.id}
                          className="grid grid-cols-[1.5fr_64px_124px_128px_100px] items-center gap-2 px-5 py-4 transition hover:bg-[var(--bg-canvas)]"
                        >
                          <div>
                            <p className="font-display text-sm font-bold text-[var(--ink-primary)]">
                              {cls.mataKuliah}
                            </p>
                            <div className="mt-1">
                              <StatusBadge status={status} />
                            </div>
                          </div>
                          <span className="font-mono text-sm font-semibold">{cls.kelas}</span>
                          <div>
                            <p className="text-xs font-semibold">{cls.hari}</p>
                            <p className="font-mono tabular text-xs text-[var(--ink-secondary)]">
                              {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}
                            </p>
                          </div>
                          <QuotaProgressBar count={cls.asisten.length} min={cls.minAsisten} />
                          <div className="text-right">
                            <button
                              type="button"
                              onClick={() => handleSelect(cls)}
                              disabled={disabled}
                              className="btn-primary min-h-[38px] px-3 py-1.5 text-xs"
                            >
                              {busyId === cls.id ? '…' : 'Pilih'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-3 md:hidden">
                  {visibleClasses.map((cls) => {
                    const status = getClassStatus(cls);
                    return (
                      <div key={cls.id} className="card space-y-3 p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-display text-sm font-bold">{cls.mataKuliah}</p>
                            <p className="text-xs text-[var(--ink-secondary)]">Kelas {cls.kelas}</p>
                          </div>
                          <StatusBadge status={status} />
                        </div>
                        <span className="inline-flex items-center gap-1.5 font-mono tabular text-xs text-[var(--ink-secondary)]">
                          <Calendar className="h-3.5 w-3.5" />
                          {cls.hari} · {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}
                        </span>
                        <QuotaProgressBar count={cls.asisten.length} min={cls.minAsisten} />
                        <button
                          type="button"
                          onClick={() => handleSelect(cls)}
                          disabled={pengesahan.status === 'Disahkan' || busyId === cls.id}
                          className="btn-primary w-full text-xs"
                        >
                          Pilih Jadwal
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              <aside className="card flex h-fit flex-col justify-between p-5">
                <div>
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-base font-bold">Jadwal Saya</h2>
                    <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 font-mono text-xs font-bold text-[var(--accent-primary)]">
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
                          <div className="min-w-0">
                            <p className="truncate font-display text-xs font-bold">
                              {cls.mataKuliah} · {cls.kelas}
                            </p>
                            <p className="mt-0.5 font-mono tabular text-[11px] text-[var(--ink-secondary)]">
                              {cls.hari}, {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)} · {cls.lokasi}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCancel(cls.id)}
                            disabled={pengesahan.status === 'Disahkan' || busyId === cls.id}
                            className="focus-ring inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)] disabled:opacity-35"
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
                  <span className="text-xs font-medium text-[var(--ink-secondary)]">Total Beban</span>
                  <span className="font-mono tabular text-base font-bold">
                    {totalHoursPerWeek} jam / minggu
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
