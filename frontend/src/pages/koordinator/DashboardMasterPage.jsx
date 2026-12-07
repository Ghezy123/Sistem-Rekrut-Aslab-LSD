import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Search,
  Pencil,
  Trash2,
  AlertCircle,
  Lock,
  Users,
  CheckCircle2,
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import ClassAssistantsModal from '../../components/ClassAssistantsModal';
import {
  StatusBadge,
  Modal,
  ConfirmModal,
  QuotaProgressBar,
  EmptyState,
  RevisionBadge,
  StatTile,
} from '../../components/UI';
import {
  useApp,
  HARI_OPTIONS,
  formatTimeDisplay,
  timeToMinutes,
} from '../../context/AppContext';
import { getTodayIsoWib } from '../../utils/security';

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
  origTanggalTutup: '',
  origStatus: 'Dibuka',
  status: 'Dibuka',
  isFinalized: false,
};

const EMPTY_SEMESTER = {
  id: '',
  nama: '',
  tanggalMulai: '',
  tanggalSelesai: '',
  isApproved: false,
};

export default function DashboardMasterPage() {
  const {
    applicants,
    upgradingSchedules,
    periods,
    selectedPeriod,
    semesters,
    selectedSemester,
    selectedSemesterId,
    loading,
    selectPeriod,
    selectSemester,
    classes,
    pengesahan,
    savePeriod,
    deletePeriod,
    finalizePeriod,
    saveSemester,
    deleteSemester,
    saveClass,
    deleteClass,
  } = useApp();

  const [query, setQuery] = useState('');
  const [periodModal, setPeriodModal] = useState(false);
  const [periodForm, setPeriodForm] = useState(EMPTY_PERIOD);
  const [periodErr, setPeriodErr] = useState('');

  const [semesterModal, setSemesterModal] = useState(false);
  const [semesterForm, setSemesterForm] = useState(EMPTY_SEMESTER);
  const [semesterErr, setSemesterErr] = useState('');

  const [classModal, setClassModal] = useState(false);
  const [classForm, setClassForm] = useState(EMPTY_CLASS);
  const [classErr, setClassErr] = useState('');

  const [confirmDelete, setConfirmDelete] = useState(null); // { type: 'class'|'period'|'semester', id, label }
  const [confirmFinalize, setConfirmFinalize] = useState(null); // { id, nama }
  const [manageClassId, setManageClassId] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    setQuery('');
    setClassModal(false);
    setClassErr('');
    setConfirmDelete(null);
    setManageClassId('');
  }, [selectedSemesterId]);

  const managedClass = manageClassId ? classes.find((c) => c.id === manageClassId) || null : null;

  const isLocked = pengesahan.status === 'Disahkan';
  const unfinishedPeriod = periods.find((p) => !p.isFinalized) || null;
  const unfinishedSemester = semesters.find((s) => !s.isApproved) || null;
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

  const openSemesterModal = (semester = null) => {
    if (semester?.isApproved || (!semester && unfinishedSemester) || loading) return;
    setSemesterErr('');
    setSemesterForm(
      semester
        ? {
            id: semester.id,
            nama: semester.nama,
            tanggalMulai: semester.tanggalMulai || '',
            tanggalSelesai: semester.tanggalSelesai || '',
            isApproved: Boolean(semester.isApproved),
          }
        : EMPTY_SEMESTER
    );
    setSemesterModal(true);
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
      return setPeriodErr('Tanggal tutup sudah lewat. Perpanjang tanggal tutup untuk membuka periode.');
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

  const handleSaveSemester = async (e) => {
    e.preventDefault();
    if (savingRef.current || saving) return;
    if (!semesterForm.nama.trim()) {
      return setSemesterErr('Nama semester wajib diisi.');
    }
    if (
      semesterForm.tanggalMulai &&
      semesterForm.tanggalSelesai &&
      semesterForm.tanggalMulai > semesterForm.tanggalSelesai
    ) {
      return setSemesterErr('Tanggal selesai harus sama atau setelah tanggal mulai.');
    }
    savingRef.current = true;
    setSaving(true);
    setSemesterErr('');
    try {
      const res = await saveSemester({
        id: semesterForm.id || undefined,
        nama: semesterForm.nama,
        tanggalMulai: semesterForm.tanggalMulai || null,
        tanggalSelesai: semesterForm.tanggalSelesai || null,
      });
      if (!res.ok) return setSemesterErr(res.error);
      setSemesterModal(false);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    if (confirmDelete.type === 'class') await deleteClass(confirmDelete.id);
    else if (confirmDelete.type === 'semester') await deleteSemester(confirmDelete.id);
    else await deletePeriod(confirmDelete.id);
    setConfirmDelete(null);
  };

  const handleConfirmFinalize = async () => {
    if (!confirmFinalize) return;
    await finalizePeriod(confirmFinalize.id);
    setConfirmFinalize(null);
  };

  const kpis = [
    {
      label: 'Total\nPendaftar',
      value: applicants.length,
      icon: 'users',
      tone: 'blue',
    },
    {
      label: 'Menunggu\nBerkas',
      value: waitingCount,
      icon: 'clock',
      tone: 'amber',
    },
    {
      label: 'Peserta\nMagang',
      value: magangCount,
      icon: 'grad',
      tone: 'green',
    },
    {
      label: underMinCount > 0 ? 'Kelas Belum\nKuota' : 'Semua Kelas\nTerpenuhi',
      value: underMinCount,
      icon: underMinCount > 0 ? 'alert' : 'check',
      tone: underMinCount > 0 ? 'red' : 'green',
    },
  ];

  return (
    <DashboardLayout
      role="koordinator"
      title="Dashboard"
      switcherMode="none"
      headerRight={
        pengesahan.status === 'Perlu Revisi' && pengesahan.catatanRevisi ? (
          <RevisionBadge
            note={pengesahan.catatanRevisi}
            periodName={selectedSemester?.nama}
          />
        ) : null
      }
    >
      <div className="space-y-5">
        {isLocked && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-success-fg)]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>
              Jadwal semester {selectedSemester?.nama || ''} sudah disahkan dan terkunci.
            </span>
          </div>
        )}

        {/* KPI Row — custom protruding icon tiles */}
        <section className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {kpis.map((item) => (
            <StatTile
              key={item.label}
              label={item.label}
              value={item.value}
              icon={item.icon}
              tone={item.tone}
            />
          ))}
        </section>

        {/* Independent Switchers: Periode OR vs Semester Praktikum */}
        <div className="grid gap-4 lg:grid-cols-2">
          {/* Periode OR Chips */}
          <section className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
              Periode OR
            </p>
            <div className="flex flex-wrap gap-2">
              {periods.length === 0 ? (
                <span className="text-xs text-[var(--ink-secondary)]">Belum ada periode OR.</span>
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
                        title="Tampilkan data rekrutmen periode ini"
                      >
                        {p.nama}
                      </button>
                      <StatusBadge status={p.isFinalized ? 'Selesai' : p.status} />
                      {!p.isFinalized && (
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => setConfirmFinalize({ id: p.id, nama: p.nama })}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--ink-muted)] transition hover:bg-[var(--status-success-bg)] hover:text-[var(--status-success-fg)] disabled:cursor-not-allowed disabled:opacity-35"
                          aria-label={`Selesaikan periode OR ${p.nama}`}
                          title="Tandai periode OR selesai & kunci"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={Boolean(p.isFinalized) || loading}
                        onClick={() => openPeriodModal(p)}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--ink-muted)] transition hover:bg-white hover:text-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-35"
                        aria-label={`Edit periode OR ${p.nama}`}
                        title={
                          p.isFinalized ? 'Terkunci (periode OR sudah selesai)' : 'Edit periode OR'
                        }
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(p.isFinalized) || loading}
                        onClick={() => setConfirmDelete({ type: 'period', id: p.id, label: p.nama })}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--ink-muted)] transition hover:bg-[var(--status-danger-bg)] hover:text-[var(--status-danger-fg)] disabled:cursor-not-allowed disabled:opacity-35"
                        aria-label={`Hapus periode OR ${p.nama}`}
                        title={
                          p.isFinalized ? 'Terkunci (periode OR sudah selesai)' : 'Hapus periode OR'
                        }
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })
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
                className={`focus-ring inline-flex h-[38px] shrink-0 items-center justify-center rounded-full border border-dashed border-[var(--border-strong)] bg-white text-xs font-medium text-[var(--ink-secondary)] transition hover:border-[var(--accent-primary)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-[var(--border-strong)] disabled:hover:bg-white disabled:hover:text-[var(--ink-secondary)] ${
                  periods.length > 0 ? 'w-[38px]' : 'gap-1.5 px-3.5'
                }`}
              >
                <Plus className="h-4 w-4" />
                {periods.length === 0 && <span>Periode OR</span>}
              </button>
            </div>
          </section>

          {/* Semester Praktikum Chips */}
          <section className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
              Semester Praktikum
            </p>
            <div className="flex flex-wrap gap-2">
              {semesters.length === 0 ? (
                <span className="text-xs text-[var(--ink-secondary)]">Belum ada semester.</span>
              ) : (
                semesters.map((s) => {
                  const isViewing = s.id === selectedSemester?.id;
                  const semBadge = s.isApproved
                    ? 'Disahkan'
                    : s.approvalStatus === 'Perlu Revisi'
                    ? 'Perlu Revisi'
                    : 'Aktif';
                  return (
                    <div
                      key={s.id}
                      className={`inline-flex max-w-full items-center gap-1.5 rounded-full border py-1 pl-3.5 pr-1.5 text-xs shadow-surface transition ${
                        isViewing
                          ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                          : 'border-[var(--border-default)] bg-white'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => selectSemester(s.id)}
                        className={`truncate font-semibold disabled:opacity-60 ${
                          isViewing
                            ? 'text-[var(--accent-primary)]'
                            : 'text-[var(--ink-primary)] hover:text-[var(--accent-primary)]'
                        }`}
                        title="Tampilkan kelas praktikum semester ini"
                      >
                        {s.nama}
                      </button>
                      <StatusBadge status={semBadge} />
                      <button
                        type="button"
                        disabled={Boolean(s.isApproved) || loading}
                        onClick={() => openSemesterModal(s)}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--ink-muted)] transition hover:bg-white hover:text-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-35"
                        aria-label={`Edit semester ${s.nama}`}
                        title={
                          s.isApproved ? 'Terkunci (jadwal semester sudah disahkan)' : 'Edit semester'
                        }
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(s.isApproved) || loading}
                        onClick={() =>
                          setConfirmDelete({ type: 'semester', id: s.id, label: s.nama })
                        }
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--ink-muted)] transition hover:bg-[var(--status-danger-bg)] hover:text-[var(--status-danger-fg)] disabled:cursor-not-allowed disabled:opacity-35"
                        aria-label={`Hapus semester ${s.nama}`}
                        title={
                          s.isApproved
                            ? 'Terkunci (jadwal semester sudah disahkan)'
                            : 'Hapus semester'
                        }
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })
              )}
              <button
                type="button"
                disabled={loading || Boolean(unfinishedSemester)}
                onClick={() => openSemesterModal(null)}
                title={
                  unfinishedSemester
                    ? `Sahkan semester ${unfinishedSemester.nama} terlebih dahulu sebelum membuat semester baru`
                    : 'Tambah semester praktikum baru'
                }
                aria-label="Tambah semester baru"
                className={`focus-ring inline-flex h-[38px] shrink-0 items-center justify-center rounded-full border border-dashed border-[var(--border-strong)] bg-white text-xs font-medium text-[var(--ink-secondary)] transition hover:border-[var(--accent-primary)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-[var(--border-strong)] disabled:hover:bg-white disabled:hover:text-[var(--ink-secondary)] ${
                  semesters.length > 0 ? 'w-[38px]' : 'gap-1.5 px-3.5'
                }`}
              >
                <Plus className="h-4 w-4" />
                {semesters.length === 0 && <span>Semester Baru</span>}
              </button>
            </div>
          </section>
        </div>

        {/* Search & Add Class Toolbar */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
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
          <button
            type="button"
            disabled={isLocked || !selectedSemester || loading}
            onClick={() => openClassModal(null)}
            className="btn-primary w-full sm:w-auto"
            title={
              !selectedSemester
                ? 'Buat semester praktikum terlebih dahulu'
                : isLocked
                ? 'Terkunci karena jadwal semester sudah disahkan'
                : 'Tambah kelas praktikum'
            }
          >
            <Plus className="h-4 w-4" />
            Kelas Baru
          </button>
        </div>

        {/* Classes List */}
        {filteredClasses.length === 0 ? (
          <EmptyState
            title={classes.length === 0 ? 'Belum ada kelas praktikum' : 'Kelas tidak ditemukan'}
            description={
              classes.length === 0
                ? 'Tambahkan kelas praktikum untuk semester ini.'
                : 'Coba ubah kata kunci pencarian.'
            }
            action={
              classes.length === 0 && !isLocked && selectedSemester ? (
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
              <div className="min-w-[810px]">
                <div className="table-head grid grid-cols-[1.6fr_60px_88px_116px_144px_132px] items-center gap-3 px-6 py-3">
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
                      className="grid grid-cols-[1.6fr_60px_88px_116px_144px_132px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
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
                      <QuotaProgressBar count={(cls.asisten || []).length} min={cls.minAsisten} />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => setManageClassId(cls.id)}
                          className="btn-action w-9 px-0"
                          title={isLocked ? 'Lihat daftar asisten' : 'Kelola asisten kelas'}
                          aria-label={
                            isLocked
                              ? `Lihat asisten ${cls.mataKuliah}`
                              : `Kelola asisten ${cls.mataKuliah}`
                          }
                        >
                          <Users className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isLocked || loading}
                          onClick={() => openClassModal(cls)}
                          className="btn-ghost-blue w-9 px-0"
                          title="Edit kelas"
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
                          title="Hapus kelas"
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
                        disabled={loading}
                        onClick={() => setManageClassId(cls.id)}
                        className="btn-action w-9 px-0"
                        title={isLocked ? 'Lihat daftar asisten' : 'Kelola asisten kelas'}
                        aria-label={
                          isLocked
                            ? `Lihat asisten ${cls.mataKuliah}`
                            : `Kelola asisten ${cls.mataKuliah}`
                        }
                      >
                        <Users className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isLocked || loading}
                        onClick={() => openClassModal(cls)}
                        className="btn-ghost-blue w-9 px-0"
                        title="Edit kelas"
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
                        title="Hapus kelas"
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

      {/* Modal Semester Praktikum */}
      <Modal
        open={semesterModal}
        onClose={saving ? () => {} : () => setSemesterModal(false)}
        title={semesterForm.id ? 'Edit Semester' : 'Semester Baru'}
      >
        <form onSubmit={handleSaveSemester} className="space-y-4" noValidate>
          {semesterErr && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{semesterErr}</span>
            </div>
          )}
          <div>
            <label htmlFor="m-sem-nama" className="mb-1.5 block text-xs font-semibold">
              Nama Semester
            </label>
            <input
              id="m-sem-nama"
              type="text"
              maxLength={60}
              disabled={saving}
              value={semesterForm.nama}
              onChange={(e) => {
                setSemesterForm({ ...semesterForm, nama: e.target.value });
                if (semesterErr) setSemesterErr('');
              }}
              placeholder="Contoh: Ganjil 2027/2028"
              className="input-field"
              required
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="m-sem-mulai" className="mb-1.5 block text-xs font-semibold">
                Tanggal Mulai <span className="font-normal text-[var(--ink-muted)]">(opsional)</span>
              </label>
              <input
                id="m-sem-mulai"
                type="date"
                disabled={saving}
                value={semesterForm.tanggalMulai}
                onChange={(e) => {
                  setSemesterForm({ ...semesterForm, tanggalMulai: e.target.value });
                  if (semesterErr) setSemesterErr('');
                }}
                className="input-field tabular"
              />
            </div>
            <div>
              <label htmlFor="m-sem-selesai" className="mb-1.5 block text-xs font-semibold">
                Tanggal Selesai{' '}
                <span className="font-normal text-[var(--ink-muted)]">(opsional)</span>
              </label>
              <input
                id="m-sem-selesai"
                type="date"
                min={semesterForm.tanggalMulai || undefined}
                disabled={saving}
                value={semesterForm.tanggalSelesai}
                onChange={(e) => {
                  setSemesterForm({ ...semesterForm, tanggalSelesai: e.target.value });
                  if (semesterErr) setSemesterErr('');
                }}
                className="input-field tabular"
              />
            </div>
          </div>
          <div className="modal-footer">
            <button
              type="button"
              disabled={saving}
              onClick={() => setSemesterModal(false)}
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

      <ClassAssistantsModal
        open={Boolean(managedClass)}
        onClose={() => setManageClassId('')}
        cls={managedClass}
        isLocked={isLocked}
      />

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
