import React, { useEffect, useRef, useState } from 'react';
import {
  ShieldCheck,
  Calendar,
  RotateCcw,
  AlertCircle,
  Lock,
  Users,
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import {
  Avatar,
  StatusBadge,
  Modal,
  ConfirmModal,
  EmptyState,
  StatTile,
} from '../../components/UI';
import { useApp, formatTimeDisplay } from '../../context/AppContext';
import { formatIsoDateId } from '../../utils/security';

export default function PengesahanJadwalPage() {
  const {
    classes,
    semesters,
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
  const [viewAssistantsClassId, setViewAssistantsClassId] = useState('');
  const [revNote, setRevNote] = useState('');
  const [revErr, setRevErr] = useState('');
  const [savingRev, setSavingRev] = useState(false);
  const [clearingRev, setClearingRev] = useState(false);
  const savingRevRef = useRef(false);
  const clearingRevRef = useRef(false);

  useEffect(() => {
    setRevModalOpen(false);
    setConfirmApproveOpen(false);
    setViewAssistantsClassId('');
    setRevNote('');
    setRevErr('');
  }, [selectedSemesterId]);

  const viewAssistantsClass = viewAssistantsClassId
    ? classes.find((c) => c.id === viewAssistantsClassId) || null
    : null;

  const isApproved = pengesahan.status === 'Disahkan';
  const hasRevision =
    !isApproved && pengesahan.status === 'Perlu Revisi' && Boolean(pengesahan.catatanRevisi);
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
    if (!ok) return 'Kurang Kuota';
    if (!cls.isCompleted) return 'Belum Selesai';
    return 'Siap Disahkan';
  };

  const getRowStatusHint = (cls, ok, lack) => {
    if (isApproved) return 'Jadwal semester sudah disahkan dan terkunci';
    if (!ok) {
      return `Kurang ${lack} asisten${
        !cls.isCompleted ? ' · Belum dikonfirmasi selesai oleh Koordinator' : ''
      }`;
    }
    if (!cls.isCompleted) return 'Menunggu konfirmasi selesai dari Koordinator Lab';
    return 'Kuota terpenuhi dan sudah dikonfirmasi selesai';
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
    if (clearingRevRef.current || clearingRev || savingRev) return;
    clearingRevRef.current = true;
    setClearingRev(true);
    setRevErr('');
    try {
      const res = await clearScheduleRevision();
      if (!res.ok) {
        setRevErr(res.error);
        return;
      }
      closeRevModal();
    } finally {
      clearingRevRef.current = false;
      setClearingRev(false);
    }
  };

  return (
    <DashboardLayout
      role="kepala"
      title="Pengesahan Jadwal"
      subtitle={
        semesters.length <= 1 && selectedSemester?.nama
          ? `Semester ${selectedSemester.nama}`
          : undefined
      }
      switcherMode="semester"
      headerRight={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={(classes.length === 0 && !hasRevision) || isApproved || loading}
            onClick={() => {
              setRevErr('');
              setRevNote(hasRevision ? pengesahan.catatanRevisi : '');
              setRevModalOpen(true);
            }}
            title={
              hasRevision
                ? 'Lihat, ubah, atau batalkan catatan revisi terkirim'
                : 'Kembalikan daftar jadwal ke Koordinator untuk direvisi'
            }
            className={hasRevision ? 'btn-warn' : 'btn-danger-outline-lg'}
          >
            {hasRevision ? (
              <span
                className="h-2 w-2 shrink-0 rounded-full bg-[var(--status-warn-fg)]"
                aria-hidden="true"
              />
            ) : (
              <RotateCcw className="h-4 w-4" />
            )}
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
            {isApproved ? 'Disahkan' : 'Sahkan'}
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
            label={'Belum\nSiap'}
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
              <div className="min-w-[780px]">
                <div className="table-head grid grid-cols-[minmax(220px,1.8fr)_minmax(54px,0.45fr)_minmax(156px,1.1fr)_minmax(140px,0.9fr)_minmax(132px,0.8fr)] items-center gap-3 px-6 py-3">
                  <span>Mata Kuliah</span>
                  <span className="text-center">Kelas</span>
                  <span>Waktu</span>
                  <span>Asisten</span>
                  <span className="text-right">Status</span>
                </div>

                <div className="divide-y divide-[var(--border-default)]">
                  {classes.map((cls) => {
                    const asisten = cls.asisten || [];
                    const hasCustomSks = asisten.some((a) => Boolean(a.isCustomSks));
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
                        className="grid grid-cols-[minmax(220px,1.8fr)_minmax(54px,0.45fr)_minmax(156px,1.1fr)_minmax(140px,0.9fr)_minmax(132px,0.8fr)] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
                      >
                        <div className="min-w-0 leading-tight">
                          <p
                            title={cls.mataKuliah}
                            className="truncate text-[13px] font-semibold text-[var(--ink-primary)]"
                          >
                            {cls.mataKuliah}
                          </p>
                          <p
                            title={metaText}
                            className="tabular mt-0.5 truncate text-xs text-[var(--ink-secondary)]"
                          >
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
                        <div className="flex items-center">
                          {asisten.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => setViewAssistantsClassId(cls.id)}
                              title={
                                hasCustomSks
                                  ? 'Lihat daftar asisten (ada penyesuaian SKS parsial)'
                                  : 'Lihat daftar asisten pertemuan ini'
                              }
                              className="btn-action tabular"
                            >
                              <Users
                                className="h-3.5 w-3.5 text-[var(--accent-primary)]"
                                aria-hidden="true"
                              />
                              <span>{asisten.length} asisten</span>
                              {hasCustomSks && (
                                <span
                                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-warn-fg)]"
                                  aria-hidden="true"
                                />
                              )}
                            </button>
                          ) : (
                            <span className="text-xs text-[var(--ink-muted)]">Belum ada</span>
                          )}
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <span className="tabular text-xs font-bold text-[var(--ink-primary)]">
                            {formatQuotaText(asisten.length, cls)}
                          </span>
                          <StatusBadge
                            status={getRowStatus(cls, ok)}
                            title={getRowStatusHint(cls, ok, lack)}
                          />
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
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge
                          status={getRowStatus(cls, ok)}
                          title={getRowStatusHint(cls, ok, lack)}
                        />
                        {!ok && (
                          <span className="text-xs font-semibold text-[var(--status-danger-fg)]">
                            Kurang {lack}
                          </span>
                        )}
                      </div>
                      {asisten.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setViewAssistantsClassId(cls.id)}
                          className="btn-action tabular"
                        >
                          <Users
                            className="h-3.5 w-3.5 text-[var(--accent-primary)]"
                            aria-hidden="true"
                          />
                          <span>{asisten.length} asisten</span>
                          {asisten.some((a) => Boolean(a.isCustomSks)) && (
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-warn-fg)]"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      ) : (
                        <span className="text-xs text-[var(--ink-muted)]">Belum ada asisten</span>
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
        onClose={savingRev || clearingRev ? () => {} : closeRevModal}
        title={hasRevision ? 'Catatan Revisi Terkirim' : 'Catatan Revisi'}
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
              disabled={savingRev || clearingRev}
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
          <div
            className={`modal-footer ${hasRevision ? 'sm:items-center sm:justify-between' : ''}`}
          >
            {hasRevision && (
              <button
                type="button"
                disabled={savingRev || clearingRev}
                onClick={handleClearRevision}
                className="btn-danger-outline-lg w-full sm:w-auto"
              >
                {clearingRev ? 'Membatalkan…' : 'Batalkan Revisi'}
              </button>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <button
                type="button"
                disabled={savingRev || clearingRev}
                onClick={closeRevModal}
                className="btn-outline w-full sm:w-auto"
              >
                {hasRevision ? 'Tutup' : 'Batal'}
              </button>
              <button
                type="submit"
                disabled={
                  savingRev ||
                  clearingRev ||
                  classes.length === 0 ||
                  (hasRevision && revNote.trim() === pengesahan.catatanRevisi.trim())
                }
                title={
                  hasRevision && revNote.trim() === pengesahan.catatanRevisi.trim()
                    ? 'Ubah catatan terlebih dahulu untuk memperbarui'
                    : undefined
                }
                className="btn-primary w-full sm:w-auto"
              >
                {savingRev ? 'Mengirim…' : hasRevision ? 'Perbarui' : 'Kirim Revisi'}
              </button>
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(viewAssistantsClass)}
        onClose={() => setViewAssistantsClassId('')}
        title="Daftar Asisten"
        size="lg"
      >
        {viewAssistantsClass && (() => {
          const list = viewAssistantsClass.asisten || [];
          const clsSks = viewAssistantsClass.sks || 2;
          const dateLabel = viewAssistantsClass.tanggal
            ? formatIsoDateId(viewAssistantsClass.tanggal)
            : viewAssistantsClass.hari;
          return (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3.5">
                <div className="min-w-0 leading-tight">
                  <p className="truncate text-[13px] font-bold text-[var(--ink-primary)]">
                    {viewAssistantsClass.kodeMk ? `${viewAssistantsClass.kodeMk} · ` : ''}
                    {viewAssistantsClass.mataKuliah} · Kelas {viewAssistantsClass.kelas}
                  </p>
                  <p className="tabular mt-1 text-xs text-[var(--ink-secondary)]">
                    {dateLabel},{' '}
                    {formatTimeDisplay(
                      viewAssistantsClass.jamMulai,
                      viewAssistantsClass.jamSelesai
                    )}{' '}
                    · {clsSks} SKS
                    {viewAssistantsClass.semesterMatkul
                      ? ` · Smt ${viewAssistantsClass.semesterMatkul}`
                      : ''}
                  </p>
                </div>
                <span className="tabular shrink-0 rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-[var(--ink-primary)] shadow-surface">
                  {formatQuotaText(list.length, viewAssistantsClass)}
                </span>
              </div>

              {list.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[var(--border-default)] px-4 py-6 text-center text-xs text-[var(--ink-secondary)]">
                  Belum ada asisten terdaftar pada pertemuan ini.
                </p>
              ) : (
                <div className="grid max-h-[60vh] grid-cols-1 gap-3 overflow-y-auto pr-0.5 sm:grid-cols-2">
                  {list.map((a) => {
                    const effSks = a.sksAktual != null ? a.sksAktual : clsSks;
                    return (
                      <div
                        key={a.id}
                        className="flex items-center gap-3 rounded-xl border border-[var(--border-default)] bg-white p-3.5 transition hover:border-[#CBD5E1] hover:bg-[var(--bg-canvas)]"
                      >
                        <Avatar name={a.nama} src={a.avatarUrl} tone="blue" size="xl" />
                        <div className="min-w-0 flex-1 leading-tight">
                          <div className="flex items-center gap-1.5">
                            <p
                              title={a.nama}
                              className="truncate text-[13px] font-bold text-[var(--ink-primary)]"
                            >
                              {a.nama}
                            </p>
                            {a.role === 'koordinator' && (
                              <span className="shrink-0 rounded-full bg-[var(--status-warn-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--status-warn-fg)]">
                                Koor
                              </span>
                            )}
                          </div>
                          <p className="tabular mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                            {a.nim}
                          </p>
                          <span
                            title={
                              a.isCustomSks
                                ? `Hadir sebagian (${effSks} dari ${clsSks} SKS)`
                                : `SKS penuh (${clsSks} SKS)`
                            }
                            className={`tabular mt-2 inline-flex h-6 items-center rounded-full px-2.5 text-[11px] font-semibold ${
                              a.isCustomSks
                                ? 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]'
                                : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
                            }`}
                          >
                            {a.isCustomSks ? `${effSks}/${clsSks} SKS` : `${effSks} SKS`}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="modal-footer">
                <button
                  type="button"
                  onClick={() => setViewAssistantsClassId('')}
                  className="btn-outline w-full sm:w-auto"
                >
                  Tutup
                </button>
              </div>
            </div>
          );
        })()}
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
