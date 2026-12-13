import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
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
import CourseDocsModal, {
  COURSE_DOC_SLOTS,
  groupClassesByCourse,
  normalizeCourseKeyClient,
} from '../../components/CourseDocsModal';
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

const EMPTY_COURSE = {
  id: '',
  kodeMk: '',
  mataKuliah: '',
  sks: 2,
  semesterMatkul: '1',
};

const EMPTY_SESSION = {
  id: '',
  courseId: '',
  kodeMk: '',
  mataKuliah: '',
  kelas: 'A',
  pertemuanKe: '1',
  tanggal: '',
  hari: 'Senin',
  jamMulai: '08:00',
  jamSelesai: '10:00',
  lokasi: 'Lab System Development',
  minAsisten: 1,
  maxAsisten: '',
  sks: 2,
  semesterMatkul: '1',
};

function computeNextMeetingNumber(courseClasses = [], kelasInput = '') {
  const normKelas = String(kelasInput || '').trim().toLowerCase();
  if (!normKelas) return '1';
  let maxNum = 0;
  for (const c of courseClasses) {
    if (String(c.kelas || '').trim().toLowerCase() === normKelas) {
      const n = Number(c.pertemuanKe) || 1;
      if (n > maxNum) maxNum = n;
    }
  }
  return String(Math.min(32, maxNum + 1));
}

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
    courses: masterCourses,
    classes,
    courseDocuments,
    courseApprovals,
    pengesahan,
    saveSemester,
    deleteSemester,
    saveCourse,
    deleteCourse,
    saveClass,
    deleteClass,
    setClassCompleted,
  } = useApp();

  const [query, setQuery] = useState('');
  const [activeCourseKey, setActiveCourseKey] = useState('');
  const [semesterModal, setSemesterModal] = useState(false);
  const [semesterForm, setSemesterForm] = useState(EMPTY_SEMESTER);
  const [semesterErr, setSemesterErr] = useState('');

  const [courseModal, setCourseModal] = useState(false);
  const [courseForm, setCourseForm] = useState(EMPTY_COURSE);
  const [courseErr, setCourseErr] = useState('');

  const [classModal, setClassModal] = useState(false);
  const [classForm, setClassForm] = useState(EMPTY_SESSION);
  const [classErr, setClassErr] = useState('');

  const [confirmDelete, setConfirmDelete] = useState(null); // { type: 'course'|'class'|'semester', id, label }
  const [manageClassId, setManageClassId] = useState('');
  const [docsModalOpen, setDocsModalOpen] = useState(false);
  const [docsFilterKey, setDocsFilterKey] = useState('');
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
    setActiveCourseKey('');
    setCourseModal(false);
    setCourseErr('');
    setClassModal(false);
    setClassErr('');
    setConfirmDelete(null);
    setManageClassId('');
    setDocsModalOpen(false);
    setDocsFilterKey('');
  }, [selectedSemesterId]);

  const managedClass = manageClassId ? classes.find((c) => c.id === manageClassId) || null : null;

  const isLocked = pengesahan.status === 'Disahkan';
  const approvalByCourse = useMemo(() => {
    const map = new Map();
    for (const a of courseApprovals || []) map.set(a.courseKey, a);
    return map;
  }, [courseApprovals]);
  const docsCountByCourse = useMemo(() => {
    const map = new Map();
    for (const d of courseDocuments || []) {
      const set = map.get(d.courseKey) || new Set();
      set.add(d.docType);
      map.set(d.courseKey, set);
    }
    return map;
  }, [courseDocuments]);
  const approvedCourseKeys = new Set(
    (courseApprovals || [])
      .filter((a) => a.status === 'Disetujui')
      .map((a) => a.courseKey)
  );
  const revisionCourses = (courseApprovals || []).filter((a) => a.status === 'Perlu Revisi');
  const unfinishedSemester = semesters.find((s) => !s.isApproved) || null;
  const completedCount = classes.filter((c) => Boolean(c.isCompleted)).length;
  const pendingCompleteCount = classes.length - completedCount;

  const groupedCourses = useMemo(
    () => groupClassesByCourse(classes, masterCourses),
    [classes, masterCourses]
  );

  const activeCourse = useMemo(
    () => (activeCourseKey ? groupedCourses.find((c) => c.courseKey === activeCourseKey) || null : null),
    [groupedCourses, activeCourseKey]
  );

  const q = query.trim().toLowerCase();
  const filteredCourses = useMemo(() => {
    if (!q) return groupedCourses;
    return groupedCourses.filter(
      (c) =>
        c.mataKuliah.toLowerCase().includes(q) ||
        (c.kodeMk || '').toLowerCase().includes(q) ||
        c.classNames.some((k) => k.toLowerCase().includes(q))
    );
  }, [groupedCourses, q]);

  const activeCourseClasses = useMemo(() => {
    if (!activeCourse) return [];
    const list = [...activeCourse.classes].sort((a, b) => {
      const kc = String(a.kelas || '').localeCompare(String(b.kelas || ''));
      if (kc !== 0) return kc;
      const pc = (Number(a.pertemuanKe) || 1) - (Number(b.pertemuanKe) || 1);
      if (pc !== 0) return pc;
      return String(a.tanggal || '').localeCompare(String(b.tanggal || ''));
    });
    if (!q) return list;
    return list.filter((c) => {
      const dateText = c.tanggal ? formatIsoDateId(c.tanggal).toLowerCase() : '';
      return (
        c.kelas.toLowerCase().includes(q) ||
        `pertemuan ${c.pertemuanKe || 1}`.includes(q) ||
        c.hari.toLowerCase().includes(q) ||
        (c.tanggal || '').includes(q) ||
        dateText.includes(q) ||
        (c.lokasi || '').toLowerCase().includes(q)
      );
    });
  }, [activeCourse, q]);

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

  const openCourseModal = (course = null) => {
    if (isLocked || loading) return;
    if (course && approvedCourseKeys.has(course.courseKey)) return;
    setCourseErr('');
    setCourseForm(
      course
        ? {
            id: course.id || '',
            kodeMk: course.kodeMk || '',
            mataKuliah: course.mataKuliah || '',
            sks: course.sks ?? 2,
            semesterMatkul: String(course.semesterMatkul ?? 1),
          }
        : { ...EMPTY_COURSE }
    );
    setCourseModal(true);
  };

  const openClassModal = (cls = null, targetCourse = null) => {
    if (isLocked || loading || cls?.isCompleted) return;
    const parentCourse =
      targetCourse ||
      activeCourse ||
      (cls
        ? groupedCourses.find(
            (c) => c.courseKey === normalizeCourseKeyClient(cls.kodeMk, cls.mataKuliah)
          )
        : null);
    if (!cls && !parentCourse) return;
    if (parentCourse && approvedCourseKeys.has(parentCourse.courseKey)) return;

    setClassErr('');
    if (cls) {
      setClassForm({
        id: cls.id,
        courseId: cls.courseId || parentCourse?.id || '',
        kodeMk: cls.kodeMk || parentCourse?.kodeMk || '',
        mataKuliah: cls.mataKuliah || parentCourse?.mataKuliah || '',
        kelas: cls.kelas,
        pertemuanKe: String(cls.pertemuanKe ?? 1),
        tanggal: cls.tanggal || '',
        hari: cls.hari,
        jamMulai: cls.jamMulai,
        jamSelesai: cls.jamSelesai,
        lokasi: cls.lokasi || 'Lab System Development',
        minAsisten: cls.minAsisten ?? 1,
        maxAsisten: cls.maxAsisten != null ? String(cls.maxAsisten) : '',
        sks: cls.sks ?? parentCourse?.sks ?? 2,
        semesterMatkul: String(cls.semesterMatkul ?? parentCourse?.semesterMatkul ?? 1),
      });
    } else {
      const defaultKelas = parentCourse.classNames?.[0] || 'A';
      const nextNum = computeNextMeetingNumber(parentCourse.classes, defaultKelas);
      setClassForm({
        ...EMPTY_SESSION,
        courseId: parentCourse.id || '',
        kodeMk: parentCourse.kodeMk || '',
        mataKuliah: parentCourse.mataKuliah,
        sks: parentCourse.sks ?? 2,
        semesterMatkul: String(parentCourse.semesterMatkul ?? 1),
        kelas: defaultKelas,
        pertemuanKe: nextNum,
        tanggal: getTodayIsoWib(),
      });
    }
    setClassModal(true);
  };

  const handleSaveCourse = async (e) => {
    e.preventDefault();
    if (savingRef.current || saving) return;
    if (!courseForm.mataKuliah.trim()) {
      return setCourseErr('Nama mata kuliah wajib diisi.');
    }
    const sksNum = Number(courseForm.sks);
    if (!Number.isInteger(sksNum) || sksNum < 1 || sksNum > 6) {
      return setCourseErr('Bobot SKS harus bilangan bulat antara 1 hingga 6.');
    }
    const smtNum = Number(courseForm.semesterMatkul);
    if (!Number.isInteger(smtNum) || smtNum < 1 || smtNum > 8) {
      return setCourseErr('Semester mata kuliah wajib dipilih (Smt 1 hingga Smt 8).');
    }
    savingRef.current = true;
    setSaving(true);
    setCourseErr('');
    try {
      const res = await saveCourse({
        id: courseForm.id || undefined,
        kodeMk: courseForm.kodeMk,
        mataKuliah: courseForm.mataKuliah,
        sks: sksNum,
        semesterMatkul: smtNum,
      });
      if (!res.ok) return setCourseErr(res.error);
      if (activeCourseKey && courseForm.id) {
        setActiveCourseKey(normalizeCourseKeyClient(courseForm.kodeMk, courseForm.mataKuliah));
      }
      setCourseModal(false);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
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
    const rawPertemuanStr = String(classForm.pertemuanKe ?? '').trim();
    const pertemuanNum = Number(rawPertemuanStr);
    if (!/^\d+$/.test(rawPertemuanStr) || !Number.isInteger(pertemuanNum) || pertemuanNum < 1 || pertemuanNum > 32) {
      return setClassErr('Nomor pertemuan harus bilangan bulat antara 1 hingga 32.');
    }
    const sksNum = Number(classForm.sks) || 2;
    const smtNum = Number(classForm.semesterMatkul) || 1;
    const derivedHari = cleanTanggal ? getIndonesianDayFromIso(cleanTanggal) : classForm.hari;
    savingRef.current = true;
    setSaving(true);
    setClassErr('');
    try {
      const res = await saveClass({
        id: classForm.id || undefined,
        courseId: classForm.courseId || undefined,
        kodeMk: classForm.kodeMk,
        mataKuliah: classForm.mataKuliah,
        kelas: classForm.kelas,
        pertemuanKe: pertemuanNum,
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
    else if (confirmDelete.type === 'course') {
      const res = await deleteCourse(confirmDelete.id);
      if (res?.ok && activeCourseKey === confirmDelete.courseKey) {
        setActiveCourseKey('');
      }
    } else await deleteSemester(confirmDelete.id);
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

        {/* Drill-down Header when viewing meetings of a specific course */}
        {activeCourse && (
          <div className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <button
                type="button"
                onClick={() => {
                  setActiveCourseKey('');
                  setQuery('');
                }}
                className="btn-outline w-9 shrink-0 px-0"
                title="Kembali ke Daftar Mata Kuliah"
                aria-label="Kembali ke Daftar Mata Kuliah"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <div className="min-w-0 leading-tight">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate text-sm font-bold text-[var(--ink-primary)]">
                    {activeCourse.kodeMk ? `${activeCourse.kodeMk} · ` : ''}
                    {activeCourse.mataKuliah}
                  </p>
                  <StatusBadge
                    status={
                      approvedCourseKeys.has(activeCourse.courseKey)
                        ? 'Disetujui'
                        : approvalByCourse.get(activeCourse.courseKey)?.status === 'Perlu Revisi'
                        ? 'Perlu Revisi'
                        : 'Menunggu'
                    }
                    showDot
                  />
                </div>
                <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                  {activeCourse.sks} SKS · Smt {activeCourse.semesterMatkul} ·{' '}
                  {activeCourse.classes.length} pertemuan (
                  {activeCourse.classes.filter((c) => c.isCompleted).length} selesai)
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={loading || !selectedSemester}
                onClick={() => {
                  setDocsFilterKey(activeCourse.courseKey);
                  setDocsModalOpen(true);
                }}
                className="btn-outline"
              >
                <FileText className="h-4 w-4" />
                <span className="tabular">
                  {docsCountByCourse.get(activeCourse.courseKey)?.size || 0}/{COURSE_DOC_SLOTS.length} Dokumen
                </span>
              </button>
              <button
                type="button"
                disabled={isLocked || approvedCourseKeys.has(activeCourse.courseKey) || loading}
                onClick={() => openClassModal(null, activeCourse)}
                className="btn-primary"
              >
                <Plus className="h-4 w-4" />
                Pertemuan Baru
              </button>
            </div>
          </div>
        )}

        {/* Search & Primary Action Toolbar */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]" />
            <input
              type="search"
              aria-label={activeCourse ? 'Cari pertemuan praktikum' : 'Cari mata kuliah'}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                activeCourse
                  ? 'Cari kelas, pertemuan, atau tanggal...'
                  : 'Cari mata kuliah, kode MK, atau kelas...'
              }
              className="input-field pl-10"
            />
          </div>
          {!activeCourse && (
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
              <button
                type="button"
                disabled={isLocked || !selectedSemester || loading}
                onClick={() => openCourseModal(null)}
                className="btn-primary w-full sm:w-auto"
                title={
                  !selectedSemester
                    ? 'Mulai semester praktikum terlebih dahulu'
                    : isLocked
                    ? 'Terkunci karena jadwal semester sudah disahkan'
                    : 'Tambah mata kuliah praktikum'
                }
              >
                <Plus className="h-4 w-4" />
                Mata Kuliah Baru
              </button>
            </div>
          )}
        </div>

        {/* LEVEL 1: Daftar Mata Kuliah */}
        {!activeCourse ? (
          filteredCourses.length === 0 ? (
            <EmptyState
              title={
                groupedCourses.length === 0
                  ? 'Belum ada mata kuliah praktikum'
                  : 'Mata kuliah tidak ditemukan'
              }
              description={
                groupedCourses.length === 0
                  ? selectedSemester
                    ? 'Buat mata kuliah sekali saja, lalu tambahkan jadwal pertemuan per kelas di dalamnya.'
                    : 'Mulai semester Ganjil/Genap terlebih dahulu.'
                  : 'Coba ubah kata kunci pencarian.'
              }
              action={
                groupedCourses.length === 0 && !isLocked && selectedSemester ? (
                  <button
                    type="button"
                    onClick={() => openCourseModal(null)}
                    className="btn-primary"
                  >
                    <Plus className="h-4 w-4" />
                    Tambah Mata Kuliah
                  </button>
                ) : groupedCourses.length === 0 && !selectedSemester && !unfinishedSemester ? (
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
              {/* Desktop Courses Table */}
              <section className="card hidden overflow-x-auto lg:block">
                <div className="min-w-[860px]">
                  <div className="table-head grid grid-cols-[minmax(220px,1.8fr)_136px_136px_124px_176px] items-center gap-3 px-6 py-3">
                    <span>Mata Kuliah</span>
                    <span>Pertemuan</span>
                    <span>Dokumen</span>
                    <span>Status</span>
                    <span className="text-right">Aksi</span>
                  </div>
                  <div className="divide-y divide-[var(--border-default)]">
                    {filteredCourses.map((course) => {
                      const courseApproved = approvedCourseKeys.has(course.courseKey);
                      const appr = approvalByCourse.get(course.courseKey);
                      const docCount = docsCountByCourse.get(course.courseKey)?.size || 0;
                      const doneCnt = course.classes.filter((c) => c.isCompleted).length;
                      const cTitle = `${course.kodeMk ? `${course.kodeMk} · ` : ''}${course.mataKuliah}`;
                      const cMeta = [
                        `${course.sks} SKS`,
                        `Smt ${course.semesterMatkul}`,
                        course.classNames.length > 0 ? `Kelas ${course.classNames.join(', ')}` : 'Belum ada kelas',
                      ].join(' · ');
                      const canDeleteCourse =
                        !isLocked && !courseApproved && course.classes.length === 0 && Boolean(course.id);

                      return (
                        <div
                          key={course.courseKey}
                          className="grid grid-cols-[minmax(220px,1.8fr)_136px_136px_124px_176px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
                        >
                          <div className="min-w-0 leading-tight">
                            <button
                              type="button"
                              onClick={() => {
                                setActiveCourseKey(course.courseKey);
                                setQuery('');
                              }}
                              title={cTitle}
                              className="block max-w-full truncate text-left text-[13px] font-semibold text-[var(--ink-primary)] hover:text-[var(--accent-primary)]"
                            >
                              {cTitle}
                            </button>
                            <p
                              title={cMeta}
                              className="tabular mt-0.5 truncate text-xs text-[var(--ink-secondary)]"
                            >
                              {cMeta}
                            </p>
                          </div>

                          <div>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveCourseKey(course.courseKey);
                                setQuery('');
                              }}
                              className="btn-action px-2.5"
                              title={`Kelola pertemuan (${doneCnt}/${course.classes.length} selesai)`}
                            >
                              <Calendar className="h-3.5 w-3.5" />
                              <span className="tabular">{course.classes.length} Pertemuan</span>
                            </button>
                          </div>

                          <div>
                            <button
                              type="button"
                              onClick={() => {
                                setDocsFilterKey(course.courseKey);
                                setDocsModalOpen(true);
                              }}
                              className="btn-ghost-blue px-2.5"
                              title="Kelola 3 dokumen praktikum mata kuliah ini"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              <span className="tabular">{docCount}/3 Dokumen</span>
                            </button>
                          </div>

                          <div>
                            <StatusBadge
                              status={
                                courseApproved
                                  ? 'Disetujui'
                                  : appr?.status === 'Perlu Revisi'
                                  ? 'Perlu Revisi'
                                  : 'Menunggu'
                              }
                              showDot
                            />
                          </div>

                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={isLocked || courseApproved || loading}
                              onClick={() => openClassModal(null, course)}
                              className="btn-ghost-blue px-2.5"
                              title="Tambah pertemuan baru di mata kuliah ini"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              Pertemuan
                            </button>
                            <button
                              type="button"
                              disabled={isLocked || courseApproved || loading || !course.id}
                              onClick={() => openCourseModal(course)}
                              className="btn-outline w-9 px-0"
                              title="Edit mata kuliah"
                              aria-label={`Edit ${course.mataKuliah}`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={!canDeleteCourse || loading}
                              onClick={() =>
                                setConfirmDelete({
                                  type: 'course',
                                  id: course.id,
                                  courseKey: course.courseKey,
                                  label: cTitle,
                                })
                              }
                              className="btn-danger-outline w-9 px-0"
                              title={
                                course.classes.length > 0
                                  ? 'Hapus semua pertemuan terlebih dahulu'
                                  : 'Hapus mata kuliah'
                              }
                              aria-label={`Hapus ${course.mataKuliah}`}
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

              {/* Mobile & Tablet Course Cards */}
              <section className="space-y-3 lg:hidden">
                {filteredCourses.map((course) => {
                  const courseApproved = approvedCourseKeys.has(course.courseKey);
                  const appr = approvalByCourse.get(course.courseKey);
                  const docCount = docsCountByCourse.get(course.courseKey)?.size || 0;
                  const cTitle = `${course.kodeMk ? `${course.kodeMk} · ` : ''}${course.mataKuliah}`;
                  const canDeleteCourse =
                    !isLocked && !courseApproved && course.classes.length === 0 && Boolean(course.id);

                  return (
                    <div key={course.courseKey} className="card space-y-3 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-[var(--ink-primary)]">
                            {cTitle}
                          </p>
                          <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                            {course.sks} SKS · Smt {course.semesterMatkul}
                            {course.classNames.length > 0
                              ? ` · Kelas ${course.classNames.join(', ')}`
                              : ''}
                          </p>
                        </div>
                        <StatusBadge
                          status={
                            courseApproved
                              ? 'Disetujui'
                              : appr?.status === 'Perlu Revisi'
                              ? 'Perlu Revisi'
                              : 'Menunggu'
                          }
                          showDot
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveCourseKey(course.courseKey);
                            setQuery('');
                          }}
                          className="btn-action"
                        >
                          <Calendar className="h-3.5 w-3.5" />
                          {course.classes.length} Pertemuan
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDocsFilterKey(course.courseKey);
                            setDocsModalOpen(true);
                          }}
                          className="btn-ghost-blue"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          {docCount}/3 Dokumen
                        </button>
                      </div>

                      {!isLocked && !courseApproved && (
                        <div className="flex items-center gap-2 border-t border-[var(--border-default)] pt-2.5">
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => openClassModal(null, course)}
                            className="btn-primary flex-1"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Pertemuan
                          </button>
                          <button
                            type="button"
                            disabled={loading || !course.id}
                            onClick={() => openCourseModal(course)}
                            className="btn-outline w-9 px-0"
                            aria-label={`Edit ${course.mataKuliah}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={!canDeleteCourse || loading}
                            onClick={() =>
                              setConfirmDelete({
                                type: 'course',
                                id: course.id,
                                courseKey: course.courseKey,
                                label: cTitle,
                              })
                            }
                            className="btn-danger-outline w-9 px-0"
                            aria-label={`Hapus ${course.mataKuliah}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            </>
          )
        ) : activeCourseClasses.length === 0 ? (
          <EmptyState
            title={
              activeCourse.classes.length === 0
                ? `Belum ada pertemuan untuk ${activeCourse.mataKuliah}`
                : 'Pertemuan tidak ditemukan'
            }
            description={
              activeCourse.classes.length === 0
                ? 'Tambahkan pertemuan praktikum untuk kelas A, B, atau C.'
                : 'Coba ubah kata kunci pencarian.'
            }
            action={
              activeCourse.classes.length === 0 &&
              !isLocked &&
              !approvedCourseKeys.has(activeCourse.courseKey) ? (
                <button
                  type="button"
                  onClick={() => openClassModal(null, activeCourse)}
                  className="btn-primary"
                >
                  <Plus className="h-4 w-4" />
                  Tambah Pertemuan
                </button>
              ) : null
            }
          />
        ) : (
          <>
            {/* LEVEL 2: Desktop Meetings Table for Active Course */}
            <section className="card hidden overflow-x-auto lg:block">
              <div className="min-w-[900px]">
                <div className="table-head grid grid-cols-[minmax(190px,1.5fr)_minmax(52px,0.4fr)_minmax(144px,0.95fr)_minmax(148px,0.95fr)_minmax(128px,0.85fr)_164px] items-center gap-3 px-6 py-3">
                  <span>Pertemuan</span>
                  <span className="text-center">Kelas</span>
                  <span>Waktu</span>
                  <span>Status</span>
                  <span>Asisten</span>
                  <span className="text-right">Aksi</span>
                </div>
                <div className="divide-y divide-[var(--border-default)]">
                  {activeCourseClasses.map((cls) => {
                    const courseApproved = approvedCourseKeys.has(
                      normalizeCourseKeyClient(cls.kodeMk, cls.mataKuliah)
                    );
                    const rowLocked = isLocked || courseApproved;
                    const dateLabel = cls.tanggal ? formatIsoDateId(cls.tanggal) : cls.hari;
                    const assignedCount = (cls.asisten || []).length;
                    const underMin = assignedCount < (cls.minAsisten || 1);
                    const sessionStatus = resolveSessionStatus(cls, nowTick);
                    const rowBusy = togglingId === cls.id;
                    return (
                      <div
                        key={cls.id}
                        className="grid grid-cols-[minmax(190px,1.5fr)_minmax(52px,0.4fr)_minmax(144px,0.95fr)_minmax(148px,0.95fr)_minmax(128px,0.85fr)_164px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
                      >
                        <div className="min-w-0 leading-tight">
                          <p className="tabular truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                            Pertemuan {cls.pertemuanKe || 1}
                          </p>
                          <p
                            title={cls.lokasi || 'Lab System Development'}
                            className="mt-0.5 truncate text-xs text-[var(--ink-secondary)]"
                          >
                            {cls.lokasi || 'Lab System Development'}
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
              {activeCourseClasses.map((cls) => {
                const dateLabel = cls.tanggal ? formatIsoDateId(cls.tanggal) : cls.hari;
                const assignedCount = (cls.asisten || []).length;
                const underMin = assignedCount < (cls.minAsisten || 1);
                const sessionStatus = resolveSessionStatus(cls, nowTick);
                const rowBusy = togglingId === cls.id;
                return (
                  <div key={cls.id} className="card space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="tabular truncate text-sm font-bold text-[var(--ink-primary)]">
                          Pertemuan {cls.pertemuanKe || 1} · Kelas {cls.kelas}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                          {cls.lokasi || 'Lab System Development'}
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

      {/* Modal Tambah / Edit Mata Kuliah */}
      <Modal
        open={courseModal}
        onClose={saving ? () => {} : () => setCourseModal(false)}
        title={courseForm.id ? 'Edit Mata Kuliah' : 'Tambah Mata Kuliah'}
      >
        <form onSubmit={handleSaveCourse} className="space-y-4" noValidate>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[120px_1fr]">
            <div>
              <label htmlFor="m-crs-kode" className="mb-1.5 block text-xs font-semibold">
                Kode MK
              </label>
              <input
                id="m-crs-kode"
                type="text"
                maxLength={16}
                disabled={saving}
                value={courseForm.kodeMk}
                onChange={(e) => {
                  setCourseForm({ ...courseForm, kodeMk: e.target.value });
                  if (courseErr) setCourseErr('');
                }}
                placeholder="SI0006"
                className="input-field tabular uppercase"
              />
            </div>
            <div>
              <label htmlFor="m-crs-nama" className="mb-1.5 block text-xs font-semibold">
                Nama Mata Kuliah
              </label>
              <input
                id="m-crs-nama"
                type="text"
                maxLength={80}
                disabled={saving}
                value={courseForm.mataKuliah}
                onChange={(e) => {
                  setCourseForm({ ...courseForm, mataKuliah: e.target.value });
                  if (courseErr) setCourseErr('');
                }}
                placeholder="Pemrograman Web"
                className="input-field"
                required
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="m-crs-sks" className="mb-1.5 block text-xs font-semibold">
                  SKS
                </label>
                <select
                  id="m-crs-sks"
                  disabled={saving}
                  value={courseForm.sks}
                  onChange={(e) => {
                    setCourseForm({ ...courseForm, sks: Number(e.target.value) });
                    if (courseErr) setCourseErr('');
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
                <label htmlFor="m-crs-smt" className="mb-1.5 block text-xs font-semibold">
                  Smt Matkul
                </label>
                <select
                  id="m-crs-smt"
                  disabled={saving}
                  value={courseForm.semesterMatkul}
                  onChange={(e) => {
                    setCourseForm({ ...courseForm, semesterMatkul: e.target.value });
                    if (courseErr) setCourseErr('');
                  }}
                  className="input-field tabular"
                >
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                    <option key={n} value={String(n)}>
                      Smt {n}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p className="text-[11px] text-[var(--ink-muted)]">
              Asisten wajib berada di atas semester mata kuliah (otomatis dari 2 digit awal NIM).
            </p>
          </div>

          <div className="modal-footer">
            <button
              type="button"
              disabled={saving}
              onClick={() => setCourseModal(false)}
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

      {/* Modal Tambah / Edit Pertemuan Praktikum */}
      <Modal
        open={classModal}
        onClose={saving ? () => {} : () => setClassModal(false)}
        title={classForm.id ? 'Edit Pertemuan Praktikum' : 'Tambah Pertemuan Praktikum'}
      >
        <form onSubmit={handleSaveClass} className="space-y-4" noValidate>
          <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] px-3.5 py-2.5">
            <p className="truncate text-xs font-bold text-[var(--ink-primary)]">
              {classForm.kodeMk ? `${classForm.kodeMk} · ` : ''}
              {classForm.mataKuliah}
            </p>
            <p className="tabular mt-0.5 text-[11px] text-[var(--ink-secondary)]">
              {classForm.sks} SKS · Smt {classForm.semesterMatkul}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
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
                  const nextKelas = e.target.value;
                  const parent = groupedCourses.find(
                    (c) => c.courseKey === normalizeCourseKeyClient(classForm.kodeMk, classForm.mataKuliah)
                  );
                  setClassForm((prev) => ({
                    ...prev,
                    kelas: nextKelas,
                    pertemuanKe:
                      !prev.id && parent
                        ? computeNextMeetingNumber(parent.classes, nextKelas)
                        : prev.pertemuanKe,
                  }));
                  if (classErr) setClassErr('');
                }}
                placeholder="A"
                className="input-field tabular uppercase"
                required
              />
            </div>
            <div>
              <label htmlFor="m-cls-pertemuan" className="mb-1.5 block text-xs font-semibold">
                Pertemuan Ke-
              </label>
              <input
                id="m-cls-pertemuan"
                type="number"
                step={1}
                min={1}
                max={32}
                disabled={saving}
                value={classForm.pertemuanKe}
                onChange={(e) => {
                  setClassForm({ ...classForm, pertemuanKe: e.target.value });
                  if (classErr) setClassErr('');
                }}
                className="input-field tabular"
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
          {semesterErr ? null : null}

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
        onClose={() => {
          setDocsModalOpen(false);
          setDocsFilterKey('');
        }}
        filterCourseKey={docsFilterKey}
      />

      <AlertPopupModal
        open={Boolean(courseErr || classErr || semesterErr)}
        onClose={() => {
          setCourseErr('');
          setClassErr('');
          setSemesterErr('');
        }}
        title="Perhatian"
        message={courseErr || classErr || semesterErr}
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
