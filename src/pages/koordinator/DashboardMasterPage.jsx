import React, { useState } from 'react';
import {
  Users,
  Clock,
  GraduationCap,
  Calendar,
  Plus,
  Settings2,
  Search,
  Pencil,
  Trash2,
  AlertCircle,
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
import { useApp, HARI_OPTIONS, formatTimeDisplay } from '../../context/AppContext';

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

const EMPTY_PERIOD = {
  id: '',
  nama: '',
  tanggalMulai: '',
  tanggalTutup: '',
  status: 'Dibuka',
};

export default function DashboardMasterPage() {
  const {
    applicants,
    periods,
    activePeriod,
    classes,
    pengesahan,
    savePeriod,
    deletePeriod,
    saveClass,
    deleteClass,
  } = useApp();

  const [query, setQuery] = useState('');
  const [periodModal, setPeriodModal] = useState(false);
  const [periodForm, setPeriodForm] = useState(EMPTY_PERIOD);
  const [periodErr, setPeriodErr] = useState('');

  const [classModal, setClassModal] = useState(false);
  const [classForm, setClassForm] = useState(EMPTY_CLASS);
  const [classErr, setClassErr] = useState('');

  const [confirmDelete, setConfirmDelete] = useState(null); // { type: 'class'|'period', id, label }
  const [saving, setSaving] = useState(false);

  const isLocked = pengesahan.status === 'Disahkan';
  const waitingCount = applicants.filter((a) => a.statusBerkas === 'Menunggu Verifikasi').length;
  const magangCount = applicants.filter((a) => a.upgrading).length;
  const underMinCount = classes.filter((c) => c.asisten.length < c.minAsisten).length;

  const q = query.trim().toLowerCase();
  const filteredClasses = classes.filter(
    (c) =>
      c.mataKuliah.toLowerCase().includes(q) ||
      (c.kodeMk || '').toLowerCase().includes(q) ||
      c.hari.toLowerCase().includes(q) ||
      c.kelas.toLowerCase().includes(q)
  );

  const openPeriodModal = (period = null) => {
    setPeriodErr('');
    setPeriodForm(
      period
        ? {
            id: period.id,
            nama: period.nama,
            tanggalMulai: period.tanggalMulai,
            tanggalTutup: period.tanggalTutup,
            status: period.status,
          }
        : EMPTY_PERIOD
    );
    setPeriodModal(true);
  };

  const openClassModal = (cls = null) => {
    if (isLocked) return;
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
    if (saving) return;
    if (!periodForm.nama.trim() || !periodForm.tanggalMulai || !periodForm.tanggalTutup) {
      return setPeriodErr('Lengkapi nama dan rentang tanggal periode.');
    }
    setSaving(true);
    setPeriodErr('');
    const res = await savePeriod({
      ...periodForm,
      id: periodForm.id || undefined,
    });
    setSaving(false);
    if (!res.ok) return setPeriodErr(res.error);
    setPeriodModal(false);
  };

  const handleSaveClass = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!classForm.mataKuliah.trim() || !classForm.kelas.trim()) {
      return setClassErr('Mata kuliah dan kelas wajib diisi.');
    }
    const minNum = Number(classForm.minAsisten);
    if (!Number.isFinite(minNum) || minNum < 6 || minNum > 50) {
      return setClassErr('Minimal asisten harus antara 6 hingga 50 orang.');
    }
    setSaving(true);
    setClassErr('');
    const res = await saveClass({
      ...classForm,
      id: classForm.id || undefined,
    });
    setSaving(false);
    if (!res.ok) return setClassErr(res.error);
    setClassModal(false);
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
      hint: activePeriod?.nama || '—',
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
      hint: 'Tahap upgrading',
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
      subtitle="Data master periode & kelas praktikum."
      headerRight={
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => openPeriodModal(null)} className="btn-outline">
            <Settings2 className="h-4 w-4" />
            Periode Baru
          </button>
          <button
            type="button"
            disabled={isLocked}
            onClick={() => openClassModal(null)}
            className="btn-primary"
            title={isLocked ? 'Terkunci karena jadwal sudah disahkan' : 'Tambah kelas praktikum'}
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
            <span>Jadwal praktikum telah disahkan Kepala Lab dan terkunci.</span>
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
              periods.map((p) => (
                <div
                  key={p.id}
                  className="inline-flex max-w-full items-center gap-2 rounded-full border border-[var(--border-default)] bg-white py-1 pl-3.5 pr-1.5 text-xs shadow-surface"
                >
                  <button
                    type="button"
                    onClick={() => openPeriodModal(p)}
                    className="truncate font-semibold text-[var(--ink-primary)] hover:text-[var(--accent-primary)]"
                    title="Edit periode"
                  >
                    {p.nama}
                  </button>
                  <StatusBadge status={p.status} />
                  <button
                    type="button"
                    onClick={() => setConfirmDelete({ type: 'period', id: p.id, label: p.nama })}
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--ink-muted)] transition hover:bg-[var(--status-danger-bg)] hover:text-[var(--status-danger-fg)]"
                    aria-label={`Hapus periode ${p.nama}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))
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
                ? 'Tambahkan jadwal praktikum agar asisten lulus dapat memilih kelas.'
                : 'Coba ubah kata kunci pencarian.'
            }
            action={
              classes.length === 0 && !isLocked ? (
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
                      <QuotaProgressBar count={cls.asisten.length} min={cls.minAsisten} />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={isLocked}
                          onClick={() => openClassModal(cls)}
                          className="btn-ghost-blue w-9 px-0"
                          aria-label={`Edit ${cls.mataKuliah}`}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isLocked}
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
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      <button
                        type="button"
                        disabled={isLocked}
                        onClick={() => openClassModal(cls)}
                        className="btn-ghost-blue w-9 px-0"
                        aria-label={`Edit ${cls.mataKuliah}`}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isLocked}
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
                  <QuotaProgressBar count={cls.asisten.length} min={cls.minAsisten} />
                </div>
              ))}
            </section>
          </>
        )}
      </div>

      {/* Modal Periode */}
      <Modal
        open={periodModal}
        onClose={() => setPeriodModal(false)}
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
              value={periodForm.nama}
              onChange={(e) => setPeriodForm({ ...periodForm, nama: e.target.value })}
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
                value={periodForm.tanggalMulai}
                onChange={(e) => setPeriodForm({ ...periodForm, tanggalMulai: e.target.value })}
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
                value={periodForm.tanggalTutup}
                onChange={(e) => setPeriodForm({ ...periodForm, tanggalTutup: e.target.value })}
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
              value={periodForm.status}
              onChange={(e) => setPeriodForm({ ...periodForm, status: e.target.value })}
              className="input-field"
            >
              <option value="Dibuka">Dibuka</option>
              <option value="Ditutup">Ditutup</option>
            </select>
          </div>
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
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
        onClose={() => setClassModal(false)}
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
                min={6}
                max={50}
                value={classForm.minAsisten}
                onChange={(e) => setClassForm({ ...classForm, minAsisten: e.target.value })}
                className="input-field tabular"
              />
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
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
