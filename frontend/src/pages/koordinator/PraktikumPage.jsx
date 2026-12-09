import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Search,
  Pencil,
  Trash2,
  AlertCircle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Lock,
  RotateCcw,
  Users,
  FileText,
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import ClassAssistantsModal from '../../components/ClassAssistantsModal';
import CourseDocsModal, { normalizeCourseKeyClient } from '../../components/CourseDocsModal';
import {
  StatusBadge,
  Modal,
  ConfirmModal,
  AlertPopupModal,
  QuotaProgressBar,
  EmptyState,
  RevisionBadge,
  StatTile,
} from '../../components/UI';
import {
  useApp,
  formatTimeDisplay,
  timeToMinutes,
} from '../../context/AppContext';
import {
  formatIsoDateId,
  getIndonesianDayFromIso,
  getSessionTimeState,
  getTodayIsoWib,
  isValidIsoDate,
} from '../../utils/security';

const SEMESTER_NAME_RE = /^(Ganjil|Genap)\s+(.+)$/i;

function suggestNextSemester(semesters = []) {
  const latest = semesters[0]?.nama || '';
  const match = latest.trim().match(/^(Ganjil|Genap)\s+(\d{4})\/(\d{4})$/i);
  if (match) {
    const isGanjil = match[1].toLowerCase() === 'ganjil';
    const y1 = Number(match[2]);
    const y2 = Number(match[3]);
    if (isGanjil) {
      return { jenis: 'Genap', tahunAjaran: `${y1}/${y2}` };
    }
    return { jenis: 'Ganjil', tahunAjaran: `${y1 + 1}/${y2 + 1}` };
  }
  const today = getTodayIsoWib();
  const yr = Number(today.slice(0, 4)) || 2026;
  const mo = Number(today.slice(5, 7)) || 1;
  if (mo >= 8) {
    return { jenis: 'Ganjil', tahunAjaran: `${yr}/${yr + 1}` };
  }
  return { jenis: 'Genap', tahunAjaran: `${yr - 1}/${yr}` };
}

const EMPTY_SESSION = {
  id: '',
  kodeMk: '',
  mataKuliah: '',
  kelas: '',
  tanggal: '',
  hari: 'Senin',
  jamMulai: '08:00',
  jamSelesai: '10:00',
  lokasi: 'Lab System Development',
  minAsisten: 1,
  maxAsisten: '',
  sks: 2,
  semesterMatkul: '',
};

const SESSION_STATUS_HINT = {
  Terjadwal: 'Belum mulai (WIB) — asisten masih dapat memilih atau membatalkan jadwal.',
  Berlangsung: 'Sedang berlangsung (WIB) — pilihan mandiri asisten terkunci otomatis.',
  'Menunggu Konfirmasi':
    'Jam selesai sudah lewat — cek kehadiran/backup & SKS lalu klik tombol centang Selesai.',
  Selesai: 'Sudah dikonfirmasi selesai oleh Koordinator Lab dan siap disahkan Kepala Lab.',
};

function resolveSessionStatus(cls, nowMs) {
  if (cls.isCompleted) return 'Selesai';
  const local = getSessionTimeState(
    cls.tanggal,
    cls.jamMulai,
    cls.jamSelesai,
    false,
    new Date(nowMs)
  );
  if (cls.hasEnded || local.hasEnded) return 'Menunggu Konfirmasi';
  if (cls.hasStarted || local.hasStarted) return 'Berlangsung';
  return 'Terjadwal';
}

const EMPTY_SEMESTER = {
  id: '',
  useCustomName: false,
  jenis: 'Ganjil',
  tahunAjaran: '',
  customNama: '',
  tanggalMulai: '',
  tanggalSelesai: '',
  isApproved: false,
};

export default function PraktikumPage() {
  const {
    semesters,
    selectedSemester,
    selectedSemesterId,
    loading,
    selectSemester,
    classes,
    courseApprovals,
    pengesahan,
    saveSemester,
    deleteSemester,
    saveClass,
    deleteClass,
    setClassCompleted,
  } = useApp();

  const [query, setQuery] = useState('');
  const [semesterModal, setSemesterModal] = useState(false);
  const [semesterForm, setSemesterForm] = useState(EMPTY_SEMESTER);
  const [semesterErr, setSemesterErr] = useState('');

  const [classModal, setClassModal] = useState(false);
  const [classForm, setClassForm] = useState(EMPTY_SESSION);
  const [classErr, setClassErr] = useState('');

  const [confirmDelete, setConfirmDelete] = useState(null); // { type: 'class'|'semester', id, label }
  const [manageClassId, setManageClassId] = useState('');
  const [docsModalOpen, setDocsModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState('');
  const [nowTick, setNowTick] = useState(() => Date.now());
  const savingRef = useRef(false);
  const togglingRef = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setQuery('');
    setClassModal(false);
    setClassErr('');
    setConfirmDelete(null);
    setManageClassId('');
  }, [selectedSemesterId]);

  const managedClass = manageClassId ? classes.find((c) => c.id === manageClassId) || null : null;

  const isLocked = pengesahan.status === 'Disahkan';
  const approvedCourseKeys = new Set(
    (courseApprovals || [])
      .filter((a) => a.status === 'Disetujui')
      .map((a) => a.courseKey)
  );
  const revisionCourses = (courseApprovals || []).filter((a) => a.status === 'Perlu Revisi');
  const unfinishedSemester = semesters.find((s) => !s.isApproved) || null;
  const completedCount = classes.filter((c) => Boolean(c.isCompleted)).length;
  const pendingCompleteCount = classes.length - completedCount;

  const q = query.trim().toLowerCase();
  const filteredClasses = classes.filter((c) => {
    if (!q) return true;
    const dateText = c.tanggal ? formatIsoDateId(c.tanggal).toLowerCase() : '';
    return (
      c.mataKuliah.toLowerCase().includes(q) ||
      (c.kodeMk || '').toLowerCase().includes(q) ||
      c.kelas.toLowerCase().includes(q) ||
      c.hari.toLowerCase().includes(q) ||
      (c.tanggal || '').includes(q) ||
      dateText.includes(q)
    );
  });

  const openSemesterModal = (semester = null) => {
    if (semester?.isApproved || (!semester && unfinishedSemester) || loading) return;
    setSemesterErr('');
    if (semester) {
      const m = String(semester.nama || '').trim().match(SEMESTER_NAME_RE);
      setSemesterForm(
        m
          ? {
              id: semester.id,
              useCustomName: false,
              jenis: m[1].toLowerCase() === 'genap' ? 'Genap' : 'Ganjil',
              tahunAjaran: m[2].trim(),
              customNama: semester.nama,
              tanggalMulai: semester.tanggalMulai || '',
              tanggalSelesai: semester.tanggalSelesai || '',
              isApproved: Boolean(semester.isApproved),
            }
          : {
              id: semester.id,
              useCustomName: true,
              jenis: 'Ganjil',
              tahunAjaran: '',
              customNama: semester.nama || '',
              tanggalMulai: semester.tanggalMulai || '',
              tanggalSelesai: semester.tanggalSelesai || '',
              isApproved: Boolean(semester.isApproved),
            }
      );
    } else {
      const next = suggestNextSemester(semesters);
      setSemesterForm({
        ...EMPTY_SEMESTER,
        jenis: next.jenis,
        tahunAjaran: next.tahunAjaran,
      });
    }
    setSemesterModal(true);
  };

  const openClassModal = (cls = null) => {
    if (isLocked || loading || cls?.isCompleted) return;
    setClassErr('');
    setClassForm(
      cls
        ? {
            id: cls.id,
            kodeMk: cls.kodeMk || '',
            mataKuliah: cls.mataKuliah,
            kelas: cls.kelas,
            tanggal: cls.tanggal || '',
            hari: cls.hari,
            jamMulai: cls.jamMulai,
            jamSelesai: cls.jamSelesai,
            lokasi: cls.lokasi || 'Lab System Development',
            minAsisten: cls.minAsisten ?? 1,
            maxAsisten: cls.maxAsisten != null ? String(cls.maxAsisten) : '',
            sks: cls.sks ?? 2,
            semesterMatkul: cls.semesterMatkul != null ? String(cls.semesterMatkul) : '',
          }
        : { ...EMPTY_SESSION, tanggal: getTodayIsoWib() }
    );
    setClassModal(true);
  };

  const handleToggleCompleted = async (cls) => {
    if (isLocked || loading || togglingRef.current || togglingId) return;
    togglingRef.current = true;
    setTogglingId(cls.id);
    try {
      await setClassCompleted(cls.id, !cls.isCompleted);
    } finally {
      togglingRef.current = false;
      setTogglingId('');
    }
  };

  const handleSaveSemester = async (e) => {
    e.preventDefault();
    if (savingRef.current || saving) return;
    const composedName = semesterForm.useCustomName
      ? semesterForm.customNama.trim()
      : `${semesterForm.jenis} ${semesterForm.tahunAjaran.trim()}`.trim();

    if (!semesterForm.useCustomName && !semesterForm.tahunAjaran.trim()) {
      return setSemesterErr('Tahun ajaran wajib diisi (contoh: 2027/2028).');
    }
    if (!composedName) {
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
        nama: composedName,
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

  const handleSaveClass = async (e) => {
    e.preventDefault();
    if (savingRef.current || saving) return;
    if (!classForm.mataKuliah.trim() || !classForm.kelas.trim()) {
      return setClassErr('Mata kuliah dan kelas wajib diisi.');
    }
    const cleanTanggal = String(classForm.tanggal || '').trim();
    if (!cleanTanggal && !classForm.id) {
      return setClassErr('Tanggal pelaksanaan praktikum wajib diisi.');
    }
    if (cleanTanggal && !isValidIsoDate(cleanTanggal)) {
      return setClassErr('Format tanggal praktikum tidak valid.');
    }
    const todayWib = getTodayIsoWib();
    const editingSameDate = classForm.id && classes.find((c) => c.id === classForm.id)?.tanggal === cleanTanggal;
    if (cleanTanggal && !editingSameDate && cleanTanggal < todayWib) {
      return setClassErr(`Tanggal praktikum tidak boleh sebelum hari ini (${todayWib}).`);
    }
    const startMin = timeToMinutes(classForm.jamMulai);
    const endMin = timeToMinutes(classForm.jamSelesai);
    if (Number.isNaN(startMin) || Number.isNaN(endMin) || startMin >= endMin) {
      return setClassErr('Jam selesai harus lebih besar dari jam mulai.');
    }
    const rawMinStr = String(classForm.minAsisten ?? '').trim();
    const minNum = Number(rawMinStr);
    if (!/^\d+$/.test(rawMinStr) || !Number.isInteger(minNum) || minNum < 1 || minNum > 50) {
      return setClassErr('Minimal asisten harus bilangan bulat antara 1 hingga 50 orang.');
    }
    const rawMaxStr = String(classForm.maxAsisten ?? '').trim();
    let maxNum = null;
    if (rawMaxStr !== '') {
      const parsedMax = Number(rawMaxStr);
      if (
        !/^\d+$/.test(rawMaxStr) ||
        !Number.isInteger(parsedMax) ||
        parsedMax < minNum ||
        parsedMax > 50
      ) {
        return setClassErr(
          `Maksimal asisten harus bilangan bulat antara ${minNum} hingga 50 orang.`
        );
      }
      maxNum = parsedMax;
    }
    const sksNum = Number(classForm.sks);
    if (!Number.isInteger(sksNum) || sksNum < 1 || sksNum > 6) {
      return setClassErr('Bobot SKS harus bilangan bulat antara 1 hingga 6.');
    }
    const rawSmtStr = String(classForm.semesterMatkul ?? '').trim();
    let smtNum = null;
    if (rawSmtStr !== '') {
      const parsedSmt = Number(rawSmtStr);
      if (!Number.isInteger(parsedSmt) || parsedSmt < 1 || parsedSmt > 8) {
        return setClassErr('Semester mata kuliah harus antara 1 hingga 8.');
      }
      smtNum = parsedSmt;
    }
    const derivedHari = cleanTanggal ? getIndonesianDayFromIso(cleanTanggal) : classForm.hari;
    savingRef.current = true;
    setSaving(true);
    setClassErr('');
    try {
      const res = await saveClass({
        id: classForm.id || undefined,
        kodeMk: classForm.kodeMk,
        mataKuliah: classForm.mataKuliah,
        kelas: classForm.kelas,
        tanggal: cleanTanggal || null,
        hari: derivedHari,
        jamMulai: classForm.jamMulai,
        jamSelesai: classForm.jamSelesai,
        lokasi: classForm.lokasi,
        minAsisten: minNum,
        maxAsisten: maxNum,
        sks: sksNum,
        semesterMatkul: smtNum,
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
    else await deleteSemester(confirmDelete.id);
    setConfirmDelete(null);
  };

  const derivedDayLabel = isValidIsoDate(classForm.tanggal)
    ? getIndonesianDayFromIso(classForm.tanggal)
    : '';

  return (
    <DashboardLayout
      role="koordinator"
      title="Jadwal Praktikum"
      switcherMode="none"
      headerRight={
        pengesahan.status === 'Perlu Revisi' && pengesahan.catatanRevisi ? (
          <RevisionBadge note={pengesahan.catatanRevisi} periodName={selectedSemester?.nama} />
        ) : null
      }
    >
      <div className="space-y-5">
        {isLocked && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-success-fg)]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>
              Jadwal semester {selectedSemester?.nama || ''} sudah disetujui seluruhnya dan terkunci.
            </span>
          </div>
        )}
        {revisionCourses.length > 0 && (
          <div className="flex items-start gap-2.5 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-4 py-3 text-xs text-[var(--status-warn-fg)]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-1">
              <p className="font-semibold">Revisi dari Kepala Lab:</p>
              {revisionCourses.map((rc) => (
                <p key={rc.courseKey}>
                  <strong>{rc.mataKuliah}:</strong> {rc.catatanRevisi}
                </p>
              ))}
            </div>
          </div>
        )}

        {/* KPI Row */}
        <section className="grid gap-3.5 sm:grid-cols-3">
          <StatTile
            label={'Total\nPertemuan'}
            value={classes.length}
            icon="layers"
            tone="blue"
          />
          <StatTile
            label={'Sudah\nSelesai'}
            value={completedCount}
            icon="check"
            tone="green"
          />
          <StatTile
            label={'Menunggu\nSelesai'}
            value={pendingCompleteCount}
            icon={pendingCompleteCount > 0 ? 'alert' : 'check'}
            tone={pendingCompleteCount > 0 ? 'amber' : 'green'}
          />
        </section>

        {/* Semester Praktikum Selector */}
        <section className="space-y-2">
          <label
            htmlFor="semester-select"
            className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--ink-muted)]"
          >
            Semester Praktikum
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {semesters.length === 0 ? (
              <span className="text-xs text-[var(--ink-secondary)]">Belum ada semester.</span>
            ) : (
              <>
                <div className="relative w-full sm:inline-flex sm:w-auto sm:max-w-[380px]">
                  <Calendar
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                    aria-hidden="true"
                  />
                  <select
                    id="semester-select"
                    title={selectedSemester?.nama || undefined}
                    disabled={loading}
                    value={selectedSemester?.id || ''}
                    onChange={(e) => selectSemester(e.target.value)}
                    className="input-field w-full cursor-pointer appearance-none pl-9 pr-9 font-semibold sm:w-auto sm:min-w-[260px] sm:max-w-full"
                  >
                    {semesters.map((s) => {
                      const semBadge = s.isApproved
                        ? 'Disetujui'
                        : s.approvalStatus === 'Perlu Revisi'
                        ? 'Revisi'
                        : 'Aktif';
                      return (
                        <option key={s.id} value={s.id}>
                          {s.nama} — {semBadge}
                        </option>
                      );
                    })}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                    aria-hidden="true"
                  />
                </div>
                {selectedSemester && (
                  <>
                    <button
                      type="button"
                      disabled={Boolean(selectedSemester.isApproved) || loading}
                      onClick={() => openSemesterModal(selectedSemester)}
                      className="btn-outline w-10 px-0 text-[var(--accent-primary)] hover:border-[var(--accent-border)] hover:bg-[var(--accent-soft)]"
                      aria-label={`Edit semester ${selectedSemester.nama}`}
                      title={
                        selectedSemester.isApproved
                          ? 'Terkunci (jadwal semester sudah disahkan)'
                          : 'Edit semester'
                      }
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(selectedSemester.isApproved) || loading}
                      onClick={() =>
                        setConfirmDelete({
                          type: 'semester',
                          id: selectedSemester.id,
                          label: selectedSemester.nama,
                        })
                      }
                      className="btn-danger-outline-lg w-10 px-0"
                      aria-label={`Hapus semester ${selectedSemester.nama}`}
                      title={
                        selectedSemester.isApproved
                          ? 'Terkunci (jadwal semester sudah disahkan)'
                          : 'Hapus semester'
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
              disabled={loading || Boolean(unfinishedSemester)}
              onClick={() => openSemesterModal(null)}
              title={
                unfinishedSemester
                  ? `Sahkan semester ${unfinishedSemester.nama} terlebih dahulu sebelum memulai semester baru`
                  : 'Mulai semester praktikum baru'
              }
              aria-label="Mulai semester baru"
              className="btn-outline"
            >
              <Plus className="h-4 w-4" />
              <span>{semesters.length === 0 ? 'Mulai Semester' : 'Semester Baru'}</span>
            </button>
          </div>
        </section>

        {/* Search & Add Session Toolbar */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]" />
            <input
              type="search"
              aria-label="Cari jadwal praktikum"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari mata kuliah, kelas, atau tanggal..."
              className="input-field pl-10"
            />
          </div>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            {classes.length > 0 && (
              <button
                type="button"
                disabled={loading || !selectedSemester}
                onClick={() => setDocsModalOpen(true)}
                className="btn-outline w-full sm:w-auto"
                title="Unggah 3 dokumen per mata kuliah untuk verifikasi Kepala Lab"
              >
                <FileText className="h-4 w-4" />
                Dokumen Matkul
              </button>
            )}
            <button
              type="button"
              disabled={isLocked || !selectedSemester || loading}
              onClick={() => openClassModal(null)}
              className="btn-primary w-full sm:w-auto"
              title={
                !selectedSemester
                  ? 'Mulai semester praktikum terlebih dahulu'
                  : isLocked
                  ? 'Terkunci karena jadwal semester sudah disahkan'
                  : 'Tambah pertemuan praktikum'
              }
            >
              <Plus className="h-4 w-4" />
              Jadwal Baru
            </button>
          </div>
        </div>

        {/* Practicum Sessions List */}
        {filteredClasses.length === 0 ? (
          <EmptyState
            title={classes.length === 0 ? 'Belum ada jadwal praktikum' : 'Jadwal tidak ditemukan'}
            description={
              classes.length === 0
                ? selectedSemester
                  ? 'Tambahkan pertemuan praktikum setelah menerima info dari dosen.'
                  : 'Mulai semester Ganjil/Genap terlebih dahulu.'
                : 'Coba ubah kata kunci pencarian.'
            }
            action={
              classes.length === 0 && !isLocked && selectedSemester ? (
                <button type="button" onClick={() => openClassModal(null)} className="btn-primary">
                  <Plus className="h-4 w-4" />
                  Tambah Jadwal
                </button>
              ) : classes.length === 0 && !selectedSemester && !unfinishedSemester ? (
                <button
                  type="button"
                  onClick={() => openSemesterModal(null)}
                  className="btn-primary"
                >
                  <Plus className="h-4 w-4" />
                  Mulai Semester
                </button>
              ) : null
            }
          />
        ) : (
          <>
            {/* Desktop Table */}
            <section className="card hidden overflow-x-auto lg:block">
              <div className="min-w-[954px]">
                <div className="table-head grid grid-cols-[minmax(210px,1.8fr)_minmax(52px,0.4fr)_minmax(144px,0.95fr)_minmax(148px,0.95fr)_minmax(128px,0.85fr)_164px] items-center gap-3 px-6 py-3">
                  <span>Mata Kuliah</span>
                  <span className="text-center">Kelas</span>
                  <span>Waktu</span>
                  <span>Status</span>
                  <span>Asisten</span>
                  <span className="text-right">Aksi</span>
                </div>
                <div className="divide-y divide-[var(--border-default)]">
                  {filteredClasses.map((cls) => {
                    const courseApproved = approvedCourseKeys.has(
                      normalizeCourseKeyClient(cls.kodeMk, cls.mataKuliah)
                    );
                    const rowLocked = isLocked || courseApproved;
                    const dateLabel = cls.tanggal ? formatIsoDateId(cls.tanggal) : cls.hari;
                    const assignedCount = (cls.asisten || []).length;
                    const underMin = assignedCount < (cls.minAsisten || 1);
                    const sessionStatus = resolveSessionStatus(cls, nowTick);
                    const metaText = [
                      `${cls.sks || 2} SKS`,
                      cls.semesterMatkul ? `Smt ${cls.semesterMatkul}` : '',
                      cls.lokasi || '',
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    const courseTitle = `${cls.kodeMk ? `${cls.kodeMk} · ` : ''}${cls.mataKuliah}`;
                    const rowBusy = togglingId === cls.id;
                    return (
                      <div
                        key={cls.id}
                        className="grid grid-cols-[minmax(210px,1.8fr)_minmax(52px,0.4fr)_minmax(144px,0.95fr)_minmax(148px,0.95fr)_minmax(128px,0.85fr)_164px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
                      >
                        <div className="min-w-0 leading-tight">
                          <p
                            title={courseTitle}
                            className="truncate text-[13px] font-semibold text-[var(--ink-primary)]"
                          >
                            {courseTitle}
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
                            {dateLabel}
                          </p>
                          <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                            {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}
                          </p>
                        </div>
                        <div className="flex items-center">
                          <StatusBadge
                            status={sessionStatus}
                            title={SESSION_STATUS_HINT[sessionStatus]}
                          />
                        </div>
                        <QuotaProgressBar
                          count={assignedCount}
                          min={cls.minAsisten}
                          max={cls.maxAsisten}
                        />
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={
                              rowLocked ||
                              loading ||
                              Boolean(togglingId) ||
                              (!cls.isCompleted && (underMin || sessionStatus !== 'Menunggu Konfirmasi'))
                            }
                            onClick={() => handleToggleCompleted(cls)}
                            className={`${
                              cls.isCompleted
                                ? 'btn-warn-sm'
                                : underMin || sessionStatus !== 'Menunggu Konfirmasi'
                                ? 'btn-action'
                                : 'btn-ghost-blue'
                            } w-9 px-0`}
                            title={
                              isLocked
                                ? 'Terkunci karena jadwal semester sudah disahkan'
                                : cls.isCompleted
                                ? 'Buka kembali status selesai'
                                : sessionStatus !== 'Menunggu Konfirmasi'
                                ? 'Pertemuan belum selesai dilaksanakan (WIB)'
                                : underMin
                                ? `Penuhi minimal ${cls.minAsisten} asisten terlebih dahulu`
                                : 'Konfirmasi pertemuan selesai'
                            }
                            aria-label={
                              cls.isCompleted
                                ? `Buka status selesai ${cls.mataKuliah}`
                                : `Tandai selesai ${cls.mataKuliah}`
                            }
                          >
                            {cls.isCompleted ? (
                              <RotateCcw
                                className={`h-3.5 w-3.5 ${rowBusy ? 'animate-spin' : ''}`}
                              />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => setManageClassId(cls.id)}
                            className="btn-action w-9 px-0"
                            title={
                              isLocked || cls.isCompleted
                                ? 'Lihat daftar asisten'
                                : 'Kelola asisten, backup & SKS'
                            }
                            aria-label={
                              isLocked || cls.isCompleted
                                ? `Lihat asisten ${cls.mataKuliah}`
                                : `Kelola asisten ${cls.mataKuliah}`
                            }
                          >
                            <Users className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={rowLocked || cls.isCompleted || loading}
                            onClick={() => openClassModal(cls)}
                            className="btn-ghost-blue w-9 px-0"
                            title={
                              cls.isCompleted
                                ? 'Buka kembali status selesai untuk mengedit'
                                : 'Edit jadwal'
                            }
                            aria-label={`Edit ${cls.mataKuliah}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={rowLocked || cls.isCompleted || loading}
                            onClick={() =>
                              setConfirmDelete({
                                type: 'class',
                                id: cls.id,
                                label: `${cls.mataKuliah} Kelas ${cls.kelas} (${dateLabel})`,
                              })
                            }
                            className="btn-danger-outline w-9 px-0"
                            title={
                              cls.isCompleted
                                ? 'Buka kembali status selesai untuk menghapus'
                                : 'Hapus jadwal'
                            }
                            aria-label={`Hapus ${cls.mataKuliah}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* Mobile & Tablet Cards */}
            <section className="space-y-3 lg:hidden">
              {filteredClasses.map((cls) => {
                const dateLabel = cls.tanggal ? formatIsoDateId(cls.tanggal) : cls.hari;
                const assignedCount = (cls.asisten || []).length;
                const underMin = assignedCount < (cls.minAsisten || 1);
                const sessionStatus = resolveSessionStatus(cls, nowTick);
                const rowBusy = togglingId === cls.id;
                return (
                  <div key={cls.id} className="card space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p
                          title={`${cls.kodeMk ? `${cls.kodeMk} · ` : ''}${cls.mataKuliah}`}
                          className="truncate text-sm font-bold text-[var(--ink-primary)]"
                        >
                          {cls.kodeMk ? `${cls.kodeMk} · ` : ''}
                          {cls.mataKuliah}
                        </p>
                        <p
                          title={[
                            `Kelas ${cls.kelas}`,
                            `${cls.sks || 2} SKS`,
                            cls.semesterMatkul ? `Smt ${cls.semesterMatkul}` : '',
                            cls.lokasi || '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                          className="tabular mt-0.5 truncate text-xs text-[var(--ink-secondary)]"
                        >
                          Kelas {cls.kelas} · {cls.sks || 2} SKS
                          {cls.semesterMatkul ? ` · Smt ${cls.semesterMatkul}` : ''}
                          {cls.lokasi ? ` · ${cls.lokasi}` : ''}
                        </p>
                        <p className="tabular mt-0.5 text-xs text-[var(--ink-muted)]">
                          {dateLabel} · {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={
                            isLocked ||
                            loading ||
                            Boolean(togglingId) ||
                            (!cls.isCompleted && (underMin || sessionStatus !== 'Menunggu Konfirmasi'))
                          }
                          onClick={() => handleToggleCompleted(cls)}
                          className={`${
                            cls.isCompleted
                              ? 'btn-warn-sm'
                              : underMin || sessionStatus !== 'Menunggu Konfirmasi'
                              ? 'btn-action'
                              : 'btn-ghost-blue'
                          } w-9 px-0`}
                          title={
                            isLocked
                              ? 'Terkunci'
                              : cls.isCompleted
                              ? 'Buka kembali status selesai'
                              : sessionStatus !== 'Menunggu Konfirmasi'
                              ? 'Pertemuan belum selesai dilaksanakan (WIB)'
                              : underMin
                              ? `Minimal ${cls.minAsisten} asisten terlebih dahulu`
                              : 'Konfirmasi pertemuan selesai'
                          }
                          aria-label={
                            cls.isCompleted
                              ? `Buka status selesai ${cls.mataKuliah}`
                              : `Tandai selesai ${cls.mataKuliah}`
                          }
                        >
                          {cls.isCompleted ? (
                            <RotateCcw
                              className={`h-3.5 w-3.5 ${rowBusy ? 'animate-spin' : ''}`}
                            />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => setManageClassId(cls.id)}
                          className="btn-action w-9 px-0"
                          title={
                            isLocked || cls.isCompleted
                              ? 'Lihat daftar asisten'
                              : 'Kelola asisten, backup & SKS'
                          }
                          aria-label={
                            isLocked || cls.isCompleted
                              ? `Lihat asisten ${cls.mataKuliah}`
                              : `Kelola asisten ${cls.mataKuliah}`
                          }
                        >
                          <Users className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isLocked || cls.isCompleted || loading}
                          onClick={() => openClassModal(cls)}
                          className="btn-ghost-blue w-9 px-0"
                          title={
                            cls.isCompleted
                              ? 'Buka status selesai untuk mengedit'
                              : 'Edit jadwal'
                          }
                          aria-label={`Edit ${cls.mataKuliah}`}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isLocked || cls.isCompleted || loading}
                          onClick={() =>
                            setConfirmDelete({
                              type: 'class',
                              id: cls.id,
                              label: `${cls.mataKuliah} Kelas ${cls.kelas} (${dateLabel})`,
                            })
                          }
                          className="btn-danger-outline w-9 px-0"
                          title={
                            cls.isCompleted
                              ? 'Buka status selesai untuk menghapus'
                              : 'Hapus jadwal'
                          }
                          aria-label={`Hapus ${cls.mataKuliah}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <QuotaProgressBar
                        count={assignedCount}
                        min={cls.minAsisten}
                        max={cls.maxAsisten}
                      />
                      <StatusBadge
                        status={sessionStatus}
                        title={SESSION_STATUS_HINT[sessionStatus]}
                      />
                    </div>
                  </div>
                );
              })}
            </section>
          </>
        )}
      </div>

      {/* Modal Tambah / Edit Pertemuan Praktikum */}
      <Modal
        open={classModal}
        onClose={saving ? () => {} : () => setClassModal(false)}
        title={classForm.id ? 'Edit Jadwal Praktikum' : 'Tambah Jadwal Praktikum'}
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
                disabled={saving}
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
                disabled={saving}
                value={classForm.mataKuliah}
                onChange={(e) => {
                  setClassForm({ ...classForm, mataKuliah: e.target.value });
                  if (classErr) setClassErr('');
                }}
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
                disabled={saving}
                value={classForm.kelas}
                onChange={(e) => {
                  setClassForm({ ...classForm, kelas: e.target.value });
                  if (classErr) setClassErr('');
                }}
                placeholder="A"
                className="input-field tabular uppercase"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="m-cls-tgl" className="mb-1.5 block text-xs font-semibold">
                Tanggal
              </label>
              <input
                id="m-cls-tgl"
                type="date"
                min={getTodayIsoWib()}
                disabled={saving}
                value={classForm.tanggal}
                onChange={(e) => {
                  setClassForm({ ...classForm, tanggal: e.target.value });
                  if (classErr) setClassErr('');
                }}
                className="input-field tabular"
                required={!classForm.id}
              />
              {derivedDayLabel ? (
                <p className="mt-1 text-[11px] text-[var(--ink-muted)]">Hari: {derivedDayLabel}</p>
              ) : classForm.id ? (
                <p className="mt-1 text-[11px] text-[var(--ink-muted)]">
                  Jadwal lama ({classForm.hari}) — pilih tanggal untuk memperbarui.
                </p>
              ) : null}
            </div>
            <div>
              <label htmlFor="m-cls-ruang" className="mb-1.5 block text-xs font-semibold">
                Ruangan
              </label>
              <input
                id="m-cls-ruang"
                type="text"
                maxLength={50}
                disabled={saving}
                value={classForm.lokasi}
                onChange={(e) => setClassForm({ ...classForm, lokasi: e.target.value })}
                className="input-field"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="m-cls-mulai" className="mb-1.5 block text-xs font-semibold">
                Mulai
              </label>
              <input
                id="m-cls-mulai"
                type="time"
                disabled={saving}
                value={classForm.jamMulai}
                onChange={(e) => {
                  setClassForm({ ...classForm, jamMulai: e.target.value });
                  if (classErr) setClassErr('');
                }}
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
                disabled={saving}
                value={classForm.jamSelesai}
                onChange={(e) => {
                  setClassForm({ ...classForm, jamSelesai: e.target.value });
                  if (classErr) setClassErr('');
                }}
                className="input-field tabular"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="m-cls-sks" className="mb-1.5 block text-xs font-semibold">
                  SKS
                </label>
                <select
                  id="m-cls-sks"
                  disabled={saving}
                  value={classForm.sks}
                  onChange={(e) => {
                    setClassForm({ ...classForm, sks: Number(e.target.value) });
                    if (classErr) setClassErr('');
                  }}
                  className="input-field tabular"
                >
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={n}>
                      {n} SKS
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="m-cls-smt" className="mb-1.5 block text-xs font-semibold">
                  Smt Matkul
                </label>
                <select
                  id="m-cls-smt"
                  disabled={saving}
                  value={classForm.semesterMatkul}
                  onChange={(e) => {
                    setClassForm({ ...classForm, semesterMatkul: e.target.value });
                    if (classErr) setClassErr('');
                  }}
                  className="input-field tabular"
                >
                  <option value="">Semua</option>
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                    <option key={n} value={String(n)}>
                      Smt {n}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p className="text-[11px] text-[var(--ink-muted)]">
              Jika Smt Matkul diisi, asisten wajib di atas semester tersebut (otomatis dari 2 digit awal NIM).
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="m-cls-min" className="mb-1.5 block text-xs font-semibold">
                Min. Asisten
              </label>
              <input
                id="m-cls-min"
                type="number"
                step={1}
                min={1}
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
            <div>
              <label htmlFor="m-cls-max" className="mb-1.5 block text-xs font-semibold">
                Max. Asisten{' '}
                <span className="font-normal text-[var(--ink-muted)]">(opsional)</span>
              </label>
              <input
                id="m-cls-max"
                type="number"
                step={1}
                min={Math.max(1, Number(classForm.minAsisten) || 1)}
                max={50}
                disabled={saving}
                value={classForm.maxAsisten}
                onChange={(e) => {
                  setClassForm({ ...classForm, maxAsisten: e.target.value });
                  if (classErr) setClassErr('');
                }}
                placeholder="Tanpa batas"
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

      {/* Modal Mulai / Edit Semester Praktikum */}
      <Modal
        open={semesterModal}
        onClose={saving ? () => {} : () => setSemesterModal(false)}
        title={semesterForm.id ? 'Edit Semester' : 'Mulai Semester Baru'}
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

          {semesterForm.useCustomName ? (
            <div>
              <label htmlFor="m-sem-nama" className="mb-1.5 block text-xs font-semibold">
                Nama Semester
              </label>
              <input
                id="m-sem-nama"
                type="text"
                maxLength={60}
                disabled={saving}
                value={semesterForm.customNama}
                onChange={(e) => {
                  setSemesterForm({ ...semesterForm, customNama: e.target.value });
                  if (semesterErr) setSemesterErr('');
                }}
                placeholder="Contoh: Ganjil 2027/2028"
                className="input-field"
                required
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[140px_1fr]">
              <div>
                <label htmlFor="m-sem-jenis" className="mb-1.5 block text-xs font-semibold">
                  Semester
                </label>
                <select
                  id="m-sem-jenis"
                  disabled={saving}
                  value={semesterForm.jenis}
                  onChange={(e) => {
                    setSemesterForm({ ...semesterForm, jenis: e.target.value });
                    if (semesterErr) setSemesterErr('');
                  }}
                  className="input-field"
                >
                  <option value="Ganjil">Ganjil</option>
                  <option value="Genap">Genap</option>
                </select>
              </div>
              <div>
                <label htmlFor="m-sem-tahun" className="mb-1.5 block text-xs font-semibold">
                  Tahun Ajaran
                </label>
                <input
                  id="m-sem-tahun"
                  type="text"
                  maxLength={32}
                  disabled={saving}
                  value={semesterForm.tahunAjaran}
                  onChange={(e) => {
                    setSemesterForm({ ...semesterForm, tahunAjaran: e.target.value });
                    if (semesterErr) setSemesterErr('');
                  }}
                  placeholder="2027/2028"
                  className="input-field tabular"
                  required
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="m-sem-mulai" className="mb-1.5 block text-xs font-semibold">
                Tanggal Mulai{' '}
                <span className="font-normal text-[var(--ink-muted)]">(opsional)</span>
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
              {saving ? 'Menyimpan…' : semesterForm.id ? 'Simpan' : 'Mulai Semester'}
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

      <CourseDocsModal
        open={docsModalOpen}
        onClose={() => setDocsModalOpen(false)}
      />

      <AlertPopupModal
        open={Boolean(classErr || semesterErr)}
        onClose={() => {
          setClassErr('');
          setSemesterErr('');
        }}
        title="Perhatian"
        message={classErr || semesterErr}
        tone="danger"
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
