import React, { useEffect, useRef, useState } from 'react';
import {
  Search,
  Check,
  X as XIcon,
  Calendar,
  Eye,
  AlertCircle,
  AlertTriangle,
  Lock,
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge, Modal, Avatar, EmptyState } from '../../components/UI';
import PdfViewerModal from '../../components/PdfViewerModal';
import { useApp } from '../../context/AppContext';

export default function VerifikasiBerkasPage() {
  const {
    applicants,
    selectedPeriod,
    selectedPeriodId,
    loading,
    pengesahan,
    verifyBerkas,
    setInterviewSchedule,
    setUpgradingSchedule,
  } = useApp();
  const [previewDoc, setPreviewDoc] = useState(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('Semua');
  const [busyId, setBusyId] = useState('');
  const busyRef = useRef(false);

  // Schedule modal: { type: 'interview'|'upgrading', app }
  const [schedModal, setSchedModal] = useState(null);
  const [schedErr, setSchedErr] = useState('');
  const [savingSched, setSavingSched] = useState(false);
  const savingSchedRef = useRef(false);
  const [schedForm, setSchedForm] = useState({
    tanggal: '',
    jam: '',
    ruang: 'Lab System Development',
    pewawancara: 'Tim Seleksi Lab',
    status: 'Dijadwalkan',
  });

  // Reject note modal
  const [rejectModal, setRejectModal] = useState(null);
  const [rejectNote, setRejectNote] = useState('');
  const [rejectErr, setRejectErr] = useState('');
  const [savingReject, setSavingReject] = useState(false);
  const savingRejectRef = useRef(false);

  useEffect(() => {
    setQuery('');
    setFilter('Semua');
    setSchedModal(null);
    setSchedErr('');
    setRejectModal(null);
    setRejectNote('');
    setRejectErr('');
  }, [selectedPeriodId]);

  const isPeriodLocked = pengesahan.status === 'Disahkan';
  const verifiedCount = applicants.filter((a) => a.statusBerkas === 'Terverifikasi').length;
  const pendingCount = applicants.filter((a) => a.statusBerkas === 'Menunggu Verifikasi').length;

  const isLockedAssistant = () => isPeriodLocked;

  const q = query.trim().toLowerCase();
  const filtered = applicants.filter((a) => {
    const matchText = a.nama.toLowerCase().includes(q) || a.nim.toLowerCase().includes(q);
    const matchStatus = filter === 'Semua' || a.statusBerkas === filter;
    return matchText && matchStatus;
  });

  const openScheduleModal = (type, app) => {
    if (isPeriodLocked || loading || app.diumumkan) return;
    const existing = type === 'interview' ? app.wawancara : app.upgrading;
    setSchedErr('');
    setSchedForm({
      tanggal: existing?.tanggal || '',
      jam: existing?.jam || '09.00–10.00 WIB',
      ruang: existing?.ruang || 'Lab System Development',
      pewawancara: existing?.pewawancara || 'Tim Seleksi Lab',
      status: existing?.status === 'Lolos' ? 'Lolos' : 'Dijadwalkan',
    });
    setSchedModal({ type, app });
  };

  const handleSaveSchedule = async (e) => {
    e.preventDefault();
    if (!schedModal || savingSchedRef.current || savingSched) return;
    if (!schedForm.tanggal.trim() || !schedForm.jam.trim() || !schedForm.ruang.trim()) {
      return setSchedErr('Tanggal, waktu, dan ruangan wajib diisi.');
    }
    savingSchedRef.current = true;
    setSavingSched(true);
    setSchedErr('');
    try {
      const res =
        schedModal.type === 'interview'
          ? await setInterviewSchedule(schedModal.app.id, schedForm)
          : await setUpgradingSchedule(schedModal.app.id, schedForm);
      if (!res.ok) return setSchedErr(res.error);
      setSchedModal(null);
    } finally {
      savingSchedRef.current = false;
      setSavingSched(false);
    }
  };

  const handleApproveBerkas = async (item) => {
    if (busyRef.current || busyId || loading || item.statusBerkas === 'Terverifikasi') return;
    busyRef.current = true;
    setBusyId(item.id);
    try {
      await verifyBerkas(item.id, 'Terverifikasi');
    } finally {
      busyRef.current = false;
      setBusyId('');
    }
  };

  const handleConfirmReject = async (e) => {
    e.preventDefault();
    if (!rejectModal || savingRejectRef.current || savingReject) return;
    savingRejectRef.current = true;
    setSavingReject(true);
    setRejectErr('');
    try {
      const res = await verifyBerkas(rejectModal.id, 'Tidak Lolos', rejectNote);
      if (res.ok) {
        setRejectModal(null);
        setRejectNote('');
        setRejectErr('');
      } else {
        setRejectErr(res.error || 'Gagal menolak berkas.');
      }
    } finally {
      savingRejectRef.current = false;
      setSavingReject(false);
    }
  };

  return (
    <DashboardLayout
      role="koordinator"
      title="Verifikasi Berkas"
      subtitle={`${selectedPeriod?.nama ? `${selectedPeriod.nama} · ` : ''}${verifiedCount} terverifikasi · ${pendingCount} menunggu`}
    >
      <div className="space-y-5">
        {isPeriodLocked && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-success-fg)]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>
              Verifikasi berkas &amp; penjadwalan seleksi terkunci karena jadwal periode ini sudah
              disahkan Kepala Lab.
            </span>
          </div>
        )}

        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative w-full md:max-w-sm">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]" />
            <input
              type="search"
              aria-label="Cari pendaftar"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari nama atau NIM..."
              className="input-field pl-10"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {['Semua', 'Terverifikasi', 'Menunggu Verifikasi', 'Tidak Lolos'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setFilter(st)}
                className={`filter-pill ${
                  filter === st
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                    : 'border-[var(--border-default)] bg-white text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {st === 'Menunggu Verifikasi' ? 'Menunggu' : st}
              </button>
            ))}
          </div>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            title={applicants.length === 0 ? 'Belum ada pendaftar' : 'Pendaftar tidak ditemukan'}
            description={
              applicants.length === 0
                ? 'Data pendaftar dan berkas PDF asli akan tampil otomatis di sini.'
                : 'Coba ubah filter atau kata kunci pencarian.'
            }
          />
        ) : (
          <>
            {/* Desktop Table */}
            <section className="card hidden overflow-x-auto lg:block">
              <div className="min-w-[890px]">
                <div className="table-head grid grid-cols-[1.35fr_126px_162px_208px_148px] items-center gap-3 px-6 py-3">
                  <span>Pendaftar</span>
                  <span>Status</span>
                  <span>Berkas PDF</span>
                  <span>Penjadwalan</span>
                  <span className="text-right">Keputusan</span>
                </div>

                <div className="divide-y divide-[var(--border-default)]">
                  {filtered.map((item) => {
                    const locked = isLockedAssistant(item.userId);
                    const isVerified = item.statusBerkas === 'Terverifikasi';
                    const schedDisabled = isPeriodLocked || loading || Boolean(item.diumumkan);
                    return (
                      <div
                        key={item.id}
                        className="grid grid-cols-[1.35fr_126px_162px_208px_148px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar name={item.nama} tone="blue" />
                          <div className="min-w-0 leading-tight">
                            <p className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                              {item.nama}
                            </p>
                            <p className="tabular mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                              {item.nim}
                            </p>
                            {item.statusBerkas === 'Tidak Lolos' && item.catatanBerkas && (
                              <p className="mt-0.5 truncate text-[11px] text-[var(--status-danger-fg)]">
                                {item.catatanBerkas}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge
                            status={
                              item.statusBerkas === 'Menunggu Verifikasi'
                                ? 'Menunggu'
                                : item.statusBerkas
                            }
                          />
                          {isVerified && item.wawancara?.konfirmasi === 'Reschedule' && (
                            <StatusBadge status="Reschedule" />
                          )}
                          {isVerified && item.wawancara?.konfirmasi === 'Hadir' && (
                            <StatusBadge status="Hadir" />
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewDoc({
                                label: 'CV',
                                owner: item.nama,
                                applicationId: item.id,
                                docType: 'cv',
                                fileMeta: item.cvFile,
                              })
                            }
                            className="btn-ghost-blue"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            CV
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewDoc({
                                label: 'Transkrip',
                                owner: item.nama,
                                applicationId: item.id,
                                docType: 'transkrip',
                                fileMeta: item.transkripFile,
                              })
                            }
                            className="btn-ghost-blue"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Transkrip
                          </button>
                        </div>

                        <div className="min-w-0 space-y-1">
                          {isVerified ? (
                            <>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={schedDisabled}
                                  onClick={() => openScheduleModal('interview', item)}
                                  className="btn-action"
                                  title={
                                    item.diumumkan
                                      ? 'Terkunci karena hasil sudah diumumkan'
                                      : 'Atur / reschedule wawancara'
                                  }
                                >
                                  <Calendar className="h-3.5 w-3.5" />
                                  Wawancara
                                </button>
                                <button
                                  type="button"
                                  disabled={schedDisabled}
                                  onClick={() => openScheduleModal('upgrading', item)}
                                  className="btn-action"
                                  title={
                                    item.diumumkan
                                      ? 'Terkunci karena hasil sudah diumumkan'
                                      : 'Atur jadwal upgrading'
                                  }
                                >
                                  Upgrading
                                </button>
                              </div>
                              {(item.wawancara || item.upgrading) && (
                                <p className="tabular truncate text-[10px] text-[var(--ink-muted)]">
                                  {item.wawancara ? `W: ${item.wawancara.tanggal}` : ''}
                                  {item.wawancara && item.upgrading ? ' · ' : ''}
                                  {item.upgrading ? `U: ${item.upgrading.tanggal}` : ''}
                                </p>
                              )}
                            </>
                          ) : (
                            <span className="text-xs text-[var(--ink-muted)]">—</span>
                          )}
                        </div>

                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={isPeriodLocked || loading || Boolean(busyId) || isVerified}
                            onClick={() => handleApproveBerkas(item)}
                            title={isVerified ? 'Berkas sudah terverifikasi' : 'Loloskan berkas'}
                            className="btn-ghost-blue"
                          >
                            <Check className="h-3.5 w-3.5" />
                            {busyId === item.id ? '…' : 'Lolos'}
                          </button>
                          <button
                            type="button"
                            disabled={locked || loading || Boolean(busyId)}
                            onClick={() => {
                              setRejectErr('');
                              setRejectNote(item.catatanBerkas || '');
                              setRejectModal(item);
                            }}
                            title={locked ? 'Jadwal asisten sudah disahkan' : 'Tolak berkas'}
                            className="btn-danger-outline"
                          >
                            <XIcon className="h-3.5 w-3.5" />
                            Tolak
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
              {filtered.map((item) => {
                const locked = isLockedAssistant(item.userId);
                return (
                  <div key={item.id} className="card space-y-3 p-4">
                    <div className="flex items-center gap-3">
                      <Avatar name={item.nama} tone="blue" size="sm" />
                      <div className="min-w-0 flex-1 leading-tight">
                        <p className="truncate text-sm font-bold text-[var(--ink-primary)]">
                          {item.nama}
                        </p>
                        <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                          {item.nim}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge
                        status={
                          item.statusBerkas === 'Menunggu Verifikasi'
                            ? 'Menunggu'
                            : item.statusBerkas
                        }
                      />
                      {item.statusBerkas === 'Terverifikasi' &&
                        item.wawancara?.konfirmasi === 'Reschedule' && (
                          <StatusBadge status="Reschedule" />
                        )}
                      {item.statusBerkas === 'Terverifikasi' &&
                        item.wawancara?.konfirmasi === 'Hadir' && (
                          <StatusBadge status="Hadir" />
                        )}
                    </div>

                    {item.statusBerkas === 'Tidak Lolos' && item.catatanBerkas && (
                      <p className="rounded-lg bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-fg)]">
                        Catatan: {item.catatanBerkas}
                      </p>
                    )}

                    {(item.wawancara || item.upgrading) && (
                      <div className="tabular space-y-1 rounded-xl bg-[var(--bg-canvas)] px-3 py-2 text-[11px] text-[var(--ink-secondary)]">
                        {item.wawancara && (
                          <p>
                            Wawancara: <strong>{item.wawancara.tanggal}</strong> ·{' '}
                            {item.wawancara.jam}
                          </p>
                        )}
                        {item.upgrading && (
                          <p>
                            Upgrading: <strong>{item.upgrading.tanggal}</strong> ·{' '}
                            {item.upgrading.jam}
                          </p>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewDoc({
                            label: 'CV',
                            owner: item.nama,
                            applicationId: item.id,
                            docType: 'cv',
                            fileMeta: item.cvFile,
                          })
                        }
                        className="btn-ghost-blue w-full"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Lihat CV
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewDoc({
                            label: 'Transkrip',
                            owner: item.nama,
                            applicationId: item.id,
                            docType: 'transkrip',
                            fileMeta: item.transkripFile,
                          })
                        }
                        className="btn-ghost-blue w-full"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Transkrip
                      </button>
                    </div>

                    {item.statusBerkas === 'Terverifikasi' && (
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={isPeriodLocked || loading || Boolean(item.diumumkan)}
                          onClick={() => openScheduleModal('interview', item)}
                          className="btn-action w-full"
                        >
                          Wawancara
                        </button>
                        <button
                          type="button"
                          disabled={isPeriodLocked || loading || Boolean(item.diumumkan)}
                          onClick={() => openScheduleModal('upgrading', item)}
                          className="btn-action w-full"
                        >
                          Upgrading
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2 border-t border-[var(--border-default)] pt-3">
                      <button
                        type="button"
                        disabled={
                          isPeriodLocked ||
                          loading ||
                          Boolean(busyId) ||
                          item.statusBerkas === 'Terverifikasi'
                        }
                        onClick={() => handleApproveBerkas(item)}
                        className="btn-primary min-h-[36px] rounded-lg px-3 py-1.5 text-xs"
                      >
                        <Check className="h-3.5 w-3.5" />
                        {busyId === item.id ? '…' : 'Lolos'}
                      </button>
                      <button
                        type="button"
                        disabled={locked || loading || Boolean(busyId)}
                        onClick={() => {
                          setRejectErr('');
                          setRejectNote(item.catatanBerkas || '');
                          setRejectModal(item);
                        }}
                        className="btn-danger-outline w-full"
                      >
                        <XIcon className="h-3.5 w-3.5" />
                        Tolak
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
          </>
        )}
      </div>

      {/* Real PDF Viewer */}
      <PdfViewerModal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        doc={previewDoc}
      />

      {/* Modal Jadwal Wawancara / Upgrading */}
      <Modal
        open={Boolean(schedModal)}
        onClose={savingSched ? () => {} : () => setSchedModal(null)}
        title={
          schedModal?.type === 'interview'
            ? `Jadwal Wawancara · ${schedModal?.app?.nama || ''}`
            : `Jadwal Upgrading · ${schedModal?.app?.nama || ''}`
        }
      >
        <form onSubmit={handleSaveSchedule} className="space-y-4" noValidate>
          {schedErr && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{schedErr}</span>
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="sch-tgl" className="mb-1.5 block text-xs font-semibold">
                Tanggal
              </label>
              <input
                id="sch-tgl"
                type="date"
                value={schedForm.tanggal}
                onChange={(e) => setSchedForm({ ...schedForm, tanggal: e.target.value })}
                className="input-field tabular"
                required
              />
            </div>
            <div>
              <label htmlFor="sch-jam" className="mb-1.5 block text-xs font-semibold">
                Waktu
              </label>
              <input
                id="sch-jam"
                type="text"
                maxLength={30}
                value={schedForm.jam}
                onChange={(e) => setSchedForm({ ...schedForm, jam: e.target.value })}
                placeholder="09.00–09.30 WIB"
                className="input-field tabular"
                required
              />
            </div>
          </div>
          <div>
            <label htmlFor="sch-ruang" className="mb-1.5 block text-xs font-semibold">
              Ruangan
            </label>
            <input
              id="sch-ruang"
              type="text"
              maxLength={50}
              value={schedForm.ruang}
              onChange={(e) => setSchedForm({ ...schedForm, ruang: e.target.value })}
              className="input-field"
              required
            />
          </div>
          {schedModal?.type === 'interview' && (
            <div>
              <label htmlFor="sch-pew" className="mb-1.5 block text-xs font-semibold">
                Pewawancara
              </label>
              <input
                id="sch-pew"
                type="text"
                maxLength={60}
                value={schedForm.pewawancara}
                onChange={(e) => setSchedForm({ ...schedForm, pewawancara: e.target.value })}
                className="input-field"
              />
            </div>
          )}
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={savingSched}
              onClick={() => setSchedModal(null)}
              className="btn-outline w-full sm:w-auto"
            >
              Batal
            </button>
            <button type="submit" disabled={savingSched} className="btn-primary w-full sm:w-auto">
              {savingSched ? 'Menyimpan…' : 'Simpan Jadwal'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Tolak Berkas */}
      <Modal
        open={Boolean(rejectModal)}
        onClose={
          savingReject
            ? () => {}
            : () => {
                setRejectModal(null);
                setRejectErr('');
              }
        }
        title={`Tolak Berkas · ${rejectModal?.nama || ''}`}
      >
        <form onSubmit={handleConfirmReject} className="space-y-4">
          {rejectModal?.statusKelulusan === 'Lulus' && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-warn-fg)]"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Peserta berstatus Lulus. Menolak berkas akan membatalkan kelulusan dan menghapus
                seluruh pilihan jadwal mengajarnya di periode ini.
              </span>
            </div>
          )}
          {rejectErr && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{rejectErr}</span>
            </div>
          )}
          <div>
            <label htmlFor="rej-note" className="mb-1.5 block text-xs font-semibold">
              Alasan Penolakan (Opsional)
            </label>
            <textarea
              id="rej-note"
              rows={3}
              maxLength={200}
              disabled={savingReject}
              value={rejectNote}
              onChange={(e) => setRejectNote(e.target.value)}
              placeholder="Contoh: Transkrip belum terbaru."
              className="input-field"
            />
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={savingReject}
              onClick={() => {
                setRejectModal(null);
                setRejectErr('');
              }}
              className="btn-outline w-full sm:w-auto"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={savingReject}
              className="btn-danger-solid w-full sm:w-auto"
            >
              {savingReject ? 'Menyimpan…' : 'Tolak Berkas'}
            </button>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  );
}
