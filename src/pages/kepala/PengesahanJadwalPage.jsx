import React, { useState } from 'react';
import {
  ShieldCheck,
  Calendar,
  RotateCcw,
  Layers,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge, Modal, ConfirmModal, EmptyState } from '../../components/UI';
import { useApp, formatTimeDisplay } from '../../context/AppContext';

export default function PengesahanJadwalPage() {
  const {
    classes,
    pengesahan,
    approveAllSchedules,
    requestScheduleRevision,
    showToast,
  } = useApp();

  const [revModalOpen, setRevModalOpen] = useState(false);
  const [confirmApproveOpen, setConfirmApproveOpen] = useState(false);
  const [revNote, setRevNote] = useState('');

  const readyClasses = classes.filter((c) => c.asisten.length >= c.minAsisten);
  const pendingClasses = classes.filter((c) => c.asisten.length < c.minAsisten);
  const allReady = classes.length > 0 && pendingClasses.length === 0;

  const handleApprove = async () => {
    setConfirmApproveOpen(false);
    const res = await approveAllSchedules();
    if (!res.ok) showToast(res.error, 'error');
  };

  const handleSubmitRevision = async (e) => {
    e.preventDefault();
    const res = await requestScheduleRevision(revNote);
    if (res.ok) {
      setRevModalOpen(false);
      setRevNote('');
    } else {
      showToast(res.error, 'error');
    }
  };

  return (
    <DashboardLayout
      role="kepala"
      title="Pengesahan Jadwal"
      subtitle="Syarat sah: minimal 6 asisten di setiap kelas."
      headerRight={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={classes.length === 0 || pengesahan.status === 'Disahkan'}
            onClick={() => setRevModalOpen(true)}
            className="btn-danger-outline min-h-[42px] px-3.5 text-xs"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Revisi
          </button>
          <button
            type="button"
            onClick={() => setConfirmApproveOpen(true)}
            disabled={!allReady || pengesahan.status === 'Disahkan'}
            className="btn-primary text-xs"
          >
            <ShieldCheck className="h-4 w-4" />
            {pengesahan.status === 'Disahkan' ? 'Disahkan' : 'Sahkan Daftar'}
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        <section className="grid gap-4 sm:grid-cols-3">
          <div className="card flex items-center gap-4 p-5">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EEF4FF] text-[#1D63ED]">
              <Layers className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs font-medium text-[var(--ink-secondary)]">Kelas Diajukan</p>
              <p className="font-display tabular text-2xl font-extrabold">{classes.length}</p>
            </div>
          </div>

          <div className="card flex items-center gap-4 p-5">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#E9F9EF] text-[#157347]">
              <CheckCircle2 className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs font-medium text-[var(--ink-secondary)]">Memenuhi ≥ 6</p>
              <p className="font-display tabular text-2xl font-extrabold text-[#157347]">
                {readyClasses.length}
              </p>
            </div>
          </div>

          <div className="card flex items-center gap-4 p-5">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#FEF6E0] text-[#9A5B06]">
              <AlertTriangle className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs font-medium text-[var(--ink-secondary)]">Kurang dari 6</p>
              <p className="font-display tabular text-2xl font-extrabold text-[#9A5B06]">
                {pendingClasses.length}
              </p>
            </div>
          </div>
        </section>

        {classes.length === 0 ? (
          <EmptyState
            title="Daftar penempatan belum tersedia"
            description="Menunggu Koordinator Lab membuat kelas dan asisten memilih jadwal."
          />
        ) : (
          <>
            <section className="card hidden overflow-hidden lg:block">
              <div className="grid grid-cols-[1.1fr_64px_136px_1.6fr_180px] border-b border-[var(--border-default)] bg-[var(--bg-canvas)] px-6 py-3.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                <span>Mata Kuliah</span>
                <span>Kelas</span>
                <span>Waktu</span>
                <span>Asisten Terpilih</span>
                <span className="text-right">Status</span>
              </div>

              <div className="divide-y divide-[var(--border-default)]">
                {classes.map((cls) => {
                  const ok = cls.asisten.length >= cls.minAsisten;
                  const lack = cls.minAsisten - cls.asisten.length;
                  return (
                    <div
                      key={cls.id}
                      className="grid grid-cols-[1.1fr_64px_136px_1.6fr_180px] items-center gap-3 px-6 py-4 transition hover:bg-[var(--bg-canvas)]"
                    >
                      <div>
                        <p className="font-display text-sm font-bold">{cls.mataKuliah}</p>
                        <p className="text-xs text-[var(--ink-secondary)]">{cls.lokasi}</p>
                      </div>
                      <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--bg-subtle)] font-mono text-xs font-bold">
                        {cls.kelas}
                      </span>
                      <div>
                        <p className="text-xs font-semibold">{cls.hari}</p>
                        <p className="font-mono tabular text-xs text-[var(--ink-secondary)]">
                          {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}
                        </p>
                      </div>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-[var(--ink-primary)]">
                        {cls.asisten.length > 0 ? (
                          cls.asisten.map((a) => (
                            <span key={a.id} className="truncate">
                              {a.nama}
                            </span>
                          ))
                        ) : (
                          <span className="text-[var(--ink-muted)]">Belum ada</span>
                        )}
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <span className="font-mono tabular text-xs font-bold">
                          {cls.asisten.length} / {cls.minAsisten}
                        </span>
                        <StatusBadge
                          status={
                            ok
                              ? pengesahan.status === 'Disahkan'
                                ? 'Disahkan'
                                : 'Tersedia'
                              : 'Perlu perhatian'
                          }
                        />
                        {!ok && (
                          <span className="text-[11px] font-medium text-[var(--status-danger-fg)]">
                            Kurang {lack}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="space-y-3 lg:hidden">
              {classes.map((cls) => {
                const ok = cls.asisten.length >= cls.minAsisten;
                const lack = cls.minAsisten - cls.asisten.length;
                return (
                  <div key={cls.id} className="card space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-display text-sm font-bold">{cls.mataKuliah}</p>
                        <p className="text-xs text-[var(--ink-secondary)]">
                          Kelas {cls.kelas} · {cls.lokasi}
                        </p>
                      </div>
                      <span className="font-mono tabular text-xs font-bold">
                        {cls.asisten.length}/{cls.minAsisten}
                      </span>
                    </div>
                    <p className="flex items-center gap-1.5 font-mono tabular text-xs text-[var(--ink-secondary)]">
                      <Calendar className="h-3.5 w-3.5" />
                      {cls.hari} · {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)} WIB
                    </p>
                    <div className="rounded-xl bg-[var(--bg-canvas)] p-3 text-xs text-[var(--ink-primary)]">
                      {cls.asisten.map((a) => a.nama).join(', ') || 'Belum ada asisten'}
                    </div>
                    <div className="flex items-center justify-between">
                      <StatusBadge status={ok ? 'Disahkan' : 'Perlu perhatian'} />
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

      <Modal open={revModalOpen} onClose={() => setRevModalOpen(false)} title="Catatan Revisi">
        <form onSubmit={handleSubmitRevision} className="space-y-4">
          <textarea
            rows={3}
            value={revNote}
            onChange={(e) => setRevNote(e.target.value)}
            placeholder="Tulis catatan revisi singkat..."
            className="input-field"
            required
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRevModalOpen(false)} className="btn-outline text-xs">
              Batal
            </button>
            <button type="submit" className="btn-primary text-xs">
              Kirim
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={confirmApproveOpen}
        onClose={() => setConfirmApproveOpen(false)}
        onConfirm={handleApprove}
        title="Sahkan Daftar Asisten"
        message="Setelah disahkan, jadwal mengajar asisten terkunci dan rekap honorarium akan dihitung otomatis."
        confirmLabel="Ya, Sahkan"
      />
    </DashboardLayout>
  );
}
