import React, { useEffect, useRef, useState } from 'react';
import {
  ShieldCheck,
  Calendar,
  RotateCcw,
  Layers,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Lock,
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge, Modal, ConfirmModal, EmptyState } from '../../components/UI';
import { useApp, formatTimeDisplay } from '../../context/AppContext';

export default function PengesahanJadwalPage() {
  const {
    classes,
    selectedPeriod,
    selectedPeriodId,
    loading,
    pengesahan,
    approveAllSchedules,
    requestScheduleRevision,
    showToast,
  } = useApp();

  const [revModalOpen, setRevModalOpen] = useState(false);
  const [confirmApproveOpen, setConfirmApproveOpen] = useState(false);
  const [revNote, setRevNote] = useState('');
  const [revErr, setRevErr] = useState('');
  const [savingRev, setSavingRev] = useState(false);
  const savingRevRef = useRef(false);

  useEffect(() => {
    setRevModalOpen(false);
    setConfirmApproveOpen(false);
    setRevNote('');
    setRevErr('');
  }, [selectedPeriodId]);

  const isApproved = pengesahan.status === 'Disahkan';
  const readyClasses = classes.filter((c) => (c.asisten || []).length >= c.minAsisten);
  const pendingClasses = classes.filter((c) => (c.asisten || []).length < c.minAsisten);
  const allReady = classes.length > 0 && pendingClasses.length === 0;

  const getRowStatus = (ok) => {
    if (!ok) return 'Perlu perhatian';
    return isApproved ? 'Disahkan' : 'Memenuhi';
  };

  const handleApprove = async () => {
    const res = await approveAllSchedules();
    setConfirmApproveOpen(false);
    if (!res.ok) showToast(res.error, 'error');
  };

  const closeRevModal = () => {
    setRevModalOpen(false);
    setRevNote('');
    setRevErr('');
  };

  const handleSubmitRevision = async (e) => {
    e.preventDefault();
    if (savingRevRef.current || savingRev) return;
    if (!revNote.trim()) return setRevErr('Catatan revisi wajib diisi.');
    savingRevRef.current = true;
    setSavingRev(true);
    setRevErr('');
    try {
      const res = await requestScheduleRevision(revNote);
      if (res.ok) {
        closeRevModal();
      } else {
        setRevErr(res.error);
      }
    } finally {
      savingRevRef.current = false;
      setSavingRev(false);
    }
  };

  return (
    <DashboardLayout
      role="kepala"
      title="Pengesahan Jadwal"
      subtitle={`${selectedPeriod?.nama ? `${selectedPeriod.nama} · ` : ''}Syarat sah: setiap kelas memenuhi kuota minimal asisten (≥ 6 orang).`}
      headerRight={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={classes.length === 0 || isApproved || loading}
            onClick={() => {
              setRevErr('');
              setRevModalOpen(true);
            }}
            className="btn-danger-outline min-h-[40px] rounded-xl px-3.5 text-[13px]"
          >
            <RotateCcw className="h-4 w-4" />
            Revisi
          </button>
          <button
            type="button"
            onClick={() => setConfirmApproveOpen(true)}
            disabled={!allReady || isApproved || loading}
            className="btn-primary"
          >
            <ShieldCheck className="h-4 w-4" />
            {isApproved ? 'Disahkan' : 'Sahkan Daftar'}
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Uniform KPI Row */}
        <section className="grid gap-3.5 sm:grid-cols-3">
          <div className="kpi-card">
            <span className="kpi-icon bg-[#EEF4FF] text-[#1D63ED]">
              <Layers className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="kpi-label">Kelas Diajukan</p>
              <p className="kpi-value">{classes.length}</p>
            </div>
          </div>

          <div className="kpi-card">
            <span className="kpi-icon bg-[#E9F9EF] text-[#157347]">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="kpi-label">Memenuhi Kuota</p>
              <p className="kpi-value text-[#157347]">{readyClasses.length}</p>
            </div>
          </div>

          <div className="kpi-card">
            <span className="kpi-icon bg-[#FEF6E0] text-[#9A5B06]">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="kpi-label">Belum Memenuhi</p>
              <p className="kpi-value text-[#9A5B06]">{pendingClasses.length}</p>
            </div>
          </div>
        </section>

        {isApproved && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-success-fg)]">
            <Lock className="h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words">
              Daftar asisten resmi disahkan
              {pengesahan.disahkanOleh ? ` oleh ${pengesahan.disahkanOleh}` : ''}
              {pengesahan.tanggal ? ` pada ${pengesahan.tanggal}` : ''}. Jadwal &amp; nilai periode
              ini terkunci.
            </span>
          </div>
        )}

        {pengesahan.status === 'Perlu Revisi' && pengesahan.catatanRevisi && (
          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-warn-fg)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words">Catatan revisi: {pengesahan.catatanRevisi}</span>
          </div>
        )}

        {classes.length === 0 ? (
          <EmptyState
            title="Daftar penempatan belum tersedia"
            description="Menunggu Koordinator Lab membuat kelas dan asisten memilih jadwal."
          />
        ) : (
          <>
            {/* Desktop Table */}
            <section className="card hidden overflow-x-auto lg:block">
              <div className="min-w-[820px]">
                <div className="table-head grid grid-cols-[1.2fr_60px_124px_1.5fr_156px] items-center gap-3 px-6 py-3">
                  <span>Mata Kuliah</span>
                  <span className="text-center">Kelas</span>
                  <span>Waktu</span>
                  <span>Asisten Terpilih</span>
                  <span className="text-right">Status</span>
                </div>

                <div className="divide-y divide-[var(--border-default)]">
                  {classes.map((cls) => {
                    const asisten = cls.asisten || [];
                    const ok = asisten.length >= cls.minAsisten;
                    const lack = cls.minAsisten - asisten.length;
                    return (
                      <div
                        key={cls.id}
                        className="grid grid-cols-[1.2fr_60px_124px_1.5fr_156px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
                      >
                        <div className="min-w-0 leading-tight">
                          <p className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                            {cls.mataKuliah}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                            {cls.lokasi}
                          </p>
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
                        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-[var(--ink-primary)]">
                          {asisten.length > 0 ? (
                            asisten.map((a) => (
                              <span key={a.id} className="inline-flex min-w-0 items-center gap-1">
                                <span className="truncate">{a.nama}</span>
                                {a.conflictReason && (
                                  <span
                                    title={`Override bentrok kuliah: ${a.conflictReason}`}
                                    className="shrink-0 rounded bg-[var(--status-warn-bg)] px-1.5 py-0.5 text-[9px] font-bold text-[var(--status-warn-fg)]"
                                  >
                                    Override
                                  </span>
                                )}
                              </span>
                            ))
                          ) : (
                            <span className="text-[var(--ink-muted)]">Belum ada</span>
                          )}
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <span className="tabular text-xs font-bold text-[var(--ink-primary)]">
                            {asisten.length} / {cls.minAsisten}
                          </span>
                          <StatusBadge status={getRowStatus(ok)} />
                          {!ok && (
                            <span className="text-[11px] font-semibold text-[var(--status-danger-fg)]">
                              Kurang {lack}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* Mobile & Tablet Cards */}
            <section className="space-y-3 lg:hidden">
              {classes.map((cls) => {
                const asisten = cls.asisten || [];
                const ok = asisten.length >= cls.minAsisten;
                const lack = cls.minAsisten - asisten.length;
                return (
                  <div key={cls.id} className="card space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-[var(--ink-primary)]">
                          {cls.mataKuliah}
                        </p>
                        <p className="truncate text-xs text-[var(--ink-secondary)]">
                          Kelas {cls.kelas} · {cls.lokasi}
                        </p>
                      </div>
                      <span className="tabular shrink-0 rounded-lg bg-[var(--bg-subtle)] px-2 py-1 text-xs font-bold text-[var(--ink-primary)]">
                        {asisten.length}/{cls.minAsisten}
                      </span>
                    </div>
                    <p className="tabular flex items-center gap-1.5 text-xs font-medium text-[var(--ink-secondary)]">
                      <Calendar className="h-3.5 w-3.5 shrink-0" />
                      {cls.hari} · {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)} WIB
                    </p>
                    <div className="space-y-1 break-words rounded-xl bg-[var(--bg-canvas)] p-3 text-xs text-[var(--ink-primary)]">
                      {asisten.length > 0 ? (
                        asisten.map((a) => (
                          <div key={a.id} className="flex flex-wrap items-center gap-1.5">
                            <span>{a.nama}</span>
                            {a.conflictReason && (
                              <span
                                title={a.conflictReason}
                                className="rounded bg-[var(--status-warn-bg)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--status-warn-fg)]"
                              >
                                Override: {a.conflictReason}
                              </span>
                            )}
                          </div>
                        ))
                      ) : (
                        <span className="text-[var(--ink-muted)]">Belum ada asisten</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <StatusBadge status={getRowStatus(ok)} />
                      {!ok && (
                        <span className="text-xs font-semibold text-[var(--status-danger-fg)]">
                          Kurang {lack} asisten
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </section>
          </>
        )}
      </div>

      <Modal
        open={revModalOpen}
        onClose={savingRev ? () => {} : closeRevModal}
        title="Catatan Revisi"
      >
        <form onSubmit={handleSubmitRevision} className="space-y-4" noValidate>
          {revErr && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{revErr}</span>
            </div>
          )}
          <div>
            <label htmlFor="rev-note" className="mb-1.5 block text-xs font-semibold">
              Catatan untuk Koordinator &amp; Asisten
            </label>
            <textarea
              id="rev-note"
              rows={3}
              maxLength={240}
              disabled={savingRev}
              value={revNote}
              onChange={(e) => {
                setRevNote(e.target.value);
                if (revErr) setRevErr('');
              }}
              placeholder="Tulis catatan revisi singkat..."
              className="input-field"
              required
            />
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={savingRev}
              onClick={closeRevModal}
              className="btn-outline w-full sm:w-auto"
            >
              Batal
            </button>
            <button type="submit" disabled={savingRev} className="btn-primary w-full sm:w-auto">
              {savingRev ? 'Mengirim…' : 'Kirim Revisi'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={confirmApproveOpen}
        onClose={() => setConfirmApproveOpen(false)}
        onConfirm={handleApprove}
        title="Sahkan Daftar Asisten"
        message={`Sahkan daftar asisten untuk periode "${selectedPeriod?.nama || 'aktif'}"? Setelah disahkan, jadwal mengajar, verifikasi, dan nilai terkunci permanen, periode yang masih dibuka akan otomatis ditutup, dan rekap honorarium dibuka.`}
        confirmLabel="Ya, Sahkan"
        tone="primary"
      />
    </DashboardLayout>
  );
}
