import React, { useEffect, useRef, useState } from 'react';
import {
  Users,
  Clock,
  GraduationCap,
  Calendar,
  CalendarPlus,
  Plus,
  Settings2,
  Search,
  Pencil,
  Trash2,
  AlertCircle,
  AlertTriangle,
  Lock,
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import {
  StatusBadge,
  Modal,
  ConfirmModal,
  QuotaProgressBar,
  EmptyState,
} from '../../components/UI';
import {
  useApp,
  HARI_OPTIONS,
  formatTimeDisplay,
  timeToMinutes,
} from '../../context/AppContext';
import { formatShortDateId } from '../../utils/security';

const EMPTY_CLASS = {
  id: '',
  kodeMk: '',
  mataKuliah: '',
  kelas: '',
  hari: 'Senin',
  jamMulai: '08:00',
  jamSelesai: '10:00',
  lokasi: 'Lab System Development',
  minAsisten: 6,
};

function addDaysIso(isoDate, days) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function getTodayIso() {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
}

function getExtendBaseDate(currentClose) {
  const today = getTodayIso();
  return currentClose && currentClose > today ? currentClose : today;
}

const EMPTY_PERIOD = {
  id: '',
  nama: '',
  tanggalMulai: '',
  tanggalTutup: '',
  status: 'Dibuka',
  isApproved: false,
};

export default function DashboardMasterPage() {
  const {
    applicants,
    upgradingSchedules,
    periods,
    selectedPeriod,
    selectedPeriodId,
    loading,
    selectPeriod,
    classes,
    pengesahan,
    savePeriod,
    deletePeriod,
    extendPeriod,
    saveClass,
    deleteClass,
  } = useApp();

  const [query, setQuery] = useState('');
  const [periodModal, setPeriodModal] = useState(false);
  const [periodForm, setPeriodForm] = useState(EMPTY_PERIOD);
  const [periodErr, setPeriodErr] = useState('');

  const [extendTarget, setExtendTarget] = useState(null);
  const [extendDate, setExtendDate] = useState('');
  const [extendReopen, setExtendReopen] = useState(true);
  const [extendReason, setExtendReason] = useState('');
  const [extendErr, setExtendErr] = useState('');

  const [classModal, setClassModal] = useState(false);
  const [classForm, setClassForm] = useState(EMPTY_CLASS);
  const [classErr, setClassErr] = useState('');

  const [confirmDelete, setConfirmDelete] = useState(null); // { type: 'class'|'period', id, label }
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    setQuery('');
    setClassModal(false);
    setClassErr('');
    setConfirmDelete(null);
  }, [selectedPeriodId]);

  const isLocked = pengesahan.status === 'Disahkan';
  const waitingCount = applicants.filter((a) => a.statusBerkas === 'Menunggu Verifikasi').length;
  const verifiedCount = applicants.filter((a) => a.statusBerkas === 'Terverifikasi').length;
  const magangCount =
    upgradingSchedules.length > 0
      ? verifiedCount
      : applicants.filter((a) => a.statusBerkas === 'Terverifikasi' && Boolean(a.upgrading)).length;
  const underMinCount = classes.filter((c) => (c.asisten || []).length < c.minAsisten).length;

  const q = query.trim().toLowerCase();
  const filteredClasses = classes.filter(
    (c) =>
      c.mataKuliah.toLowerCase().includes(q) ||
      (c.kodeMk || '').toLowerCase().includes(q) ||
      c.hari.toLowerCase().includes(q) ||
      c.kelas.toLowerCase().includes(q)
  );

  const openPeriodModal = (period = null) => {
    if (period?.isApproved || loading) return;
    setPeriodErr('');
    setPeriodForm(
      period
        ? {
            id: period.id,
            nama: period.nama,
            tanggalMulai: period.tanggalMulai,
            tanggalTutup: period.tanggalTutup,
            status: period.status,
            isApproved: Boolean(period.isApproved),
          }
        : EMPTY_PERIOD
    );
    setPeriodModal(true);
  };

  const openClassModal = (cls = null) => {
    if (isLocked || loading) return;
    setClassErr('');
    setClassForm(
      cls
        ? {
            id: cls.id,
            kodeMk: cls.kodeMk || '',
            mataKuliah: cls.mataKuliah,
            kelas: cls.kelas,
            hari: cls.hari,
            jamMulai: cls.jamMulai,
            jamSelesai: cls.jamSelesai,
            lokasi: cls.lokasi || 'Lab System Development',
            minAsisten: cls.minAsisten,
          }
        : EMPTY_CLASS
    );
    setClassModal(true);
  };

  const handleSavePeriod = async (e) => {
    e.preventDefault();
    if (savingRef.current || saving) return;
    if (!periodForm.nama.trim() || !periodForm.tanggalMulai || !periodForm.tanggalTutup) {
      return setPeriodErr('Lengkapi nama dan rentang tanggal periode.');
    }
    if (periodForm.tanggalMulai > periodForm.tanggalTutup) {
      return setPeriodErr('Tanggal tutup harus sama atau setelah tanggal mulai.');
    }
    savingRef.current = true;
    setSaving(true);
    setPeriodErr('');
    try {
      const res = await savePeriod({
        ...periodForm,
        id: periodForm.id || undefined,
      });
      if (!res.ok) return setPeriodErr(res.error);
      setPeriodModal(false);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const openExtendModal = (period) => {
    if (period.isApproved || loading) return;
    setExtendErr('');
    setExtendTarget(period);
    setExtendDate(addDaysIso(getExtendBaseDate(period.tanggalTutup), 7));
    setExtendReopen(true);
    setExtendReason('');
  };

  const handleExtendPeriod = async (e) => {
    e.preventDefault();
    if (!extendTarget || savingRef.current || saving) return;
    if (!extendDate) return setExtendErr('Pilih tanggal tutup baru.');
    if (extendTarget.tanggalTutup && extendDate <= extendTarget.tanggalTutup) {
      return setExtendErr(`Tanggal baru harus setelah ${extendTarget.tanggalTutup}.`);
    }
    const todayWib = getTodayIso();
    const willBeOpen = extendTarget.status === 'Dibuka' || extendReopen;
    if (willBeOpen && extendDate < todayWib) {
      return setExtendErr(`Tanggal tutup baru minimal hari ini (${todayWib} WIB) saat dibuka.`);
    }
    savingRef.current = true;
    setSaving(true);
    setExtendErr('');
    try {
      const res = await extendPeriod(extendTarget.id, {
        tanggalTutup: extendDate,
        bukaKembali: extendReopen,
        alasan: extendReason,
      });
      if (!res.ok) return setExtendErr(res.error);
      setExtendTarget(null);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleSaveClass = async (e) => {
    e.preventDefault();
    if (savingRef.current || saving) return;
    if (!classForm.mataKuliah.trim() || !classForm.kelas.trim()) {
      return setClassErr('Mata kuliah dan kelas wajib diisi.');
    }
    const startMin = timeToMinutes(classForm.jamMulai);
    const endMin = timeToMinutes(classForm.jamSelesai);
    if (Number.isNaN(startMin) || Number.isNaN(endMin) || startMin >= endMin) {
      return setClassErr('Jam selesai harus lebih besar dari jam mulai.');
    }
    const rawMinStr = String(classForm.minAsisten ?? '').trim();
    const minNum = Number(rawMinStr);
    if (!/^\d+$/.test(rawMinStr) || !Number.isInteger(minNum) || minNum < 6 || minNum > 50) {
      return setClassErr('Minimal asisten harus bilangan bulat antara 6 hingga 50 orang.');
    }
    savingRef.current = true;
    setSaving(true);
    setClassErr('');
    try {
      const res = await saveClass({
        ...classForm,
        minAsisten: minNum,
        id: classForm.id || undefined,
      });
      if (!res.ok) return setClassErr(res.error);
      setClassModal(false);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    if (confirmDelete.type === 'class') await deleteClass(confirmDelete.id);
    else await deletePeriod(confirmDelete.id);
    setConfirmDelete(null);
  };

  const kpis = [
    {
      label: 'Total Pendaftar',
      value: applicants.length,
      hint: selectedPeriod?.nama || '—',
      icon: Users,
      tone: 'bg-[#EEF4FF] text-[#1D63ED]',
    },
    {
      label: 'Menunggu Berkas',
      value: waitingCount,
      hint: 'Perlu verifikasi',
      icon: Clock,
      tone: 'bg-[#FEF6E0] text-[#9A5B06]',
    },
    {
      label: 'Peserta Magang',
      value: magangCount,
      hint:
        upgradingSchedules.length > 0
          ? `${upgradingSchedules.length} sesi upgrading`
          : 'Tahap upgrading',
      icon: GraduationCap,
      tone: 'bg-[#E9F9EF] text-[#157347]',
    },
    {
      label: 'Kelas < Kuota',
      value: underMinCount,
      hint:
        classes.length === 0
          ? 'Belum ada kelas'
          : underMinCount > 0
          ? 'Belum memenuhi'
          : 'Siap disahkan',
      icon: Calendar,
      tone: underMinCount > 0 ? 'bg-[#FEF2F2] text-[#DC2626]' : 'bg-[#E9F9EF] text-[#157347]',
    },
  ];

  return (
    <DashboardLayout
      role="koordinator"
      title="Dashboard"
      subtitle={selectedPeriod?.nama ? `Periode ${selectedPeriod.nama}` : undefined}
      headerRight={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => openPeriodModal(null)}
            className="btn-outline"
          >
            <Settings2 className="h-4 w-4" />
            Periode Baru
          </button>
          <button
            type="button"
            disabled={isLocked || !selectedPeriod || loading}
            onClick={() => openClassModal(null)}
            className="btn-primary"
            title={
              !selectedPeriod
                ? 'Buat periode terlebih dahulu'
                : isLocked
                ? 'Terkunci karena jadwal sudah disahkan'
                : 'Tambah kelas praktikum'
            }
          >
            <Plus className="h-4 w-4" />
            Kelas Baru
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {isLocked && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-success-fg)]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>Jadwal {selectedPeriod?.nama || ''} sudah disahkan dan terkunci.</span>
          </div>
        )}

        {pengesahan.status === 'Perlu Revisi' && pengesahan.catatanRevisi && (
          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-warn-fg)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words">
              Revisi dari Kepala Lab ({selectedPeriod?.nama || 'periode ini'}):{' '}
              {pengesahan.catatanRevisi}
            </span>
          </div>
        )}

        {/* KPI Row — uniform height & scale */}
        <section className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
          {kpis.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.label} className="kpi-card">
                <span className={`kpi-icon ${item.tone}`}>
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="kpi-label">{item.label}</p>
                  <p className="kpi-value">{item.value}</p>
                  <p className="kpi-hint">{item.hint}</p>
                </div>
              </div>
            );
          })}
        </section>

        {/* Periode Chips */}
        <section className="space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
            Periode Rekrutmen
          </p>
          <div className="flex flex-wrap gap-2">
            {periods.length === 0 ? (
              <span className="text-xs text-[var(--ink-secondary)]">Belum ada periode.</span>
            ) : (
              periods.map((p) => {
                const isViewing = p.id === selectedPeriod?.id;
                return (
                  <div
                    key={p.id}
                    className={`inline-flex max-w-full items-center gap-1.5 rounded-full border py-1 pl-3.5 pr-1.5 text-xs shadow-surface transition ${
                      isViewing
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border-default)] bg-white'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => selectPeriod(p.id)}
                      className={`truncate font-semibold disabled:opacity-60 ${
                        isViewing
                          ? 'text-[var(--accent-primary)]'
                          : 'text-[var(--ink-primary)] hover:text-[var(--accent-primary)]'
                      }`}
                      title="Tampilkan data periode ini"
                    >
                      {p.nama}
                    </button>
                    <StatusBadge status={p.status} />
                    <button
                      type="button"
                      disabled={Boolean(p.isApproved) || loading}
                      onClick={() => openExtendModal(p)}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--ink-muted)] transition hover:bg-white hover:text-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-35"
                      aria-label={`Perpanjang periode ${p.nama}`}
                      title={
                        p.isApproved
                          ? 'Terkunci (jadwal periode sudah disahkan)'
                          : 'Perpanjang periode'
                      }
                    >
                      <CalendarPlus className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(p.isApproved) || loading}
                      onClick={() => openPeriodModal(p)}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--ink-muted)] transition hover:bg-white hover:text-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-35"
                      aria-label={`Edit periode ${p.nama}`}
                      title={
                        p.isApproved ? 'Terkunci (jadwal periode sudah disahkan)' : 'Edit periode'
                      }
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(p.isApproved) || loading}
                      onClick={() => setConfirmDelete({ type: 'period', id: p.id, label: p.nama })}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--ink-muted)] transition hover:bg-[var(--status-danger-bg)] hover:text-[var(--status-danger-fg)] disabled:cursor-not-allowed disabled:opacity-35"
                      aria-label={`Hapus periode ${p.nama}`}
                      title={
                        p.isApproved ? 'Terkunci (jadwal periode sudah disahkan)' : 'Hapus periode'
                      }
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Search */}
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]" />
          <input
            type="search"
            aria-label="Cari kelas praktikum"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari kode, mata kuliah, atau hari..."
            className="input-field pl-10"
          />
        </div>

        {/* Classes List */}
        {filteredClasses.length === 0 ? (
          <EmptyState
            title={classes.length === 0 ? 'Belum ada kelas praktikum' : 'Kelas tidak ditemukan'}
            description={
              classes.length === 0
                ? 'Tambahkan kelas praktikum untuk periode ini.'
                : 'Coba ubah kata kunci pencarian.'
            }
            action={
              classes.length === 0 && !isLocked && selectedPeriod ? (
                <button type="button" onClick={() => openClassModal(null)} className="btn-primary">
                  <Plus className="h-4 w-4" />
                  Tambah Kelas
                </button>
              ) : null
            }
          />
        ) : (
          <>
            {/* Desktop Table */}
            <section className="card hidden overflow-x-auto lg:block">
              <div className="min-w-[780px]">
                <div className="table-head grid grid-cols-[1.6fr_60px_88px_116px_144px_100px] items-center gap-3 px-6 py-3">
                  <span>Mata Kuliah</span>
                  <span className="text-center">Kelas</span>
                  <span>Hari</span>
                  <span>Jam</span>
                  <span>Asisten</span>
                  <span className="text-right">Aksi</span>
                </div>
                <div className="divide-y divide-[var(--border-default)]">
                  {filteredClasses.map((cls) => (
                    <div
                      key={cls.id}
                      className="grid grid-cols-[1.6fr_60px_88px_116px_144px_100px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
                    >
                      <div className="min-w-0 leading-tight">
                        <p className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                          {cls.kodeMk ? `${cls.kodeMk} · ` : ''}
                          {cls.mataKuliah}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                          {cls.lokasi}
                        </p>
                        {(cls.asisten || []).some((a) => a.conflictReason) && (
                          <span
                            title={(cls.asisten || [])
                              .filter((a) => a.conflictReason)
                              .map((a) => `${a.nama}: ${a.conflictReason}`)
                              .join(' | ')}
                            className="chip-warn mt-1"
                          >
                            <AlertTriangle className="h-3 w-3" />
                            {(cls.asisten || []).filter((a) => a.conflictReason).length} override kuliah
                          </span>
                        )}
                      </div>
                      <div className="flex justify-center">
                        <span className="tabular inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-xs font-bold text-[var(--ink-primary)]">
                          {cls.kelas}
                        </span>
                      </div>
                      <span className="text-[13px] font-medium text-[var(--ink-primary)]">
                        {cls.hari}
                      </span>
                      <span className="tabular text-xs font-medium text-[var(--ink-secondary)]">
                        {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}
                      </span>
                      <QuotaProgressBar count={(cls.asisten || []).length} min={cls.minAsisten} />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={isLocked || loading}
                          onClick={() => openClassModal(cls)}
                          className="btn-ghost-blue w-9 px-0"
                          aria-label={`Edit ${cls.mataKuliah}`}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isLocked || loading}
                          onClick={() =>
                            setConfirmDelete({
                              type: 'class',
                              id: cls.id,
                              label: `${cls.mataKuliah} Kelas ${cls.kelas}`,
                            })
                          }
                          className="btn-danger-outline w-9 px-0"
                          aria-label={`Hapus ${cls.mataKuliah}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* Mobile & Tablet Cards */}
            <section className="space-y-3 lg:hidden">
              {filteredClasses.map((cls) => (
                <div key={cls.id} className="card space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-[var(--ink-primary)]">
                        {cls.kodeMk ? `${cls.kodeMk} · ` : ''}
                        {cls.mataKuliah}
                      </p>
                      <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                        Kelas {cls.kelas} · {cls.hari}{' '}
                        {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-[var(--ink-muted)]">
                        {cls.lokasi}
                      </p>
                      {(cls.asisten || []).some((a) => a.conflictReason) && (
                        <span
                          title={(cls.asisten || [])
                            .filter((a) => a.conflictReason)
                            .map((a) => `${a.nama}: ${a.conflictReason}`)
                            .join(' | ')}
                          className="chip-warn mt-1.5"
                        >
                          <AlertTriangle className="h-3 w-3" />
                          {(cls.asisten || []).filter((a) => a.conflictReason).length} override kuliah
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      <button
                        type="button"
                        disabled={isLocked || loading}
                        onClick={() => openClassModal(cls)}
                        className="btn-ghost-blue w-9 px-0"
                        aria-label={`Edit ${cls.mataKuliah}`}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isLocked || loading}
                        onClick={() =>
                          setConfirmDelete({
                            type: 'class',
                            id: cls.id,
                            label: `${cls.mataKuliah} Kelas ${cls.kelas}`,
                          })
                        }
                        className="btn-danger-outline w-9 px-0"
                        aria-label={`Hapus ${cls.mataKuliah}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <QuotaProgressBar count={(cls.asisten || []).length} min={cls.minAsisten} />
                </div>
              ))}
            </section>
          </>
        )}
      </div>

      {/* Modal Periode */}
      <Modal
        open={periodModal}
        onClose={saving ? () => {} : () => setPeriodModal(false)}
        title={periodForm.id ? 'Edit Periode' : 'Periode Baru'}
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
              placeholder="Contoh: Genap 2026/2027"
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
                  setPeriodForm({ ...periodForm, tanggalTutup: e.target.value });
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
              <option value="Dibuka" disabled={Boolean(periodForm.isApproved)}>
                Dibuka{periodForm.isApproved ? ' (Terkunci)' : ''}
              </option>
              <option value="Ditutup">Ditutup</option>
            </select>
            {periodForm.isApproved && (
              <p className="mt-1 text-[11px] text-[var(--ink-muted)]">
                Periode sudah disahkan Kepala Lab dan tidak dapat dibuka ulang.
              </p>
            )}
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

      {/* Modal Kelas */}
      <Modal
        open={classModal}
        onClose={saving ? () => {} : () => setClassModal(false)}
        title={classForm.id ? 'Edit Kelas Praktikum' : 'Tambah Kelas Praktikum'}
      >
        <form onSubmit={handleSaveClass} className="space-y-4" noValidate>
          {classErr && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{classErr}</span>
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[110px_1fr_76px]">
            <div>
              <label htmlFor="m-cls-kode" className="mb-1.5 block text-xs font-semibold">
                Kode MK
              </label>
              <input
                id="m-cls-kode"
                type="text"
                maxLength={16}
                value={classForm.kodeMk}
                onChange={(e) => setClassForm({ ...classForm, kodeMk: e.target.value })}
                placeholder="IF201"
                className="input-field tabular uppercase"
              />
            </div>
            <div>
              <label htmlFor="m-cls-mk" className="mb-1.5 block text-xs font-semibold">
                Mata Kuliah
              </label>
              <input
                id="m-cls-mk"
                type="text"
                maxLength={80}
                value={classForm.mataKuliah}
                onChange={(e) => setClassForm({ ...classForm, mataKuliah: e.target.value })}
                placeholder="Pemrograman Web"
                className="input-field"
                required
              />
            </div>
            <div>
              <label htmlFor="m-cls-kls" className="mb-1.5 block text-xs font-semibold">
                Kelas
              </label>
              <input
                id="m-cls-kls"
                type="text"
                maxLength={10}
                value={classForm.kelas}
                onChange={(e) => setClassForm({ ...classForm, kelas: e.target.value })}
                placeholder="A"
                className="input-field tabular uppercase"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="m-cls-hari" className="mb-1.5 block text-xs font-semibold">
                Hari
              </label>
              <select
                id="m-cls-hari"
                value={classForm.hari}
                onChange={(e) => setClassForm({ ...classForm, hari: e.target.value })}
                className="input-field"
              >
                {HARI_OPTIONS.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="m-cls-ruang" className="mb-1.5 block text-xs font-semibold">
                Ruangan
              </label>
              <input
                id="m-cls-ruang"
                type="text"
                maxLength={50}
                value={classForm.lokasi}
                onChange={(e) => setClassForm({ ...classForm, lokasi: e.target.value })}
                className="input-field"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="m-cls-mulai" className="mb-1.5 block text-xs font-semibold">
                Mulai
              </label>
              <input
                id="m-cls-mulai"
                type="time"
                value={classForm.jamMulai}
                onChange={(e) => setClassForm({ ...classForm, jamMulai: e.target.value })}
                className="input-field tabular"
              />
            </div>
            <div>
              <label htmlFor="m-cls-selesai" className="mb-1.5 block text-xs font-semibold">
                Selesai
              </label>
              <input
                id="m-cls-selesai"
                type="time"
                value={classForm.jamSelesai}
                onChange={(e) => setClassForm({ ...classForm, jamSelesai: e.target.value })}
                className="input-field tabular"
              />
            </div>
            <div>
              <label htmlFor="m-cls-min" className="mb-1.5 block text-xs font-semibold">
                Min. Asisten
              </label>
              <input
                id="m-cls-min"
                type="number"
                step={1}
                min={6}
                max={50}
                disabled={saving}
                value={classForm.minAsisten}
                onChange={(e) => {
                  setClassForm({ ...classForm, minAsisten: e.target.value });
                  if (classErr) setClassErr('');
                }}
                className="input-field tabular"
              />
            </div>
          </div>

          <div className="modal-footer">
            <button
              type="button"
              disabled={saving}
              onClick={() => setClassModal(false)}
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

      {/* Modal Perpanjang Periode */}
      <Modal
        open={Boolean(extendTarget)}
        onClose={saving ? () => {} : () => setExtendTarget(null)}
        title={`Perpanjang Periode · ${extendTarget?.nama || ''}`}
      >
        {extendTarget && (
          <form onSubmit={handleExtendPeriod} className="space-y-4" noValidate>
            {extendErr && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{extendErr}</span>
              </div>
            )}

            <div className="flex items-center justify-between rounded-xl bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs">
              <span className="text-[var(--ink-secondary)]">Tutup saat ini</span>
              <span className="tabular font-bold text-[var(--ink-primary)]">
                {formatShortDateId(extendTarget.tanggalTutup)}
              </span>
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold">Tambah Cepat</p>
              <div className="grid grid-cols-3 gap-2">
                {[3, 7, 14].map((days) => {
                  const targetIso = addDaysIso(getExtendBaseDate(extendTarget.tanggalTutup), days);
                  const active = extendDate === targetIso;
                  return (
                    <button
                      key={days}
                      type="button"
                      onClick={() => {
                        setExtendDate(targetIso);
                        if (extendErr) setExtendErr('');
                      }}
                      className={`filter-pill w-full justify-center ${
                        active
                          ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                          : 'border-[var(--border-default)] bg-white text-[var(--ink-primary)] hover:border-[var(--accent-primary)]'
                      }`}
                    >
                      +{days} Hari
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label htmlFor="ext-date" className="mb-1.5 block text-xs font-semibold">
                Tanggal Tutup Baru
              </label>
              <input
                id="ext-date"
                type="date"
                min={addDaysIso(extendTarget.tanggalTutup, 1)}
                value={extendDate}
                onChange={(e) => {
                  setExtendDate(e.target.value);
                  if (extendErr) setExtendErr('');
                }}
                className="input-field tabular"
                required
              />
            </div>

            {extendTarget.status === 'Ditutup' && (
              <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-[var(--ink-primary)]">
                <input
                  type="checkbox"
                  checked={extendReopen}
                  onChange={(e) => setExtendReopen(e.target.checked)}
                  className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent-primary)]"
                />
                <span>Buka kembali pendaftaran otomatis</span>
              </label>
            )}

            <div>
              <label htmlFor="ext-reason" className="mb-1.5 block text-xs font-semibold">
                Catatan (Opsional)
              </label>
              <input
                id="ext-reason"
                type="text"
                maxLength={160}
                value={extendReason}
                onChange={(e) => setExtendReason(e.target.value)}
                placeholder="Contoh: Kuota pendaftar belum memenuhi"
                className="input-field"
              />
            </div>

            <div className="modal-footer">
              <button
                type="button"
                disabled={saving}
                onClick={() => setExtendTarget(null)}
                className="btn-outline w-full sm:w-auto"
              >
                Batal
              </button>
              <button type="submit" disabled={saving} className="btn-primary w-full sm:w-auto">
                {saving ? 'Menyimpan…' : 'Perpanjang'}
              </button>
            </div>
          </form>
        )}
      </Modal>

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
