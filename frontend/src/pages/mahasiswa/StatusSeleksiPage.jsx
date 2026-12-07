import React, { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Calendar, Check, ArrowRight, Eye, Pencil, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge, EmptyState } from '../../components/UI';
import PdfViewerModal from '../../components/PdfViewerModal';
import ReapplyModal from '../../components/ReapplyModal';
import MyScheduleModal from '../../components/MyScheduleModal';
import { useApp, formatTimeDisplay, isTimeOverlap } from '../../context/AppContext';
import { formatIsoDateId } from '../../utils/security';

export default function StatusSeleksiPage() {
  const {
    currentUser,
    activePeriod,
    pengesahan,
    applicants,
    allApplicants,
    mySchedules,
    upgradingSchedules,
    isCurrentUserAslab,
    updateWawancaraKonfirmasi,
  } = useApp();
  const [busyChoice, setBusyChoice] = useState('');
  const busyRef = useRef(false);
  const [previewDoc, setPreviewDoc] = useState(null);
  const [reapplyOpen, setReapplyOpen] = useState(false);
  const [schedModalOpen, setSchedModalOpen] = useState(false);

  const isPeriodOpen = activePeriod?.status === 'Dibuka';
  const app = activePeriod
    ? applicants.find((a) => a.userId === currentUser?.id && a.periodeId === activePeriod.id) || null
    : null;
  const pastSubmissions = allApplicants.filter(
    (a) => a.userId === currentUser?.id && (!activePeriod || a.periodeId !== activePeriod.id)
  );

  const liveKuliah =
    Array.isArray(mySchedules) && mySchedules.length > 0 ? mySchedules : app?.jadwalKuliah || [];

  const getUpgradingConflicts = (session) => {
    if (!session?.hari || session.hari === 'Minggu') return [];
    return liveKuliah.filter(
      (jk) =>
        jk.hari === session.hari &&
        isTimeOverlap(jk.jamMulai, jk.jamSelesai, session.jamMulai, session.jamSelesai)
    );
  };

  const renderHistory = () =>
    pastSubmissions.length > 0 ? (
      <section className="card overflow-hidden">
        <div className="border-b border-[var(--border-default)] px-5 py-3.5 sm:px-6">
          <h2 className="text-sm font-bold text-[var(--ink-primary)]">Riwayat Pendaftaran</h2>
        </div>
        <div className="divide-y divide-[var(--border-default)]">
          {pastSubmissions.map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 text-xs sm:px-6"
            >
              <div className="min-w-0">
                <p className="truncate font-semibold text-[var(--ink-primary)]">
                  {item.periodeNama || item.periodeId}
                </p>
                <p className="tabular text-[var(--ink-secondary)]">{item.tanggalDaftar}</p>
              </div>
              <StatusBadge
                status={
                  item.diumumkan && item.statusKelulusan
                    ? item.statusKelulusan
                    : item.statusBerkas === 'Menunggu Verifikasi'
                    ? 'Menunggu'
                    : item.statusBerkas
                }
              />
            </div>
          ))}
        </div>
      </section>
    ) : null;

  if (!app) {
    // Option A: Continuing / Admin-created active Aslab continues automatically without re-applying
    if (isCurrentUserAslab) {
      return (
        <DashboardLayout
          role="mahasiswa"
          title="Status Asisten"
          subtitle={activePeriod ? `Periode ${activePeriod.nama}` : 'Asisten Lab aktif.'}
          headerRight={
            <Link to="/mahasiswa/jadwal" className="btn-primary">
              Pilih Jadwal
              <ArrowRight className="h-4 w-4" />
            </Link>
          }
        >
          <div className="space-y-5">
            <section className="card p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--status-success-bg)] text-[var(--status-success-fg)]">
                    <CheckCircle2 className="h-5 w-5" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-[var(--ink-primary)]">
                      Asisten Lab Aktif
                    </h2>
                    <p className="mt-1 text-xs text-[var(--ink-secondary)]">
                      Lanjut otomatis tanpa daftar ulang. Perbarui jadwal kuliah jika berubah.
                    </p>
                  </div>
                </div>
                <StatusBadge status="Aslab Aktif" showDot />
              </div>
            </section>

            <section className="card p-5 sm:p-6">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                  Jadwal Kuliah
                </h2>
                <button
                  type="button"
                  onClick={() => setSchedModalOpen(true)}
                  className="focus-ring inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--accent-primary)] transition hover:bg-[var(--accent-soft)]"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Ubah
                </button>
              </div>
              {mySchedules.length === 0 ? (
                <p className="mt-3 text-xs text-[var(--ink-secondary)]">
                  Belum ada jadwal kuliah.
                </p>
              ) : (
                <ul className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                  {mySchedules.map((j) => (
                    <li
                      key={j.id}
                      className="flex items-center justify-between gap-3 rounded-xl bg-[var(--bg-canvas)] px-3.5 py-2.5"
                    >
                      <span className="truncate font-medium text-[var(--ink-primary)]">
                        {j.mataKuliah}
                      </span>
                      <span className="tabular shrink-0 text-[var(--ink-secondary)]">
                        {j.hari}, {formatTimeDisplay(j.jamMulai, j.jamSelesai)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {renderHistory()}
          </div>

          <MyScheduleModal open={schedModalOpen} onClose={() => setSchedModalOpen(false)} />
        </DashboardLayout>
      );
    }

    const canApply = Boolean(activePeriod && isPeriodOpen);
    const isFirstTime = pastSubmissions.length === 0;
    return (
      <DashboardLayout
        role="mahasiswa"
        title="Status Seleksi"
        subtitle={activePeriod ? `Periode ${activePeriod.nama}` : 'Progres tahapan seleksi Anda.'}
      >
        <div className="space-y-5">
          <EmptyState
            title="Belum ada pendaftaran di periode ini"
            description={
              canApply
                ? `Pendaftaran ${activePeriod.nama} sedang dibuka.`
                : activePeriod
                ? `Pendaftaran ${activePeriod.nama} sedang ditutup.`
                : 'Belum ada periode dibuka.'
            }
            action={
              canApply ? (
                <button
                  type="button"
                  onClick={() => setReapplyOpen(true)}
                  className="btn-primary"
                >
                  {isFirstTime ? 'Daftar Periode Ini' : 'Daftar Ulang Periode Ini'}
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : null
            }
          />
          {renderHistory()}
        </div>

        <ReapplyModal
          open={reapplyOpen}
          isFirstTime={isFirstTime}
          onClose={() => {
            setPreviewDoc(null);
            setReapplyOpen(false);
          }}
          onPreviewDoc={setPreviewDoc}
        />
        <PdfViewerModal
          open={Boolean(previewDoc)}
          onClose={() => setPreviewDoc(null)}
          doc={previewDoc}
        />
      </DashboardLayout>
    );
  }

  const hasMassUpgrading = upgradingSchedules.length > 0 && app.statusBerkas === 'Terverifikasi';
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
      : hasMassUpgrading
      ? 'Dijadwalkan'
      : app.upgrading?.status || 'Menunggu';

  const firstUpgradingDate = hasMassUpgrading
    ? formatIsoDateId(upgradingSchedules[0].tanggal)
    : app.upgrading?.tanggal || '—';

  const steps = [
    { num: 1, title: 'Verifikasi Berkas', status: berkasStep, date: app.tanggalDaftar },
    {
      num: 2,
      title: 'Wawancara',
      status: wawancaraStep,
      date: app.wawancara?.tanggal ? formatIsoDateId(app.wawancara.tanggal) : '—',
    },
    { num: 3, title: 'Magang & Upgrading', status: magangStep, date: firstUpgradingDate },
  ];

  const isLulus = Boolean(app.diumumkan && app.statusKelulusan === 'Lulus');
  const isTidakLulus =
    app.statusBerkas === 'Tidak Lolos' ||
    Boolean(app.diumumkan && app.statusKelulusan === 'Tidak Lulus');

  const handleConfirm = async (choice) => {
    if (busyRef.current || busyChoice || app.wawancara?.konfirmasi === choice) return;
    busyRef.current = true;
    setBusyChoice(choice);
    try {
      await updateWawancaraKonfirmasi(app.id, choice);
    } finally {
      busyRef.current = false;
      setBusyChoice('');
    }
  };

  return (
    <DashboardLayout
      role="mahasiswa"
      title="Status Seleksi"
      subtitle={`Periode ${app.periodeNama || activePeriod?.nama || '—'}`}
      headerRight={
        isLulus || isCurrentUserAslab ? (
          <Link to="/mahasiswa/jadwal" className="btn-primary">
            Pilih Jadwal
            <ArrowRight className="h-4 w-4" />
          </Link>
        ) : null
      }
    >
      <div className="space-y-5">
        {/* Stepper */}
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
                <h2 className="mt-3 text-sm font-semibold text-[var(--ink-primary)]">{s.title}</h2>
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

        {/* Wawancara, Upgrading Massal & Hasil */}
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <section className="card flex h-full flex-col justify-between p-5 sm:p-6">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--ink-primary)]">
                  <Calendar className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
                  Wawancara
                </h3>
                {app.wawancara && (
                  <StatusBadge
                    status={
                      app.wawancara.status === 'Lolos'
                        ? 'Lolos'
                        : app.wawancara.konfirmasi || 'Dijadwalkan'
                    }
                  />
                )}
              </div>

              {app.wawancara ? (
                <div className="mt-4 space-y-1">
                  <p className="tabular text-[15px] font-semibold text-[var(--ink-primary)]">
                    {formatIsoDateId(app.wawancara.tanggal)}
                  </p>
                  <p className="tabular text-xs text-[var(--ink-secondary)]">
                    {app.wawancara.jam} · {app.wawancara.ruang}
                  </p>
                  {app.wawancara.pewawancara && (
                    <p className="text-xs text-[var(--ink-secondary)]">
                      Pewawancara: <span className="font-medium text-[var(--ink-primary)]">{app.wawancara.pewawancara}</span>
                    </p>
                  )}
                  {app.wawancara.overrideReason && (
                    <p className="mt-1.5 rounded-lg bg-[var(--status-warn-bg)] px-2.5 py-1.5 text-[11px] text-[var(--status-warn-fg)]">
                      Catatan jadwal: {app.wawancara.overrideReason}
                    </p>
                  )}
                  {app.wawancara.rescheduleReason && app.wawancara.konfirmasi === 'Reschedule' && (
                    <p className="mt-1.5 rounded-lg bg-[var(--status-warn-bg)] px-2.5 py-1.5 text-[11px] text-[var(--status-warn-fg)]">
                      Alasan reschedule: {app.wawancara.rescheduleReason}
                    </p>
                  )}
                </div>
              ) : (
                <p className="mt-4 text-xs text-[var(--ink-secondary)]">Belum dijadwalkan.</p>
              )}
            </div>

            {app.statusBerkas === 'Terverifikasi' &&
              app.wawancara &&
              app.wawancara.status === 'Dijadwalkan' &&
              !app.diumumkan &&
              pengesahan.status !== 'Disahkan' && (
                <div className="mt-4 grid grid-cols-2 gap-2 border-t border-[var(--border-default)] pt-3">
                  <button
                    type="button"
                    disabled={Boolean(busyChoice) || app.wawancara.konfirmasi === 'Hadir'}
                    onClick={() => handleConfirm('Hadir')}
                    className="btn-primary-sm"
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

          <section className="card flex h-full flex-col justify-between p-5 sm:p-6">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--ink-primary)]">
                  <Calendar className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
                  Upgrading &amp; Magang
                </h3>
                {hasMassUpgrading ? (
                  <span className="chip-blue tabular">{upgradingSchedules.length} sesi</span>
                ) : app.upgrading ? (
                  <StatusBadge
                    status={
                      app.upgrading.status === 'Lolos'
                        ? 'Selesai'
                        : app.upgrading.status || 'Dijadwalkan'
                    }
                  />
                ) : null}
              </div>

              {hasMassUpgrading ? (
                <div className="mt-3 space-y-2">
                  {upgradingSchedules.map((sesi) => {
                    const hits = getUpgradingConflicts(sesi);
                    const showTitle =
                      sesi.judul &&
                      sesi.judul.trim().toLowerCase() !== 'upgrading & magang';
                    return (
                      <div
                        key={sesi.id}
                        className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] px-3 py-2.5 text-xs"
                      >
                        {(showTitle || hits.length > 0) && (
                          <div className="mb-0.5 flex flex-wrap items-center justify-between gap-1.5">
                            {showTitle && (
                              <p className="font-semibold text-[var(--ink-primary)]">{sesi.judul}</p>
                            )}
                            {hits.length > 0 && (
                              <span className="chip-warn">
                                <AlertTriangle className="h-3 w-3" />
                                Bentrok kuliah
                              </span>
                            )}
                          </div>
                        )}
                        <p
                          className={`tabular ${
                            showTitle
                              ? 'text-[11px] font-medium text-[var(--ink-secondary)]'
                              : 'text-xs font-semibold text-[var(--ink-primary)]'
                          }`}
                        >
                          {formatIsoDateId(sesi.tanggal)} · {sesi.jam}
                        </p>
                        <p className="text-[11px] text-[var(--ink-muted)]">{sesi.ruang}</p>
                        {sesi.catatan && (
                          <p className="mt-1 text-[11px] text-[var(--ink-secondary)]">
                            {sesi.catatan}
                          </p>
                        )}
                        {hits.length > 0 && (
                          <p className="mt-1 text-[11px] font-medium text-[var(--status-warn-fg)]">
                            Kuliah: {hits.map((h) => h.mataKuliah).join(', ')}
                          </p>
                        )}
                      </div>
                    );
                  })}
                  {upgradingSchedules.some((s) => getUpgradingConflicts(s).length > 0) && (
                    <p className="pt-1 text-[11px] text-[var(--ink-muted)]">
                      Info bentrok bukan izin tidak hadir — konfirmasi ke Koordinator.
                    </p>
                  )}
                </div>
              ) : app.upgrading ? (
                <div className="mt-4 space-y-1">
                  <p className="tabular text-[15px] font-bold text-[var(--ink-primary)]">
                    {formatIsoDateId(app.upgrading.tanggal)}
                  </p>
                  <p className="tabular text-xs text-[var(--ink-secondary)]">
                    {app.upgrading.jam} · {app.upgrading.ruang}
                  </p>
                </div>
              ) : (
                <p className="mt-4 text-xs text-[var(--ink-secondary)]">
                  {app.statusBerkas === 'Terverifikasi'
                    ? 'Belum ada sesi upgrading diterbitkan.'
                    : 'Menunggu verifikasi berkas.'}
                </p>
              )}
            </div>
          </section>

          <section
            className={`flex h-full flex-col justify-between rounded-2xl border p-5 sm:p-6 md:col-span-2 lg:col-span-1 ${
              isLulus
                ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                : isTidakLulus
                ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)]'
                : 'border-[var(--border-default)] bg-white shadow-surface'
            }`}
          >
            <div>
              <h3 className="text-sm font-semibold text-[var(--ink-primary)]">Hasil Akhir</h3>
              {isLulus ? (
                <>
                  <p className="mt-4 text-[15px] font-semibold text-[var(--ink-primary)]">
                    Lolos Seleksi
                  </p>
                  <p className="mt-1 text-xs text-[var(--accent-ink)]">
                    Silakan pilih jadwal mengajar praktikum.
                  </p>
                </>
              ) : isTidakLulus ? (
                <>
                  <p className="mt-4 text-[15px] font-semibold text-[var(--status-danger-fg)]">
                    Tidak Lolos
                  </p>
                  <p className="mt-1 break-words text-xs text-[var(--status-danger-fg)]">
                    {app.catatanBerkas || 'Terima kasih telah mendaftar.'}
                  </p>
                </>
              ) : (
                <>
                  <p className="mt-4 text-[15px] font-semibold text-[var(--ink-primary)]">
                    Menunggu Pengumuman
                  </p>
                  <p className="mt-1 text-xs text-[var(--ink-secondary)]">
                    Seleksi sedang diproses.
                  </p>
                </>
              )}
            </div>
          </section>
        </div>

        {/* Ringkasan Jadwal Kuliah & Berkas PDF */}
        <div className="grid gap-4 md:grid-cols-2">
          <section className="card min-w-0 p-5 sm:p-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[var(--ink-primary)]">Jadwal Kuliah</h2>
              <button
                type="button"
                onClick={() => setSchedModalOpen(true)}
                className="focus-ring inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--accent-primary)] transition hover:bg-[var(--accent-soft)]"
              >
                <Pencil className="h-3.5 w-3.5" />
                Ubah
              </button>
            </div>
            {liveKuliah.length === 0 ? (
              <p className="mt-3 text-xs text-[var(--ink-secondary)]">Belum ada jadwal kuliah.</p>
            ) : (
              <ul className="mt-3 space-y-2 text-xs">
                {liveKuliah.map((j) => (
                  <li
                    key={j.id}
                    className="flex flex-col gap-1 rounded-xl bg-[var(--bg-canvas)] px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                  >
                    <span className="truncate font-medium text-[var(--ink-primary)]">
                      {j.mataKuliah}
                    </span>
                    <span className="tabular shrink-0 text-[var(--ink-secondary)]">
                      {j.hari}, {formatTimeDisplay(j.jamMulai, j.jamSelesai)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card min-w-0 p-5 sm:p-6">
            <div className="flex min-h-[28px] items-center">
              <h2 className="text-sm font-semibold text-[var(--ink-primary)]">Berkas</h2>
            </div>
            <div className="mt-3 space-y-2">
              {[
                { key: 'cv', label: 'CV', file: app.cvFile },
                { key: 'transkrip', label: 'Transkrip', file: app.transkripFile },
              ].map((d) => (
                <div
                  key={d.key}
                  className="flex items-center justify-between gap-3 rounded-xl bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 text-[var(--ink-primary)]">
                      <span className="font-semibold">{d.label}</span>
                      {d.file?.size && (
                        <span className="tabular text-[11px] text-[var(--ink-muted)]">
                          · {d.file.size}
                        </span>
                      )}
                    </p>
                    <p
                      title={d.file?.name || undefined}
                      className="mt-0.5 truncate text-[11px] text-[var(--ink-secondary)]"
                    >
                      {d.file?.name || '—'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!d.file}
                    onClick={() =>
                      setPreviewDoc({
                        label: d.label,
                        owner: currentUser?.nama,
                        applicationId: app.id,
                        docType: d.key,
                        fileMeta: d.file,
                      })
                    }
                    className="btn-ghost-blue shrink-0"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Lihat
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>

        {renderHistory()}
      </div>

      <MyScheduleModal open={schedModalOpen} onClose={() => setSchedModalOpen(false)} />
      <PdfViewerModal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        doc={previewDoc}
      />
    </DashboardLayout>
  );
}
