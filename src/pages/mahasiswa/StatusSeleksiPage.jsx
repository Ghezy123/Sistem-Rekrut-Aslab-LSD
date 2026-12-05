import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Calendar, Check, ArrowRight } from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge, EmptyState } from '../../components/UI';
import { useApp } from '../../context/AppContext';

export default function StatusSeleksiPage() {
  const { currentUser, activePeriod, applicants, updateWawancaraKonfirmasi } = useApp();
  const [busyChoice, setBusyChoice] = useState('');

  const app =
    applicants.find((a) => a.userId === currentUser?.id && a.periodeId === activePeriod?.id) ||
    applicants.find((a) => a.userId === currentUser?.id);

  if (!app) {
    return (
      <DashboardLayout role="mahasiswa" title="Status Seleksi" subtitle="Progres tahapan seleksi Anda.">
        <EmptyState
          title="Belum ada pendaftaran"
          description="Isi formulir dan unggah CV & transkrip PDF terlebih dahulu."
          action={
            <Link to="/mahasiswa/pendaftaran" className="btn-primary">
              Buka Pendaftaran
            </Link>
          }
        />
      </DashboardLayout>
    );
  }

  const berkasStep =
    app.statusBerkas === 'Terverifikasi'
      ? 'Lolos'
      : app.statusBerkas === 'Tidak Lolos'
      ? 'Tidak Lolos'
      : 'Menunggu';

  const wawancaraStep = app.wawancara?.status || 'Menunggu';
  const magangStep =
    app.diumumkan && app.statusKelulusan === 'Lulus'
      ? 'Lolos'
      : app.diumumkan && app.statusKelulusan === 'Tidak Lulus'
      ? 'Tidak Lolos'
      : app.upgrading?.status || 'Menunggu';

  const steps = [
    { num: 1, title: 'Verifikasi Berkas', status: berkasStep, date: app.tanggalDaftar },
    { num: 2, title: 'Wawancara', status: wawancaraStep, date: app.wawancara?.tanggal || '—' },
    { num: 3, title: 'Magang & Upgrading', status: magangStep, date: app.upgrading?.tanggal || '—' },
  ];

  const isLulus = Boolean(app.diumumkan && app.statusKelulusan === 'Lulus');
  const isTidakLulus =
    app.statusBerkas === 'Tidak Lolos' ||
    Boolean(app.diumumkan && app.statusKelulusan === 'Tidak Lulus');

  const handleConfirm = async (choice) => {
    if (busyChoice || app.wawancara?.konfirmasi === choice) return;
    setBusyChoice(choice);
    await updateWawancaraKonfirmasi(app.id, choice);
    setBusyChoice('');
  };

  return (
    <DashboardLayout
      role="mahasiswa"
      title="Status Seleksi"
      subtitle={`Periode ${app.periodeNama || activePeriod?.nama || '—'}`}
      headerRight={
        isLulus ? (
          <Link to="/mahasiswa/jadwal" className="btn-primary">
            Pilih Jadwal
            <ArrowRight className="h-4 w-4" />
          </Link>
        ) : null
      }
    >
      <div className="space-y-5">
        <section className="card p-5 sm:p-6">
          <ol className="grid gap-5 md:grid-cols-3 md:gap-6">
            {steps.map((s, idx) => (
              <li key={s.num} className="flex flex-col">
                <div className="flex items-center">
                  <span
                    className={`tabular flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                      s.status === 'Lolos'
                        ? 'bg-[var(--accent-primary)] text-white'
                        : s.status === 'Tidak Lolos'
                        ? 'bg-[var(--status-danger-fg)] text-white'
                        : 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                    }`}
                  >
                    {s.status === 'Lolos' ? <Check className="h-4 w-4" /> : s.num}
                  </span>
                  {idx < steps.length - 1 && (
                    <div
                      className={`ml-3 hidden h-0.5 flex-1 md:block ${
                        s.status === 'Lolos' ? 'bg-[#93C5FD]' : 'bg-[var(--border-default)]'
                      }`}
                    />
                  )}
                </div>
                <h2 className="mt-3 text-sm font-bold text-[var(--ink-primary)]">{s.title}</h2>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <StatusBadge status={s.status} showDot />
                  <span className="tabular text-xs font-medium text-[var(--ink-secondary)]">
                    {s.date}
                  </span>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {/* Wawancara */}
          <section className="card flex h-full flex-col justify-between p-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink-primary)]">
                  <Calendar className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
                  Wawancara
                </h3>
                {app.wawancara && (
                  <StatusBadge
                    status={
                      app.wawancara.status === 'Lolos'
                        ? 'Selesai'
                        : app.wawancara.konfirmasi || 'Dijadwalkan'
                    }
                  />
                )}
              </div>

              {app.wawancara ? (
                <div className="mt-4 space-y-1">
                  <p className="tabular text-[15px] font-bold text-[var(--ink-primary)]">
                    {app.wawancara.tanggal}
                  </p>
                  <p className="tabular text-xs text-[var(--ink-secondary)]">
                    {app.wawancara.jam} · {app.wawancara.ruang}
                  </p>
                  {app.wawancara.pewawancara && (
                    <p className="text-xs text-[var(--ink-secondary)]">
                      {app.wawancara.pewawancara}
                    </p>
                  )}
                </div>
              ) : (
                <p className="mt-4 text-xs text-[var(--ink-secondary)]">Belum dijadwalkan.</p>
              )}
            </div>

            {app.wawancara && app.wawancara.status !== 'Lolos' && (
              <div className="mt-4 grid grid-cols-2 gap-2 border-t border-[var(--border-default)] pt-3">
                <button
                  type="button"
                  disabled={Boolean(busyChoice) || app.wawancara.konfirmasi === 'Hadir'}
                  onClick={() => handleConfirm('Hadir')}
                  className="btn-primary min-h-[36px] rounded-lg px-3 py-1.5 text-xs"
                >
                  {busyChoice === 'Hadir'
                    ? '…'
                    : app.wawancara.konfirmasi === 'Hadir'
                    ? 'Terkonfirmasi'
                    : 'Hadir'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyChoice) || app.wawancara.konfirmasi === 'Reschedule'}
                  onClick={() => handleConfirm('Reschedule')}
                  className="btn-action"
                >
                  {busyChoice === 'Reschedule'
                    ? '…'
                    : app.wawancara.konfirmasi === 'Reschedule'
                    ? 'Diajukan'
                    : 'Reschedule'}
                </button>
              </div>
            )}
          </section>

          {/* Upgrading */}
          <section className="card flex h-full flex-col justify-between p-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink-primary)]">
                  <Calendar className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
                  Upgrading
                </h3>
                {app.upgrading && (
                  <StatusBadge
                    status={
                      app.upgrading.status === 'Lolos'
                        ? 'Selesai'
                        : app.upgrading.status || 'Dijadwalkan'
                    }
                  />
                )}
              </div>

              {app.upgrading ? (
                <div className="mt-4 space-y-1">
                  <p className="tabular text-[15px] font-bold text-[var(--ink-primary)]">
                    {app.upgrading.tanggal}
                  </p>
                  <p className="tabular text-xs text-[var(--ink-secondary)]">
                    {app.upgrading.jam} · {app.upgrading.ruang}
                  </p>
                </div>
              ) : (
                <p className="mt-4 text-xs text-[var(--ink-secondary)]">Belum dijadwalkan.</p>
              )}
            </div>
          </section>

          {/* Hasil Akhir */}
          <section
            className={`flex h-full flex-col justify-between rounded-2xl border p-5 md:col-span-2 lg:col-span-1 ${
              isLulus
                ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                : isTidakLulus
                ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)]'
                : 'border-[var(--border-default)] bg-white shadow-surface'
            }`}
          >
            <div>
              <p className="section-eyebrow">Hasil Akhir</p>
              {isLulus ? (
                <>
                  <h3 className="mt-2 text-base font-bold text-[var(--ink-primary)]">
                    Lolos Seleksi
                  </h3>
                  <p className="mt-1 text-xs text-[var(--accent-ink)]">
                    Silakan pilih jadwal mengajar praktikum.
                  </p>
                </>
              ) : isTidakLulus ? (
                <>
                  <h3 className="mt-2 text-base font-bold text-[var(--status-danger-fg)]">
                    Tidak Lolos
                  </h3>
                  <p className="mt-1 break-words text-xs text-[var(--status-danger-fg)]">
                    {app.catatanBerkas || 'Terima kasih telah mendaftar.'}
                  </p>
                </>
              ) : (
                <>
                  <h3 className="mt-2 text-[15px] font-bold text-[var(--ink-primary)]">
                    Menunggu Pengumuman
                  </h3>
                  <p className="mt-1 text-xs text-[var(--ink-secondary)]">
                    Seleksi sedang diproses.
                  </p>
                </>
              )}
            </div>
          </section>
        </div>
      </div>
    </DashboardLayout>
  );
}
