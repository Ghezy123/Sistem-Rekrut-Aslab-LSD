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
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge, Modal, Avatar, EmptyState } from '../../components/UI';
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
    pengesahan,
    verifyBerkas,
  } = useApp();

  const [previewDoc, setPreviewDoc] = useState(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('Semua');
  const [busyId, setBusyId] = useState('');
  const busyRef = useRef(false);

  const [compareModal, setCompareModal] = useState(null);

  const [rejectModal, setRejectModal] = useState(null);
  const [rejectNote, setRejectNote] = useState('');
  const [rejectErr, setRejectErr] = useState('');
  const [savingReject, setSavingReject] = useState(false);
  const savingRejectRef = useRef(false);

  useEffect(() => {
    setQuery('');
    setFilter('Semua');
    setCompareModal(null);
    setRejectModal(null);
    setRejectNote('');
    setRejectErr('');
  }, [selectedPeriodId]);

  const earliestUpgradingMs = useMemo(
    () => getEarliestUpgradingMs(upgradingSchedules),
    [upgradingSchedules]
  );

  const isPeriodLocked = pengesahan.status === 'Disahkan';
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
      subtitle={selectedPeriod?.nama ? `Periode ${selectedPeriod.nama}` : undefined}
    >
      <div className="space-y-5">
        {isPeriodLocked && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-success-fg)]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>Terkunci — jadwal periode ini sudah disahkan.</span>
          </div>
        )}

        {/* Search & Filter */}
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
            {[
              { key: 'Semua', label: 'Semua', count: applicants.length },
              { key: 'Terverifikasi', label: 'Terverifikasi', count: verifiedCount },
              {
                key: 'Menunggu Verifikasi',
                label: 'Menunggu',
                count: pendingCount,
                warn: pendingCount > 0,
              },
              { key: 'Tidak Lolos', label: 'Tidak Lolos', count: rejectedCount },
            ].map((st) => {
              const active = filter === st.key;
              return (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => setFilter(st.key)}
                  className={`filter-pill gap-2 ${
                    active
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                      : 'border-[var(--border-default)] bg-white text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <span>{st.label}</span>
                  <span
                    className={`tabular rounded-full px-1.5 py-0.5 text-[11px] font-medium ${
                      active
                        ? 'bg-white/20 text-white'
                        : st.warn
                        ? 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
                    }`}
                  >
                    {st.count}
                  </span>
                </button>
              );
            })}
          </div>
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
              <div className="min-w-[760px]">
                <div className="table-head grid grid-cols-[1.5fr_132px_256px_156px] items-center gap-3 px-6 py-3">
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
                        className="grid grid-cols-[1.5fr_132px_256px_156px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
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
                            {modifiedLate && (
                              <span
                                title="Jadwal kuliah diubah setelah jadwal upgrading terbit"
                                className="chip-warn mt-1"
                              >
                                <AlertTriangle className="h-3 w-3" />
                                Jadwal diubah
                              </span>
                            )}
                            {item.statusBerkas === 'Tidak Lolos' && item.catatanBerkas && (
                              <p
                                className="mt-0.5 truncate text-[11px] text-[var(--status-danger-fg)]"
                                title={item.catatanBerkas}
                              >
                                {item.catatanBerkas}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center">
                          <StatusBadge
                            status={
                              item.statusBerkas === 'Menunggu Verifikasi'
                                ? 'Menunggu'
                                : item.statusBerkas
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
                            title={isVerified ? 'Berkas sudah terverifikasi' : 'Loloskan berkas'}
                            className="btn-ghost-blue"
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
                            title={isPeriodLocked ? 'Jadwal asisten sudah disahkan' : 'Tolak berkas'}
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
                const isVerified = item.statusBerkas === 'Terverifikasi';
                const modifiedLate = isModifiedAfterUpgrading(item, earliestUpgradingMs);
                return (
                  <div key={item.id} className="card space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar name={item.nama} tone="blue" size="sm" />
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
              rows={3}
              maxLength={200}
              disabled={savingReject}
              value={rejectNote}
              onChange={(e) => setRejectNote(e.target.value)}
              placeholder="Contoh: Transkrip belum terbaru."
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
    </DashboardLayout>
  );
}
