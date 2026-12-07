import React, { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Plus,
  Pencil,
  Trash2,
  AlertCircle,
  Calendar,
  Lock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCheck2,
  MessageSquare,
  GraduationCap,
  Award,
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import {
  StatusBadge,
  Modal,
  ConfirmModal,
  EmptyState,
  StatTile,
} from '../../components/UI';
import { useApp } from '../../context/AppContext';
import { formatShortDateId, getTodayIsoWib } from '../../utils/security';

const EMPTY_PERIOD = {
  id: '',
  nama: '',
  tanggalMulai: '',
  tanggalTutup: '',
  origTanggalTutup: '',
  origStatus: 'Dibuka',
  status: 'Dibuka',
  isFinalized: false,
};

export default function DashboardMasterPage() {
  const {
    applicants,
    upgradingSchedules,
    hasilDiumumkan,
    periods,
    selectedPeriod,
    loading,
    selectPeriod,
    savePeriod,
    deletePeriod,
    finalizePeriod,
  } = useApp();

  const [periodModal, setPeriodModal] = useState(false);
  const [periodForm, setPeriodForm] = useState(EMPTY_PERIOD);
  const [periodErr, setPeriodErr] = useState('');

  const [confirmDelete, setConfirmDelete] = useState(null); // { id, label }
  const [confirmFinalize, setConfirmFinalize] = useState(null); // { id, nama }
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const isPeriodLocked = Boolean(selectedPeriod?.isFinalized);
  const unfinishedPeriod = periods.find((p) => !p.isFinalized) || null;

  const waitingCount = applicants.filter((a) => a.statusBerkas === 'Menunggu Verifikasi').length;
  const verifiedCount = applicants.filter((a) => a.statusBerkas === 'Terverifikasi').length;
  const scheduledInterviewCount = applicants.filter(
    (a) => a.statusBerkas === 'Terverifikasi' && Boolean(a.wawancara)
  ).length;
  const lolosWawancaraCount = applicants.filter(
    (a) => a.statusBerkas === 'Terverifikasi' && a.wawancara?.status === 'Lolos'
  ).length;
  const lulusCount = applicants.filter(
    (a) => a.statusBerkas === 'Terverifikasi' && a.statusKelulusan === 'Lulus'
  ).length;

  const openPeriodModal = (period = null) => {
    if (period?.isFinalized || (!period && unfinishedPeriod) || loading) return;
    setPeriodErr('');
    setPeriodForm(
      period
        ? {
            id: period.id,
            nama: period.nama,
            tanggalMulai: period.tanggalMulai,
            tanggalTutup: period.tanggalTutup,
            origTanggalTutup: period.tanggalTutup,
            origStatus: period.status,
            status: period.status,
            isFinalized: Boolean(period.isFinalized),
          }
        : EMPTY_PERIOD
    );
    setPeriodModal(true);
  };

  const todayWib = getTodayIsoWib();
  const isCloseDatePast = Boolean(periodForm.tanggalTutup && periodForm.tanggalTutup < todayWib);
  const isAutoReopened = Boolean(
    periodForm.id &&
      !periodForm.isFinalized &&
      periodForm.origStatus === 'Ditutup' &&
      periodForm.tanggalTutup &&
      periodForm.tanggalTutup >= todayWib &&
      periodForm.tanggalTutup > (periodForm.origTanggalTutup || '') &&
      periodForm.status === 'Dibuka'
  );

  const handleSavePeriod = async (e) => {
    e.preventDefault();
    if (savingRef.current || saving) return;
    if (!periodForm.nama.trim() || !periodForm.tanggalMulai || !periodForm.tanggalTutup) {
      return setPeriodErr('Lengkapi nama dan rentang tanggal periode.');
    }
    if (periodForm.tanggalMulai > periodForm.tanggalTutup) {
      return setPeriodErr('Tanggal tutup harus sama atau setelah tanggal mulai.');
    }
    if (periodForm.status === 'Dibuka' && periodForm.tanggalTutup < todayWib) {
      return setPeriodErr(
        'Tanggal tutup sudah lewat. Perpanjang tanggal tutup untuk membuka periode.'
      );
    }
    savingRef.current = true;
    setSaving(true);
    setPeriodErr('');
    try {
      const res = await savePeriod({
        id: periodForm.id || undefined,
        nama: periodForm.nama,
        tanggalMulai: periodForm.tanggalMulai,
        tanggalTutup: periodForm.tanggalTutup,
        status: periodForm.status,
      });
      if (!res.ok) return setPeriodErr(res.error);
      setPeriodModal(false);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    await deletePeriod(confirmDelete.id);
    setConfirmDelete(null);
  };

  const handleConfirmFinalize = async () => {
    if (!confirmFinalize) return;
    await finalizePeriod(confirmFinalize.id);
    setConfirmFinalize(null);
  };

  const stages = [
    {
      to: '/koordinator/verifikasi',
      icon: FileCheck2,
      label: 'Verifikasi Berkas',
      summary: `${verifiedCount} terverifikasi · ${waitingCount} menunggu`,
      badge: waitingCount > 0 ? 'Menunggu Verifikasi' : verifiedCount > 0 ? 'Terverifikasi' : null,
    },
    {
      to: '/koordinator/wawancara',
      icon: MessageSquare,
      label: 'Wawancara',
      summary: `${scheduledInterviewCount} terjadwal · ${lolosWawancaraCount} lolos`,
      badge:
        lolosWawancaraCount > 0
          ? 'Lolos'
          : scheduledInterviewCount > 0
          ? 'Dijadwalkan'
          : null,
    },
    {
      to: '/koordinator/upgrading',
      icon: GraduationCap,
      label: 'Upgrading',
      summary: `${upgradingSchedules.length} sesi terjadwal · ${verifiedCount} peserta`,
      badge: upgradingSchedules.length > 0 ? 'Dijadwalkan' : null,
    },
    {
      to: '/koordinator/nilai',
      icon: Award,
      label: 'Rekap Nilai & Kelulusan',
      summary: `${lulusCount} lulus · ${hasilDiumumkan ? 'Sudah diumumkan' : 'Belum diumumkan'}`,
      badge: hasilDiumumkan ? 'Diumumkan' : null,
    },
  ];

  const periodRange =
    selectedPeriod?.tanggalMulai && selectedPeriod?.tanggalTutup
      ? `${formatShortDateId(selectedPeriod.tanggalMulai)} – ${formatShortDateId(
          selectedPeriod.tanggalTutup
        )}`
      : '';

  return (
    <DashboardLayout role="koordinator" title="Periode OR" switcherMode="none">
      <div className="space-y-5">
        {isPeriodLocked && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-success-fg)]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>
              Periode OR {selectedPeriod?.nama || ''} sudah selesai dan terkunci.
            </span>
          </div>
        )}

        {/* KPI Row — strictly Open Recruitment */}
        <section className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile
            label={'Total\nPendaftar'}
            value={applicants.length}
            icon="users"
            tone="blue"
          />
          <StatTile
            label={'Menunggu\nBerkas'}
            value={waitingCount}
            icon="clock"
            tone="amber"
          />
          <StatTile
            label={'Lolos\nWawancara'}
            value={lolosWawancaraCount}
            icon="grad"
            tone="green"
          />
          <StatTile
            label={'Dinyatakan\nLulus'}
            value={lulusCount}
            icon="check"
            tone="green"
          />
        </section>

        {/* Periode OR Selector */}
        <section className="space-y-2">
          <label
            htmlFor="period-select"
            className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--ink-muted)]"
          >
            Periode OR
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {periods.length === 0 ? (
              <span className="text-xs text-[var(--ink-secondary)]">Belum ada periode OR.</span>
            ) : (
              <>
                <div className="relative w-full sm:inline-flex sm:w-auto sm:max-w-[380px]">
                  <Calendar
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                    aria-hidden="true"
                  />
                  <select
                    id="period-select"
                    title={selectedPeriod?.nama || undefined}
                    disabled={loading}
                    value={selectedPeriod?.id || ''}
                    onChange={(e) => selectPeriod(e.target.value)}
                    className="input-field w-full cursor-pointer appearance-none pl-9 pr-9 font-semibold sm:w-auto sm:min-w-[260px] sm:max-w-full"
                  >
                    {periods.map((p) => {
                      const stLabel = p.isFinalized ? 'Selesai' : p.status;
                      return (
                        <option key={p.id} value={p.id}>
                          {p.nama} — {stLabel}
                        </option>
                      );
                    })}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                    aria-hidden="true"
                  />
                </div>
                {selectedPeriod && (
                  <>
                    {!selectedPeriod.isFinalized && (
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() =>
                          setConfirmFinalize({ id: selectedPeriod.id, nama: selectedPeriod.nama })
                        }
                        className="btn-outline w-10 px-0 text-[var(--status-success-fg)] hover:border-[var(--status-success-border)] hover:bg-[var(--status-success-bg)]"
                        aria-label={`Selesaikan periode OR ${selectedPeriod.nama}`}
                        title="Tandai periode OR selesai & kunci"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={Boolean(selectedPeriod.isFinalized) || loading}
                      onClick={() => openPeriodModal(selectedPeriod)}
                      className="btn-outline w-10 px-0 text-[var(--accent-primary)] hover:border-[var(--accent-border)] hover:bg-[var(--accent-soft)]"
                      aria-label={`Edit periode OR ${selectedPeriod.nama}`}
                      title={
                        selectedPeriod.isFinalized
                          ? 'Terkunci (periode OR sudah selesai)'
                          : 'Edit periode OR'
                      }
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(selectedPeriod.isFinalized) || loading}
                      onClick={() =>
                        setConfirmDelete({ id: selectedPeriod.id, label: selectedPeriod.nama })
                      }
                      className="btn-danger-outline-lg w-10 px-0"
                      aria-label={`Hapus periode OR ${selectedPeriod.nama}`}
                      title={
                        selectedPeriod.isFinalized
                          ? 'Terkunci (periode OR sudah selesai)'
                          : 'Hapus periode OR'
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </>
            )}
            <button
              type="button"
              disabled={loading || Boolean(unfinishedPeriod)}
              onClick={() => openPeriodModal(null)}
              title={
                unfinishedPeriod
                  ? `Tandai selesai ${unfinishedPeriod.nama} terlebih dahulu sebelum membuat periode OR baru`
                  : 'Tambah periode OR baru'
              }
              aria-label="Tambah periode OR baru"
              className="btn-outline"
            >
              <Plus className="h-4 w-4" />
              <span>{periods.length === 0 ? 'Buat Periode' : 'Periode Baru'}</span>
            </button>
          </div>
        </section>

        {/* Minimalist Selection Stage Summary */}
        {!selectedPeriod ? (
          <EmptyState
            title="Belum ada periode Open Recruitment"
            description="Buat periode OR untuk mulai menerima pendaftaran asisten baru."
            action={
              <button
                type="button"
                onClick={() => openPeriodModal(null)}
                className="btn-primary"
              >
                <Plus className="h-4 w-4" />
                Buat Periode OR
              </button>
            }
          />
        ) : (
          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] px-5 py-3.5 sm:px-6">
              <h2 className="text-sm font-bold text-[var(--ink-primary)]">
                Ringkasan Tahap Seleksi
              </h2>
              {periodRange && (
                <span className="tabular text-xs font-medium text-[var(--ink-secondary)]">
                  {periodRange}
                </span>
              )}
            </div>
            <div className="divide-y divide-[var(--border-default)]">
              {stages.map((st) => {
                const Icon = st.icon;
                return (
                  <Link
                    key={st.to}
                    to={st.to}
                    className="focus-ring flex items-center justify-between gap-3 px-5 py-4 transition hover:bg-[var(--bg-canvas)] sm:px-6"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 leading-tight">
                        <p className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                          {st.label}
                        </p>
                        <p className="tabular mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                          {st.summary}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      {st.badge && (
                        <span className="hidden sm:inline-flex">
                          <StatusBadge status={st.badge} />
                        </span>
                      )}
                      <ChevronRight
                        className="h-4 w-4 text-[var(--ink-muted)]"
                        aria-hidden="true"
                      />
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        )}
      </div>

      {/* Modal Periode OR */}
      <Modal
        open={periodModal}
        onClose={saving ? () => {} : () => setPeriodModal(false)}
        title={periodForm.id ? 'Edit Periode OR' : 'Periode OR Baru'}
      >
        <form onSubmit={handleSavePeriod} className="space-y-4" noValidate>
          {periodErr && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{periodErr}</span>
            </div>
          )}
          <div>
            <label htmlFor="m-per-nama" className="mb-1.5 block text-xs font-semibold">
              Nama Periode
            </label>
            <input
              id="m-per-nama"
              type="text"
              maxLength={60}
              disabled={saving}
              value={periodForm.nama}
              onChange={(e) => {
                setPeriodForm({ ...periodForm, nama: e.target.value });
                if (periodErr) setPeriodErr('');
              }}
              placeholder="Contoh: OR LSD 2026"
              className="input-field"
              required
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="m-per-mulai" className="mb-1.5 block text-xs font-semibold">
                Tanggal Mulai
              </label>
              <input
                id="m-per-mulai"
                type="date"
                disabled={saving}
                value={periodForm.tanggalMulai}
                onChange={(e) => {
                  setPeriodForm({ ...periodForm, tanggalMulai: e.target.value });
                  if (periodErr) setPeriodErr('');
                }}
                className="input-field tabular"
                required
              />
            </div>
            <div>
              <label htmlFor="m-per-tutup" className="mb-1.5 block text-xs font-semibold">
                Tanggal Tutup
              </label>
              <input
                id="m-per-tutup"
                type="date"
                min={periodForm.tanggalMulai || undefined}
                disabled={saving}
                value={periodForm.tanggalTutup}
                onChange={(e) => {
                  const nextClose = e.target.value;
                  setPeriodForm((prev) => {
                    let nextStatus = prev.status;
                    if (nextClose && nextClose < todayWib) {
                      nextStatus = 'Ditutup';
                    } else if (
                      prev.id &&
                      !prev.isFinalized &&
                      prev.origStatus === 'Ditutup' &&
                      nextClose &&
                      nextClose >= todayWib &&
                      nextClose > (prev.origTanggalTutup || '')
                    ) {
                      nextStatus = 'Dibuka';
                    }
                    return { ...prev, tanggalTutup: nextClose, status: nextStatus };
                  });
                  if (periodErr) setPeriodErr('');
                }}
                className="input-field tabular"
                required
              />
            </div>
          </div>
          <div>
            <label htmlFor="m-per-status" className="mb-1.5 block text-xs font-semibold">
              Status
            </label>
            <select
              id="m-per-status"
              disabled={saving}
              value={periodForm.status}
              onChange={(e) => {
                setPeriodForm({ ...periodForm, status: e.target.value });
                if (periodErr) setPeriodErr('');
              }}
              className="input-field"
            >
              <option value="Dibuka" disabled={Boolean(periodForm.isFinalized) || isCloseDatePast}>
                Dibuka
                {periodForm.isFinalized
                  ? ' (Terkunci)'
                  : isCloseDatePast
                  ? ' (Tanggal lewat)'
                  : ''}
              </option>
              <option value="Ditutup">Ditutup</option>
            </select>
            <p
              className={`mt-1 text-[11px] ${
                isAutoReopened
                  ? 'font-medium text-[var(--status-success-fg)]'
                  : isCloseDatePast
                  ? 'text-[var(--status-warn-fg)]'
                  : 'text-[var(--ink-muted)]'
              }`}
            >
              {periodForm.isFinalized
                ? 'Periode OR sudah selesai dan tidak dapat dibuka ulang.'
                : isCloseDatePast
                ? 'Otomatis ditutup karena tanggal tutup sudah lewat.'
                : isAutoReopened
                ? 'Otomatis dibuka kembali sampai tanggal tutup baru.'
                : 'Otomatis ditutup setelah tanggal tutup berakhir (WIB).'}
            </p>
          </div>
          <div className="modal-footer">
            <button
              type="button"
              disabled={saving}
              onClick={() => setPeriodModal(false)}
              className="btn-outline w-full sm:w-auto"
            >
              Batal
            </button>
            <button type="submit" disabled={saving} className="btn-primary w-full sm:w-auto">
              {saving ? 'Menyimpan…' : 'Simpan'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(confirmFinalize)}
        onClose={() => setConfirmFinalize(null)}
        onConfirm={handleConfirmFinalize}
        title="Selesaikan Periode OR"
        message={`Tandai "${confirmFinalize?.nama || ''}" selesai? Data berkas, wawancara, upgrading, kriteria & nilai SAW akan dikunci permanen agar Anda dapat membuka periode OR baru.`}
        confirmLabel="Ya, Selesaikan"
        tone="primary"
      />

      <ConfirmModal
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        onConfirm={handleConfirmDelete}
        title="Konfirmasi Hapus"
        message={`Hapus "${confirmDelete?.label || ''}"? Tindakan ini tidak dapat dibatalkan.`}
      />
    </DashboardLayout>
  );
}
