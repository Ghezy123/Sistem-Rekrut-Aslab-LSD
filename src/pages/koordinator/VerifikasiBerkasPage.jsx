import React, { useState } from 'react';
import { Search, Check, X as XIcon, Calendar, Eye } from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge, Modal, Avatar, EmptyState } from '../../components/UI';
import PdfViewerModal from '../../components/PdfViewerModal';
import { useApp } from '../../context/AppContext';

export default function VerifikasiBerkasPage() {
  const { applicants, verifyBerkas, setInterviewSchedule, setUpgradingSchedule } = useApp();
  const [previewDoc, setPreviewDoc] = useState(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('Semua');

  // Schedule modal: { type: 'interview'|'upgrading', app }
  const [schedModal, setSchedModal] = useState(null);
  const [schedForm, setSchedForm] = useState({
    tanggal: '',
    jam: '',
    ruang: 'Lab System Development',
    pewawancara: 'Tim Seleksi Lab',
  });

  // Reject note modal
  const [rejectModal, setRejectModal] = useState(null);
  const [rejectNote, setRejectNote] = useState('');

  const verifiedCount = applicants.filter((a) => a.statusBerkas === 'Terverifikasi').length;
  const pendingCount = applicants.filter((a) => a.statusBerkas === 'Menunggu Verifikasi').length;

  const filtered = applicants.filter((a) => {
    const matchText =
      a.nama.toLowerCase().includes(query.toLowerCase()) ||
      a.nim.toLowerCase().includes(query.toLowerCase());
    const matchStatus = filter === 'Semua' || a.statusBerkas === filter;
    return matchText && matchStatus;
  });

  const openScheduleModal = (type, app) => {
    const existing = type === 'interview' ? app.wawancara : app.upgrading;
    setSchedForm({
      tanggal: existing?.tanggal || '',
      jam: existing?.jam || '09.00–10.00 WIB',
      ruang: existing?.ruang || 'Lab System Development',
      pewawancara: existing?.pewawancara || 'Tim Seleksi Lab',
    });
    setSchedModal({ type, app });
  };

  const handleSaveSchedule = async (e) => {
    e.preventDefault();
    if (!schedModal || !schedForm.tanggal.trim() || !schedForm.jam.trim()) return;
    if (schedModal.type === 'interview') {
      await setInterviewSchedule(schedModal.app.id, schedForm);
    } else {
      await setUpgradingSchedule(schedModal.app.id, schedForm);
    }
    setSchedModal(null);
  };

  const handleConfirmReject = async (e) => {
    e.preventDefault();
    if (!rejectModal) return;
    await verifyBerkas(rejectModal.id, 'Tidak Lolos', rejectNote);
    setRejectModal(null);
    setRejectNote('');
  };

  return (
    <DashboardLayout
      role="koordinator"
      title="Verifikasi Berkas"
      subtitle={`${verifiedCount} terverifikasi · ${pendingCount} menunggu`}
    >
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]" />
            <input
              type="search"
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
            title="Belum ada pendaftar"
            description="Data pendaftar dan berkas PDF asli akan tampil otomatis di sini."
          />
        ) : (
          <>
            {/* Desktop Table */}
            <section className="card hidden overflow-x-auto lg:block">
              <div className="min-w-[820px]">
                <div className="grid grid-cols-[1.35fr_130px_170px_170px_160px] border-b border-[var(--border-default)] bg-[var(--bg-canvas)] px-6 py-3.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                  <span>Pendaftar</span>
                  <span>Status</span>
                  <span>Berkas PDF</span>
                  <span>Penjadwalan</span>
                  <span className="text-right">Keputusan</span>
                </div>

                <div className="divide-y divide-[var(--border-default)]">
                  {filtered.map((item) => (
                    <div
                      key={item.id}
                      className="grid grid-cols-[1.35fr_130px_170px_170px_160px] items-center gap-3 px-6 py-4 transition hover:bg-[var(--bg-canvas)]"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar name={item.nama} tone="blue" />
                        <div className="min-w-0">
                          <p className="truncate font-display text-sm font-bold text-[var(--ink-primary)]">
                            {item.nama}
                          </p>
                          <p className="font-mono tabular text-xs text-[var(--ink-secondary)]">
                            {item.nim}
                          </p>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <StatusBadge
                          status={
                            item.statusBerkas === 'Menunggu Verifikasi'
                              ? 'Menunggu'
                              : item.statusBerkas
                          }
                        />
                        {item.wawancara?.konfirmasi === 'Reschedule' && (
                          <div>
                            <StatusBadge status="Reschedule" />
                          </div>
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
                      </div>

                      <div className="flex items-center gap-1.5">
                        {item.statusBerkas === 'Terverifikasi' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => openScheduleModal('interview', item)}
                              className="btn-outline min-h-[36px] px-2.5 py-1 text-[11px]"
                              title="Atur / reschedule wawancara"
                            >
                              <Calendar className="h-3 w-3" />
                              Wawancara
                            </button>
                            <button
                              type="button"
                              onClick={() => openScheduleModal('upgrading', item)}
                              className="btn-outline min-h-[36px] px-2.5 py-1 text-[11px]"
                              title="Atur jadwal upgrading"
                            >
                              Upgrading
                            </button>
                          </>
                        ) : (
                          <span className="text-xs text-[var(--ink-muted)]">—</span>
                        )}
                      </div>

                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => verifyBerkas(item.id, 'Terverifikasi')}
                          className="btn-ghost-blue px-2.5"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Lolos
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejectNote(item.catatanBerkas || '');
                            setRejectModal(item);
                          }}
                          className="btn-danger-outline px-2.5"
                        >
                          <XIcon className="h-3.5 w-3.5" />
                          Tolak
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* Mobile Cards */}
            <section className="space-y-3 lg:hidden">
              {filtered.map((item) => (
                <div key={item.id} className="card space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar name={item.nama} tone="blue" />
                      <div className="min-w-0">
                        <p className="truncate font-display text-sm font-bold">{item.nama}</p>
                        <p className="font-mono tabular text-xs text-[var(--ink-secondary)]">
                          {item.nim}
                        </p>
                      </div>
                    </div>
                    <StatusBadge
                      status={
                        item.statusBerkas === 'Menunggu Verifikasi' ? 'Menunggu' : item.statusBerkas
                      }
                    />
                  </div>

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
                      Transkrip
                    </button>
                  </div>

                  {item.statusBerkas === 'Terverifikasi' && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => openScheduleModal('interview', item)}
                        className="btn-outline min-h-[38px] text-xs"
                      >
                        Jadwal Wawancara
                      </button>
                      <button
                        type="button"
                        onClick={() => openScheduleModal('upgrading', item)}
                        className="btn-outline min-h-[38px] text-xs"
                      >
                        Jadwal Upgrading
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => verifyBerkas(item.id, 'Terverifikasi')}
                      className="btn-primary min-h-[40px] py-2 text-xs"
                    >
                      Lolos
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRejectNote(item.catatanBerkas || '');
                        setRejectModal(item);
                      }}
                      className="btn-danger-outline min-h-[40px] py-2 text-xs"
                    >
                      Tolak
                    </button>
                  </div>
                </div>
              ))}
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
        onClose={() => setSchedModal(null)}
        title={
          schedModal?.type === 'interview'
            ? `Jadwal Wawancara · ${schedModal?.app?.nama || ''}`
            : `Jadwal Upgrading · ${schedModal?.app?.nama || ''}`
        }
      >
        <form onSubmit={handleSaveSchedule} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="sch-tgl" className="mb-1 block text-xs font-semibold">
                Tanggal
              </label>
              <input
                id="sch-tgl"
                type="date"
                value={schedForm.tanggal}
                onChange={(e) => setSchedForm({ ...schedForm, tanggal: e.target.value })}
                className="input-field font-mono tabular"
                required
              />
            </div>
            <div>
              <label htmlFor="sch-jam" className="mb-1 block text-xs font-semibold">
                Waktu
              </label>
              <input
                id="sch-jam"
                type="text"
                value={schedForm.jam}
                onChange={(e) => setSchedForm({ ...schedForm, jam: e.target.value })}
                placeholder="09.00–09.30 WIB"
                className="input-field font-mono"
                required
              />
            </div>
          </div>
          <div>
            <label htmlFor="sch-ruang" className="mb-1 block text-xs font-semibold">
              Ruangan
            </label>
            <input
              id="sch-ruang"
              type="text"
              value={schedForm.ruang}
              onChange={(e) => setSchedForm({ ...schedForm, ruang: e.target.value })}
              className="input-field"
              required
            />
          </div>
          {schedModal?.type === 'interview' && (
            <div>
              <label htmlFor="sch-pew" className="mb-1 block text-xs font-semibold">
                Pewawancara
              </label>
              <input
                id="sch-pew"
                type="text"
                value={schedForm.pewawancara}
                onChange={(e) => setSchedForm({ ...schedForm, pewawancara: e.target.value })}
                className="input-field"
              />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setSchedModal(null)} className="btn-outline text-xs">
              Batal
            </button>
            <button type="submit" className="btn-primary text-xs">
              Simpan Jadwal
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Tolak Berkas */}
      <Modal
        open={Boolean(rejectModal)}
        onClose={() => setRejectModal(null)}
        title={`Tolak Berkas · ${rejectModal?.nama || ''}`}
      >
        <form onSubmit={handleConfirmReject} className="space-y-4">
          <div>
            <label htmlFor="rej-note" className="mb-1 block text-xs font-semibold">
              Alasan Penolakan (Opsional)
            </label>
            <textarea
              id="rej-note"
              rows={3}
              value={rejectNote}
              onChange={(e) => setRejectNote(e.target.value)}
              placeholder="Contoh: Transkrip belum terbaru."
              className="input-field"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRejectModal(null)} className="btn-outline text-xs">
              Batal
            </button>
            <button
              type="submit"
              className="focus-ring inline-flex min-h-[42px] items-center justify-center rounded-xl bg-[var(--status-danger-fg)] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B91C1C]"
            >
              Tolak Berkas
            </button>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  );
}
