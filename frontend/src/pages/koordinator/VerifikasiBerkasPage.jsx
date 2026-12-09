import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Check,
  X as XIcon,
  Eye,
  AlertCircle,
  AlertTriangle,
  Lock,
  BookOpen,
  MessageSquare,
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge, Modal, AlertPopupModal, Avatar, EmptyState } from '../../components/UI';
import PdfViewerModal from '../../components/PdfViewerModal';
import ScheduleCompareModal, {
  getEarliestUpgradingMs,
  isModifiedAfterUpgrading,
} from '../../components/ScheduleCompareModal';
import { useApp } from '../../context/AppContext';

export default function VerifikasiBerkasPage() {
  const {
    applicants,
    upgradingSchedules,
    selectedPeriod,
    selectedPeriodId,
    loading,
    verifyBerkas,
    saveApplicationFeedback,
  } = useApp();

  const [previewDoc, setPreviewDoc] = useState(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('Semua');
  const [busyId, setBusyId] = useState('');
  const busyRef = useRef(false);

  const [compareModal, setCompareModal] = useState(null);

  const [rejectModal, setRejectModal] = useState(null);
  const [rejectNote, setRejectNote] = useState('');
  const [rejectFeedback, setRejectFeedback] = useState('');
  const [rejectErr, setRejectErr] = useState('');
  const [savingReject, setSavingReject] = useState(false);
  const savingRejectRef = useRef(false);

  const [feedbackModal, setFeedbackModal] = useState(null);
  const [feedbackText, setFeedbackText] = useState('');
  const [savingFeedback, setSavingFeedback] = useState(false);
  const savingFeedbackRef = useRef(false);

  useEffect(() => {
    setQuery('');
    setFilter('Semua');
    setCompareModal(null);
    setRejectModal(null);
    setRejectNote('');
    setRejectFeedback('');
    setFeedbackModal(null);
    setFeedbackText('');
    setRejectErr('');
  }, [selectedPeriodId]);

  const earliestUpgradingMs = useMemo(
    () => getEarliestUpgradingMs(upgradingSchedules),
    [upgradingSchedules]
  );

  const isPeriodLocked = Boolean(selectedPeriod?.isFinalized);
  const verifiedCount = applicants.filter((a) => a.statusBerkas === 'Terverifikasi').length;
  const pendingCount = applicants.filter((a) => a.statusBerkas === 'Menunggu Verifikasi').length;
  const rejectedCount = applicants.filter((a) => a.statusBerkas === 'Tidak Lolos').length;

  const q = query.trim().toLowerCase();
  const filtered = applicants.filter((a) => {
    const matchText = a.nama.toLowerCase().includes(q) || a.nim.toLowerCase().includes(q);
    const matchStatus = filter === 'Semua' || a.statusBerkas === filter;
    return matchText && matchStatus;
  });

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
      const res = await verifyBerkas(rejectModal.id, 'Tidak Lolos', rejectNote, rejectFeedback);
      if (res.ok) {
        setRejectModal(null);
        setRejectNote('');
        setRejectFeedback('');
        setRejectErr('');
      } else {
        setRejectErr(res.error || 'Gagal menolak berkas.');
      }
    } finally {
      savingRejectRef.current = false;
      setSavingReject(false);
    }
  };

  const handleSaveFeedback = async (e) => {
    e.preventDefault();
    if (!feedbackModal || savingFeedbackRef.current || savingFeedback) return;
    savingFeedbackRef.current = true;
    setSavingFeedback(true);
    try {
      const res = await saveApplicationFeedback(feedbackModal.id, {
        feedbackBerkas: feedbackText.trim(),
      });
      if (res?.ok) {
        setFeedbackModal(null);
        setFeedbackText('');
      }
    } finally {
      savingFeedbackRef.current = false;
      setSavingFeedback(false);
    }
  };

  return (
    <DashboardLayout
      role="koordinator"
      title="Verifikasi Berkas"
      subtitle={selectedPeriod?.nama ? `Periode ${selectedPeriod.nama}` : undefined}
    >
      <div className="space-y-5">
        {isPeriodLocked && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-success-fg)]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>Periode OR ini sudah selesai dan terkunci.</span>
          </div>
        )}

        {/* Search & Filter */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-sm">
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
          <select
            aria-label="Filter status berkas"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="input-field w-full pr-8 sm:w-auto sm:min-w-[196px]"
          >
            <option value="Semua">Semua Status ({applicants.length})</option>
            <option value="Terverifikasi">Terverifikasi ({verifiedCount})</option>
            <option value="Menunggu Verifikasi">Menunggu ({pendingCount})</option>
            <option value="Tidak Lolos">Tidak Lolos ({rejectedCount})</option>
          </select>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            title={applicants.length === 0 ? 'Belum ada pendaftar' : 'Pendaftar tidak ditemukan'}
            description={
              applicants.length === 0
                ? 'Belum ada pendaftar di periode ini.'
                : 'Ubah filter atau kata kunci pencarian.'
            }
          />
        ) : (
          <>
            {/* Desktop Table */}
            <section className="card hidden overflow-x-auto lg:block">
              <div className="min-w-[820px]">
                <div className="table-head grid grid-cols-[minmax(190px,1.3fr)_minmax(120px,0.75fr)_minmax(272px,1.25fr)_128px] items-center gap-3 px-6 py-3">
                  <span>Pendaftar</span>
                  <span>Status</span>
                  <span>Berkas &amp; Jadwal</span>
                  <span className="text-right">Keputusan</span>
                </div>

                <div className="divide-y divide-[var(--border-default)]">
                  {filtered.map((item) => {
                    const isVerified = item.statusBerkas === 'Terverifikasi';
                    const modifiedLate = isModifiedAfterUpgrading(item, earliestUpgradingMs);
                    return (
                      <div
                        key={item.id}
                        className="grid grid-cols-[minmax(190px,1.3fr)_minmax(120px,0.75fr)_minmax(272px,1.25fr)_128px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar name={item.nama} src={item.avatarUrl} tone="blue" />
                          <div className="min-w-0 leading-tight">
                            <div className="flex items-center gap-1.5">
                              <p
                                title={item.nama}
                                className="truncate text-[13px] font-semibold text-[var(--ink-primary)]"
                              >
                                {item.nama}
                              </p>
                              {modifiedLate && (
                                <span
                                  title="Jadwal kuliah diubah setelah jadwal upgrading terbit"
                                  className="inline-flex shrink-0 text-[var(--status-warn-fg)]"
                                  aria-label="Jadwal kuliah diubah setelah jadwal upgrading terbit"
                                >
                                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                                </span>
                              )}
                            </div>
                            <p className="tabular mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                              {item.nim}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center">
                          <StatusBadge
                            status={
                              item.statusBerkas === 'Menunggu Verifikasi'
                                ? 'Menunggu'
                                : item.statusBerkas
                            }
                            title={
                              item.statusBerkas === 'Tidak Lolos' && item.catatanBerkas
                                ? `Alasan: ${item.catatanBerkas}`
                                : undefined
                            }
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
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
                            className="btn-ghost-blue px-2.5"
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
                            className="btn-ghost-blue px-2.5"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Transkrip
                          </button>
                          <button
                            type="button"
                            onClick={() => setCompareModal(item)}
                            className="btn-action px-2.5"
                            title="Lihat jadwal kuliah (awal vs aktif)"
                          >
                            <BookOpen className="h-3.5 w-3.5" />
                            Jadwal
                          </button>
                        </div>

                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={isPeriodLocked || loading || Boolean(busyId) || isVerified}
                            onClick={() => handleApproveBerkas(item)}
                            title={isVerified ? 'Berkas sudah terverifikasi' : 'Lolos'}
                            aria-label={`Lolos ${item.nama}`}
                            className="btn-ghost-blue w-9 px-0"
                          >
                            {busyId === item.id ? '…' : <Check className="h-3.5 w-3.5" />}
                          </button>
                          <button
                            type="button"
                            disabled={isPeriodLocked || loading || Boolean(busyId)}
                            onClick={() => {
                              setFeedbackText(item.feedbackBerkas || '');
                              setFeedbackModal(item);
                            }}
                            title={
                              item.feedbackBerkas
                                ? `Catatan internal: ${item.feedbackBerkas}`
                                : 'Tambah catatan internal berkas'
                            }
                            className={`btn-outline w-9 px-0 ${
                              item.feedbackBerkas
                                ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                                : ''
                            }`}
                            aria-label={`Catatan internal ${item.nama}`}
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isPeriodLocked || loading || Boolean(busyId)}
                            onClick={() => {
                              setRejectErr('');
                              setRejectNote(item.catatanBerkas || '');
                              setRejectFeedback(item.feedbackBerkas || '');
                              setRejectModal(item);
                            }}
                            title={isPeriodLocked ? 'Jadwal asisten sudah disahkan' : 'Tolak'}
                            aria-label={`Tolak ${item.nama}`}
                            className="btn-danger-outline w-9 px-0"
                          >
                            <XIcon className="h-3.5 w-3.5" />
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
                const isVerified = item.statusBerkas === 'Terverifikasi';
                const modifiedLate = isModifiedAfterUpgrading(item, earliestUpgradingMs);
                return (
                  <div key={item.id} className="card space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar name={item.nama} src={item.avatarUrl} tone="blue" size="sm" />
                        <div className="min-w-0 leading-tight">
                          <p className="truncate text-sm font-semibold text-[var(--ink-primary)]">
                            {item.nama}
                          </p>
                          <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                            {item.nim}
                          </p>
                        </div>
                      </div>
                      <StatusBadge
                        status={
                          item.statusBerkas === 'Menunggu Verifikasi'
                            ? 'Menunggu'
                            : item.statusBerkas
                        }
                      />
                    </div>

                    {modifiedLate && (
                      <span className="chip-warn">
                        <AlertTriangle className="h-3 w-3" />
                        Jadwal diubah
                      </span>
                    )}

                    {item.statusBerkas === 'Tidak Lolos' && item.catatanBerkas && (
                      <p className="rounded-lg bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-fg)]">
                        Catatan: {item.catatanBerkas}
                      </p>
                    )}

                    <div className="grid grid-cols-3 gap-2">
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
                        className="btn-ghost-blue w-full"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Transkrip
                      </button>
                      <button
                        type="button"
                        onClick={() => setCompareModal(item)}
                        className="btn-action w-full"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        Jadwal
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2 border-t border-[var(--border-default)] pt-3">
                      <button
                        type="button"
                        disabled={isPeriodLocked || loading || Boolean(busyId) || isVerified}
                        onClick={() => handleApproveBerkas(item)}
                        className="btn-primary-sm w-full"
                      >
                        <Check className="h-3.5 w-3.5" />
                        {busyId === item.id ? '…' : 'Lolos'}
                      </button>
                      <button
                        type="button"
                        disabled={isPeriodLocked || loading || Boolean(busyId)}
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

      <PdfViewerModal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        doc={previewDoc}
      />

      <ScheduleCompareModal
        applicant={compareModal}
        onClose={() => setCompareModal(null)}
        modifiedAfterUpgrading={isModifiedAfterUpgrading(compareModal, earliestUpgradingMs)}
      />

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
                Peserta ini berstatus Lulus. Menolak berkas akan membatalkan kelulusan dan menghapus
                jadwal mengajarnya.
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
              rows={2}
              maxLength={200}
              disabled={savingReject}
              value={rejectNote}
              onChange={(e) => setRejectNote(e.target.value)}
              placeholder="Contoh: Transkrip belum terbaru."
              className="input-field"
            />
          </div>
          <div>
            <label htmlFor="rej-fb" className="mb-1.5 block text-xs font-semibold">
              Feedback Internal Koordinator (Opsional)
            </label>
            <textarea
              id="rej-fb"
              rows={2}
              maxLength={500}
              disabled={savingReject}
              value={rejectFeedback}
              onChange={(e) => setRejectFeedback(e.target.value)}
              placeholder="Catatan khusus internal (tidak ditampilkan ke mahasiswa)."
              className="input-field"
            />
          </div>
          <div className="modal-footer">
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

      <Modal
        open={Boolean(feedbackModal)}
        onClose={() => {
          if (savingFeedback) return;
          setFeedbackModal(null);
        }}
        title={`Feedback Berkas · ${feedbackModal?.nama || ''}`}
      >
        <form onSubmit={handleSaveFeedback} className="space-y-4">
          <p className="text-xs text-[var(--ink-secondary)]">
            Catatan internal untuk pertimbangan seleksi &amp; kelulusan (tidak tampil ke mahasiswa).
          </p>
          <div>
            <label htmlFor="fb-berkas-text" className="mb-1.5 block text-xs font-semibold">
              Catatan / Feedback Internal
            </label>
            <textarea
              id="fb-berkas-text"
              rows={3}
              maxLength={500}
              disabled={savingFeedback}
              value={feedbackText}
              onChange={(e) => setFeedbackText(e.target.value)}
              placeholder="Contoh: CV rapi, pengalaman organisasi relevan, nilai praktikum bagus."
              className="input-field"
            />
          </div>
          <div className="modal-footer">
            <button
              type="button"
              disabled={savingFeedback}
              onClick={() => setFeedbackModal(null)}
              className="btn-outline w-full sm:w-auto"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={savingFeedback}
              className="btn-primary w-full sm:w-auto"
            >
              {savingFeedback ? 'Menyimpan…' : 'Simpan Catatan'}
            </button>
          </div>
        </form>
      </Modal>

      <AlertPopupModal
        open={Boolean(rejectErr)}
        onClose={() => setRejectErr('')}
        title="Gagal Menolak Berkas"
        message={rejectErr}
        tone="danger"
      />
    </DashboardLayout>
  );
}
