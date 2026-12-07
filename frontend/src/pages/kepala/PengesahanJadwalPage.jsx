import React, { useEffect, useRef, useState } from 'react';
import {
  ShieldCheck,
  Calendar,
  RotateCcw,
  AlertCircle,
  Lock,
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import {
  StatusBadge,
  Modal,
  ConfirmModal,
  EmptyState,
  RevisionBadge,
  StatTile,
} from '../../components/UI';
import { useApp, formatTimeDisplay } from '../../context/AppContext';
import { formatIsoDateId } from '../../utils/security';

export default function PengesahanJadwalPage() {
  const {
    classes,
    selectedSemester,
    selectedSemesterId,
    loading,
    pengesahan,
    approveAllSchedules,
    requestScheduleRevision,
    clearScheduleRevision,
    showToast,
  } = useApp();

  const [revModalOpen, setRevModalOpen] = useState(false);
  const [confirmApproveOpen, setConfirmApproveOpen] = useState(false);
  const [revNote, setRevNote] = useState('');
  const [revErr, setRevErr] = useState('');
  const [savingRev, setSavingRev] = useState(false);
  const [clearingRev, setClearingRev] = useState(false);
  const savingRevRef = useRef(false);
  const clearingRevRef = useRef(false);

  useEffect(() => {
    setRevModalOpen(false);
    setConfirmApproveOpen(false);
    setRevNote('');
    setRevErr('');
  }, [selectedSemesterId]);

  const isApproved = pengesahan.status === 'Disahkan';
  const underMinClasses = classes.filter((c) => (c.asisten || []).length < c.minAsisten);
  const uncompletedClasses = classes.filter((c) => !c.isCompleted);
  const readyClasses = classes.filter(
    (c) => (c.asisten || []).length >= c.minAsisten && Boolean(c.isCompleted)
  );
  const notReadyCount = classes.length - readyClasses.length;
  const allReady =
    classes.length > 0 && underMinClasses.length === 0 && uncompletedClasses.length === 0;

  const approveTitle = isApproved
    ? 'Sudah disahkan'
    : classes.length === 0
    ? 'Belum ada jadwal praktikum'
    : underMinClasses.length > 0 && uncompletedClasses.length > 0
    ? `${underMinClasses.length} pertemuan kurang asisten & ${uncompletedClasses.length} belum dikonfirmasi selesai`
    : underMinClasses.length > 0
    ? `${underMinClasses.length} pertemuan belum memenuhi kuota minimal asisten`
    : uncompletedClasses.length > 0
    ? `${uncompletedClasses.length} pertemuan belum dikonfirmasi selesai oleh Koordinator Lab`
    : 'Sahkan daftar asisten semester ini';

  const getRowStatus = (cls, ok) => {
    if (isApproved) return 'Disahkan';
    if (!ok) return 'Perlu perhatian';
    if (!cls.isCompleted) return 'Belum Selesai';
    return 'Siap Disahkan';
  };

  const formatQuotaText = (count, cls) => {
    const min = cls.minAsisten ?? 1;
    const max = cls.maxAsisten;
    if (max == null) return `${count} / min. ${min}`;
    if (max === min) return `${count} / ${min}`;
    return `${count} / ${min}–${max}`;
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

  const handleClearRevision = async () => {
    if (clearingRevRef.current || clearingRev) return false;
    clearingRevRef.current = true;
    setClearingRev(true);
    try {
      const res = await clearScheduleRevision();
      if (!res.ok) {
        showToast(res.error, 'error');
        return false;
      }
      return true;
    } finally {
      clearingRevRef.current = false;
      setClearingRev(false);
    }
  };

  return (
    <DashboardLayout
      role="kepala"
      title="Pengesahan Jadwal"
      subtitle={selectedSemester?.nama ? `Semester ${selectedSemester.nama}` : undefined}
      switcherMode="semester"
      headerRight={
        <div className="flex flex-wrap items-center gap-2">
          {pengesahan.status === 'Perlu Revisi' && pengesahan.catatanRevisi && (
            <RevisionBadge
              title="Catatan Revisi Terkirim"
              subtitle="Dikirim ke Koordinator Lab"
              note={pengesahan.catatanRevisi}
              periodName={selectedSemester?.nama}
              onClear={handleClearRevision}
              clearing={clearingRev}
            />
          )}
          <button
            type="button"
            disabled={classes.length === 0 || isApproved || loading}
            onClick={() => {
              setRevErr('');
              setRevModalOpen(true);
            }}
            className="btn-danger-outline-lg"
          >
            <RotateCcw className="h-4 w-4" />
            Revisi
          </button>
          <button
            type="button"
            onClick={() => setConfirmApproveOpen(true)}
            disabled={!allReady || isApproved || loading}
            title={approveTitle}
            className="btn-primary"
          >
            <ShieldCheck className="h-4 w-4" />
            {isApproved ? 'Disahkan' : 'Sahkan Daftar'}
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* KPI Row — custom protruding icon tiles */}
        <section className="grid gap-3.5 sm:grid-cols-3">
          <StatTile
            label={'Pertemuan\nDiajukan'}
            value={classes.length}
            icon="layers"
            tone="blue"
          />
          <StatTile
            label={'Siap\nDisahkan'}
            value={readyClasses.length}
            icon="check"
            tone="green"
          />
          <StatTile
            label={notReadyCount > 0 ? 'Belum\nSiap' : 'Semua\nSiap'}
            value={notReadyCount}
            icon={notReadyCount > 0 ? 'alert' : 'check'}
            tone={notReadyCount > 0 ? 'amber' : 'green'}
          />
        </section>

        {isApproved && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-success-fg)]">
            <Lock className="h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words">
              Disahkan{pengesahan.disahkanOleh ? ` oleh ${pengesahan.disahkanOleh}` : ''}
              {pengesahan.tanggal ? ` (${pengesahan.tanggal})` : ''}. Jadwal semester terkunci.
            </span>
          </div>
        )}

        {classes.length === 0 ? (
          <EmptyState
            title="Daftar penempatan belum tersedia"
            description="Belum ada kelas yang diajukan."
          />
        ) : (
          <>
            {/* Desktop Table */}
            <section className="card hidden overflow-x-auto lg:block">
              <div className="min-w-[850px]">
                <div className="table-head grid grid-cols-[1.15fr_56px_162px_1.45fr_144px] items-center gap-3 px-6 py-3">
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
                    const metaText = [
                      `${cls.sks || 2} SKS`,
                      cls.semesterMatkul ? `Smt ${cls.semesterMatkul}` : '',
                      cls.lokasi || '',
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <div
                        key={cls.id}
                        className="grid grid-cols-[1.15fr_56px_162px_1.45fr_144px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
                      >
                        <div className="min-w-0 leading-tight">
                          <p className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                            {cls.mataKuliah}
                          </p>
                          <p className="tabular mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                            {metaText}
                          </p>
                        </div>
                        <div className="flex justify-center">
                          <span className="tabular inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-xs font-bold text-[var(--ink-primary)]">
                            {cls.kelas}
                          </span>
                        </div>
                        <div className="min-w-0 leading-tight">
                          <p className="tabular truncate text-xs font-semibold text-[var(--ink-primary)]">
                            {cls.tanggal ? formatIsoDateId(cls.tanggal) : cls.hari}
                          </p>
                          <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                            {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}
                          </p>
                        </div>
                        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-[var(--ink-primary)]">
                          {asisten.length > 0 ? (
                            asisten.map((a) => (
                              <span
                                key={a.id}
                                className="truncate"
                                title={
                                  a.isCustomSks
                                    ? `${a.nama} — ${a.sksAktual}/${cls.sks || 2} SKS`
                                    : a.nama
                                }
                              >
                                {a.nama}
                                {a.isCustomSks && (
                                  <span className="tabular ml-1 text-[10px] font-semibold text-[var(--status-warn-fg)]">
                                    ({a.sksAktual}/{cls.sks || 2} SKS)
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
                            {formatQuotaText(asisten.length, cls)}
                          </span>
                          <StatusBadge status={getRowStatus(cls, ok)} />
                          {!ok && (
                            <span className="text-[11px] font-semibold text-[var(--status-danger-fg)]">
                              Kurang {lack}
                              {!cls.isCompleted ? ' · Belum selesai' : ''}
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
                        <p className="tabular truncate text-xs text-[var(--ink-secondary)]">
                          Kelas {cls.kelas} · {cls.sks || 2} SKS
                          {cls.semesterMatkul ? ` · Smt ${cls.semesterMatkul}` : ''}
                          {cls.lokasi ? ` · ${cls.lokasi}` : ''}
                        </p>
                      </div>
                      <span className="tabular shrink-0 rounded-lg bg-[var(--bg-subtle)] px-2 py-1 text-xs font-bold text-[var(--ink-primary)]">
                        {formatQuotaText(asisten.length, cls)}
                      </span>
                    </div>
                    <p className="tabular flex items-center gap-1.5 text-xs font-medium text-[var(--ink-secondary)]">
                      <Calendar className="h-3.5 w-3.5 shrink-0" />
                      {cls.tanggal ? formatIsoDateId(cls.tanggal) : cls.hari} ·{' '}
                      {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}
                    </p>
                    <div className="space-y-1 break-words rounded-xl bg-[var(--bg-canvas)] p-3 text-xs text-[var(--ink-primary)]">
                      {asisten.length > 0 ? (
                        asisten.map((a) => (
                          <p key={a.id} className="font-medium">
                            {a.nama}
                            {a.isCustomSks && (
                              <span className="tabular ml-1.5 text-[11px] font-semibold text-[var(--status-warn-fg)]">
                                ({a.sksAktual}/{cls.sks || 2} SKS)
                              </span>
                            )}
                          </p>
                        ))
                      ) : (
                        <span className="text-[var(--ink-muted)]">Belum ada asisten</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <StatusBadge status={getRowStatus(cls, ok)} />
                      {!ok && (
                        <span className="text-xs font-semibold text-[var(--status-danger-fg)]">
                          Kurang {lack} asisten
                          {!cls.isCompleted ? ' · Belum selesai' : ''}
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
              Catatan untuk Koordinator Lab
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
          <div className="modal-footer">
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
        message={`Sahkan daftar asisten semester ${selectedSemester?.nama || 'ini'}? Jadwal mengajar semester ini akan terkunci secara permanen.`}
        confirmLabel="Ya, Sahkan"
        tone="primary"
      />
    </DashboardLayout>
  );
}
