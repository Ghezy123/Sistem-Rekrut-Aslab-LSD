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

  const waitingCount = applicants.filter((a) => a.statusBerkas === 'Menunggu Verifikasi').length;
  const magangCount = applicants.filter((a) => a.upgrading).length;
  const underMinCount = classes.filter((c) => c.asisten.length < c.minAsisten).length;

  const filteredClasses = classes.filter(
    (c) =>
      c.mataKuliah.toLowerCase().includes(query.toLowerCase()) ||
      (c.kodeMk || '').toLowerCase().includes(query.toLowerCase()) ||
      c.hari.toLowerCase().includes(query.toLowerCase())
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
    if (!periodForm.nama.trim() || !periodForm.tanggalMulai || !periodForm.tanggalTutup) {
      return setPeriodErr('Lengkapi nama dan rentang tanggal periode.');
    }
    setSaving(true);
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
    if (!classForm.mataKuliah.trim() || !classForm.kelas.trim()) {
      return setClassErr('Mata kuliah dan kelas wajib diisi.');
    }
    setSaving(true);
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
      label: 'Kelas < 6 Asisten',
      value: underMinCount,
      hint: classes.length === 0 ? 'Belum ada kelas' : underMinCount > 0 ? 'Belum memenuhi' : 'Siap disahkan',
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
          <button type="button" onClick={() => openPeriodModal(null)} className="btn-outline text-xs">
            <Settings2 className="h-4 w-4" />
            Periode Baru
          </button>
          <button type="button" onClick={() => openClassModal(null)} className="btn-primary text-xs">
            <Plus className="h-4 w-4" />
            Kelas Baru
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        {/* KPI Row */}
        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {kpis.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.label} className="card flex items-center gap-4 p-5">
                <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${item.tone}`}>
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-[var(--ink-secondary)]">
                    {item.label}
                  </p>
                  <p className="font-display tabular text-2xl font-extrabold text-[var(--ink-primary)]">
                    {item.value}
                  </p>
                  <p className="truncate text-[11px] font-medium text-[var(--ink-muted)]">
                    {item.hint}
                  </p>
                </div>
              </div>
            );
          })}
        </section>

        {/* Periode Chips (clickable to edit/toggle/delete) */}
        <section className="space-y-2.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--ink-muted)]">
            Periode Rekrutmen
          </p>
          <div className="flex flex-wrap gap-2">
            {periods.length === 0 ? (
              <span className="text-xs text-[var(--ink-secondary)]">Belum ada periode.</span>
            ) : (
              periods.map((p) => (
                <div
                  key={p.id}
                  className="inline-flex items-center gap-2 rounded-full border border-[var(--border-default)] bg-white py-1.5 pl-3.5 pr-2 text-xs shadow-surface"
                >
                  <button
                    type="button"
                    onClick={() => openPeriodModal(p)}
                    className="font-semibold text-[var(--ink-primary)] hover:text-[var(--accent-primary)]"
                    title="Edit periode"
                  >
                    {p.nama}
                  </button>
                  <StatusBadge status={p.status} />
                  <button
                    type="button"
                    onClick={() => setConfirmDelete({ type: 'period', id: p.id, label: p.nama })}
                    className="rounded-full p-1 text-[var(--ink-muted)] hover:bg-[var(--status-danger-bg)] hover:text-[var(--status-danger-fg)]"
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
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari kode, mata kuliah, atau hari..."
            className="input-field pl-10"
          />
        </div>

        {/* Classes List */}
        {filteredClasses.length === 0 ? (
          <EmptyState
            title="Belum ada kelas praktikum"
            description="Tambahkan jadwal praktikum agar asisten lulus dapat memilih kelas."
            action={
              <button type="button" onClick={() => openClassModal(null)} className="btn-primary text-xs">
                <Plus className="h-4 w-4" />
                Tambah Kelas
              </button>
            }
          />
        ) : (
          <>
            <section className="card hidden overflow-hidden md:block">
              <div className="grid grid-cols-[1.5fr_64px_92px_124px_140px_140px] border-b border-[var(--border-default)] bg-[var(--bg-canvas)] px-6 py-3.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                <span>Mata Kuliah</span>
                <span>Kelas</span>
                <span>Hari</span>
                <span>Jam</span>
                <span>Asisten</span>
                <span className="text-right">Aksi</span>
              </div>
              <div className="divide-y divide-[var(--border-default)]">
                {filteredClasses.map((cls) => (
                  <div
                    key={cls.id}
                    className="grid grid-cols-[1.5fr_64px_92px_124px_140px_140px] items-center gap-2 px-6 py-4 text-sm transition hover:bg-[var(--bg-canvas)]"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-display font-bold text-[var(--ink-primary)]">
                        {cls.kodeMk ? `${cls.kodeMk} · ` : ''}
                        {cls.mataKuliah}
                      </p>
                      <p className="text-xs text-[var(--ink-secondary)]">{cls.lokasi}</p>
                    </div>
                    <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--bg-subtle)] font-mono text-xs font-bold">
                      {cls.kelas}
                    </span>
                    <span className="text-sm">{cls.hari}</span>
                    <span className="font-mono tabular text-xs text-[var(--ink-secondary)]">
                      {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}
                    </span>
                    <QuotaProgressBar count={cls.asisten.length} min={cls.minAsisten} />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => openClassModal(cls)}
                        className="btn-ghost-blue px-2.5"
                        aria-label={`Edit ${cls.mataKuliah}`}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDelete({
                            type: 'class',
                            id: cls.id,
                            label: `${cls.mataKuliah} Kelas ${cls.kelas}`,
                          })
                        }
                        className="btn-danger-outline px-2.5"
                        aria-label={`Hapus ${cls.mataKuliah}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="space-y-3 md:hidden">
              {filteredClasses.map((cls) => (
                <div key={cls.id} className="card space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-display text-sm font-bold">{cls.mataKuliah}</p>
                      <p className="text-xs text-[var(--ink-secondary)]">
                        Kelas {cls.kelas} · {cls.hari}{' '}
                        {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}
                      </p>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => openClassModal(cls)}
                        className="btn-ghost-blue px-2.5"
                        aria-label="Edit kelas"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDelete({
                            type: 'class',
                            id: cls.id,
                            label: `${cls.mataKuliah} Kelas ${cls.kelas}`,
                          })
                        }
                        className="btn-danger-outline px-2.5"
                        aria-label="Hapus kelas"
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
        <form onSubmit={handleSavePeriod} className="space-y-4">
          {periodErr && (
            <div role="alert" className="flex items-center gap-2 rounded-xl bg-[var(--status-danger-bg)] px-3 py-2 text-xs font-medium text-[var(--status-danger-fg)]">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{periodErr}</span>
            </div>
          )}
          <div>
            <label htmlFor="m-per-nama" className="mb-1 block text-xs font-semibold">
              Nama Periode
            </label>
            <input
              id="m-per-nama"
              type="text"
              value={periodForm.nama}
              onChange={(e) => setPeriodForm({ ...periodForm, nama: e.target.value })}
              placeholder="Contoh: Genap 2026/2027"
              className="input-field"
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="m-per-mulai" className="mb-1 block text-xs font-semibold">
                Tanggal Mulai
              </label>
              <input
                id="m-per-mulai"
                type="date"
                value={periodForm.tanggalMulai}
                onChange={(e) => setPeriodForm({ ...periodForm, tanggalMulai: e.target.value })}
                className="input-field font-mono tabular"
                required
              />
            </div>
            <div>
              <label htmlFor="m-per-tutup" className="mb-1 block text-xs font-semibold">
                Tanggal Tutup
              </label>
              <input
                id="m-per-tutup"
                type="date"
                value={periodForm.tanggalTutup}
                onChange={(e) => setPeriodForm({ ...periodForm, tanggalTutup: e.target.value })}
                className="input-field font-mono tabular"
                required
              />
            </div>
          </div>
          <div>
            <label htmlFor="m-per-status" className="mb-1 block text-xs font-semibold">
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
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setPeriodModal(false)} className="btn-outline text-xs">
              Batal
            </button>
            <button type="submit" disabled={saving} className="btn-primary text-xs">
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
        <form onSubmit={handleSaveClass} className="space-y-4">
          {classErr && (
            <div role="alert" className="flex items-center gap-2 rounded-xl bg-[var(--status-danger-bg)] px-3 py-2 text-xs font-medium text-[var(--status-danger-fg)]">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{classErr}</span>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-[120px_1fr_80px]">
            <div>
              <label htmlFor="m-cls-kode" className="mb-1 block text-xs font-semibold">
                Kode MK
              </label>
              <input
                id="m-cls-kode"
                type="text"
                value={classForm.kodeMk}
                onChange={(e) => setClassForm({ ...classForm, kodeMk: e.target.value })}
                placeholder="IF201"
                className="input-field font-mono uppercase"
              />
            </div>
            <div>
              <label htmlFor="m-cls-mk" className="mb-1 block text-xs font-semibold">
                Mata Kuliah
              </label>
              <input
                id="m-cls-mk"
                type="text"
                value={classForm.mataKuliah}
                onChange={(e) => setClassForm({ ...classForm, mataKuliah: e.target.value })}
                placeholder="Pemrograman Web"
                className="input-field"
                required
              />
            </div>
            <div>
              <label htmlFor="m-cls-kls" className="mb-1 block text-xs font-semibold">
                Kelas
              </label>
              <input
                id="m-cls-kls"
                type="text"
                value={classForm.kelas}
                onChange={(e) => setClassForm({ ...classForm, kelas: e.target.value })}
                placeholder="A"
                className="input-field font-mono uppercase"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="m-cls-hari" className="mb-1 block text-xs font-semibold">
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
              <label htmlFor="m-cls-ruang" className="mb-1 block text-xs font-semibold">
                Ruangan
              </label>
              <input
                id="m-cls-ruang"
                type="text"
                value={classForm.lokasi}
                onChange={(e) => setClassForm({ ...classForm, lokasi: e.target.value })}
                className="input-field"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor="m-cls-mulai" className="mb-1 block text-xs font-semibold">
                Mulai
              </label>
              <input
                id="m-cls-mulai"
                type="time"
                value={classForm.jamMulai}
                onChange={(e) => setClassForm({ ...classForm, jamMulai: e.target.value })}
                className="input-field font-mono tabular"
              />
            </div>
            <div>
              <label htmlFor="m-cls-selesai" className="mb-1 block text-xs font-semibold">
                Selesai
              </label>
              <input
                id="m-cls-selesai"
                type="time"
                value={classForm.jamSelesai}
                onChange={(e) => setClassForm({ ...classForm, jamSelesai: e.target.value })}
                className="input-field font-mono tabular"
              />
            </div>
            <div>
              <label htmlFor="m-cls-min" className="mb-1 block text-xs font-semibold">
                Min. Asisten
              </label>
              <input
                id="m-cls-min"
                type="number"
                min={6}
                value={classForm.minAsisten}
                onChange={(e) => setClassForm({ ...classForm, minAsisten: e.target.value })}
                className="input-field font-mono tabular"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setClassModal(false)} className="btn-outline text-xs">
              Batal
            </button>
            <button type="submit" disabled={saving} className="btn-primary text-xs">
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
