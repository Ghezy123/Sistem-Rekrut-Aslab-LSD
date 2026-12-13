import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  RotateCcw,
  Calendar,
  ChevronDown,
  Users,
  FileText,
  Download,
  Eye,
  AlertTriangle,
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import {
  StatusBadge,
  Modal,
  ConfirmModal,
  AlertPopupModal,
  EmptyState,
  StatTile,
  Avatar,
} from '../../components/UI';
import PdfViewerModal from '../../components/PdfViewerModal';
import {
  COURSE_DOC_SLOTS,
  groupClassesByCourse,
} from '../../components/CourseDocsModal';
import { useApp, formatTimeDisplay } from '../../context/AppContext';
import { formatIsoDateId } from '../../utils/security';

export default function PengesahanJadwalPage() {
  const {
    classes,
    semesters,
    selectedSemester,
    selectedSemesterId,
    selectSemester,
    loading,
    courseDocuments,
    courseApprovals,
    loadCourseDocumentBlob,
    approveCourse,
    reviseCourse,
    clearCourseRevision,
  } = useApp();

  const [detailCourse, setDetailCourse] = useState(null);
  const [docsCourse, setDocsCourse] = useState(null);
  const [previewDoc, setPreviewDoc] = useState(null);
  const [assistantModalCls, setAssistantModalCls] = useState(null);
  const [confirmApproveCourse, setConfirmApproveCourse] = useState(null);
  const [reviseModalCourse, setReviseModalCourse] = useState(null);
  const [reviseNote, setReviseNote] = useState('');
  const [errPopup, setErrPopup] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const busyRef = useRef(false);

  useEffect(() => {
    setDetailCourse(null);
    setDocsCourse(null);
    setPreviewDoc(null);
    setAssistantModalCls(null);
    setConfirmApproveCourse(null);
    setReviseModalCourse(null);
    setReviseNote('');
    setErrPopup('');
  }, [selectedSemesterId]);

  const courses = useMemo(() => groupClassesByCourse(classes), [classes]);

  const docsByCourseSlot = useMemo(() => {
    const map = new Map();
    for (const d of courseDocuments || []) {
      map.set(`${d.courseKey}::${d.docType}`, d);
    }
    return map;
  }, [courseDocuments]);

  const approvalByCourse = useMemo(() => {
    const map = new Map();
    for (const a of courseApprovals || []) {
      map.set(a.courseKey, a);
    }
    return map;
  }, [courseApprovals]);

  const approvedCourseCount = courses.filter(
    (c) => approvalByCourse.get(c.courseKey)?.status === 'Disetujui'
  ).length;
  const revisionCourseCount = courses.filter(
    (c) => approvalByCourse.get(c.courseKey)?.status === 'Perlu Revisi'
  ).length;
  const pendingCourseCount = courses.length - approvedCourseCount;

  const handleDownloadDoc = async (doc) => {
    if (!doc || busyRef.current) return;
    busyRef.current = true;
    setBusyKey(`doc:${doc.id}`);
    try {
      const blob = await loadCourseDocumentBlob(doc.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = doc.fileName || 'dokumen';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setErrPopup(err?.message || 'Gagal mengunduh dokumen.');
    } finally {
      busyRef.current = false;
      setBusyKey('');
    }
  };

  const handleConfirmApprove = async () => {
    if (!confirmApproveCourse || !selectedSemester || busyRef.current) return;
    busyRef.current = true;
    setBusyKey(`app:${confirmApproveCourse.courseKey}`);
    try {
      const res = await approveCourse({
        semesterId: selectedSemester.id,
        kodeMk: confirmApproveCourse.kodeMk,
        mataKuliah: confirmApproveCourse.mataKuliah,
      });
      setConfirmApproveCourse(null);
      if (!res?.ok) {
        setErrPopup(res?.error || 'Gagal menyetujui mata kuliah.');
      }
    } finally {
      busyRef.current = false;
      setBusyKey('');
    }
  };

  const handleSubmitRevise = async (e) => {
    e.preventDefault();
    if (!reviseModalCourse || !selectedSemester || busyRef.current) return;
    if (!reviseNote.trim()) {
      setErrPopup('Masukkan catatan revisi terlebih dahulu.');
      return;
    }
    busyRef.current = true;
    setBusyKey(`rev:${reviseModalCourse.courseKey}`);
    try {
      const res = await reviseCourse({
        semesterId: selectedSemester.id,
        kodeMk: reviseModalCourse.kodeMk,
        mataKuliah: reviseModalCourse.mataKuliah,
        catatanRevisi: reviseNote.trim(),
      });
      if (!res?.ok) {
        setErrPopup(res?.error || 'Gagal mengirim revisi.');
        return;
      }
      setReviseModalCourse(null);
      setReviseNote('');
    } finally {
      busyRef.current = false;
      setBusyKey('');
    }
  };

  const handleClearRevision = async (course) => {
    if (!selectedSemester || busyRef.current) return;
    busyRef.current = true;
    setBusyKey(`clr:${course.courseKey}`);
    try {
      const res = await clearCourseRevision({
        semesterId: selectedSemester.id,
        kodeMk: course.kodeMk,
        mataKuliah: course.mataKuliah,
      });
      if (!res?.ok) setErrPopup(res?.error || 'Gagal membatalkan revisi.');
    } finally {
      busyRef.current = false;
      setBusyKey('');
    }
  };

  const getCourseMeta = (course) => {
    const approval = approvalByCourse.get(course.courseKey);
    const isApproved = approval?.status === 'Disetujui';
    const isRevision = approval?.status === 'Perlu Revisi';
    const completedCnt = course.classes.filter((c) => c.isCompleted).length;
    const allCompleted = completedCnt === course.classes.length;
    const underMinCnt = course.classes.filter(
      (c) => (c.asisten || []).length < (c.minAsisten || 1)
    ).length;
    const docs = COURSE_DOC_SLOTS.map((slot) => ({
      ...slot,
      doc: docsByCourseSlot.get(`${course.courseKey}::${slot.key}`) || null,
    }));
    const uploadedCount = docs.filter((d) => Boolean(d.doc)).length;
    const canApprove = !isApproved && uploadedCount === 3 && allCompleted && underMinCnt === 0;
    return {
      approval,
      isApproved,
      isRevision,
      completedCnt,
      allCompleted,
      underMinCnt,
      docs,
      uploadedCount,
      canApprove,
    };
  };

  const activeDocsList = docsCourse
    ? COURSE_DOC_SLOTS.map((slot) => ({
        ...slot,
        doc: docsByCourseSlot.get(`${docsCourse.courseKey}::${slot.key}`) || null,
      }))
    : [];

  return (
    <DashboardLayout
      role="kepala"
      title="Verifikasi Data Praktikum"
      subtitle={selectedSemester?.nama ? `Semester ${selectedSemester.nama}` : undefined}
      switcherMode="semester"
    >
      <div className="space-y-5">
        {semesters.length > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full sm:w-auto sm:min-w-[240px]">
              <Calendar
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <select
                aria-label="Pilih semester praktikum"
                value={selectedSemester?.id || ''}
                onChange={(e) => selectSemester(e.target.value)}
                disabled={loading}
                className="input-field w-full cursor-pointer appearance-none pl-9 pr-9 font-medium"
              >
                {semesters.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nama}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                aria-hidden="true"
              />
            </div>
          </div>
        )}

        {/* KPI Row */}
        <section className="grid gap-3.5 sm:grid-cols-3">
          <StatTile label={'Total\nMata Kuliah'} value={courses.length} icon="layers" tone="blue" />
          <StatTile label={'Sudah\nDisetujui'} value={approvedCourseCount} icon="check" tone="green" />
          <StatTile
            label={revisionCourseCount > 0 ? 'Perlu\nRevisi' : 'Menunggu\nVerifikasi'}
            value={revisionCourseCount > 0 ? revisionCourseCount : pendingCourseCount}
            icon="alert"
            tone="amber"
          />
        </section>

        {courses.length === 0 ? (
          <EmptyState
            title="Belum ada data praktikum"
            description="Menunggu Koordinator Lab menambahkan jadwal pertemuan & dokumen praktikum."
          />
        ) : (
          <>
            {/* Desktop Table — matches existing RekrutAslab table styling */}
            <section className="card hidden overflow-x-auto lg:block">
              <div className="min-w-[880px]">
                <div className="table-head grid grid-cols-[minmax(190px,1.5fr)_minmax(180px,1.15fr)_minmax(156px,1fr)_minmax(130px,0.85fr)_196px] items-center gap-3 px-6 py-3">
                  <span>Mata Kuliah</span>
                  <span>Kelas &amp; Pertemuan</span>
                  <span>Dokumen</span>
                  <span>Status</span>
                  <span className="text-right">Aksi</span>
                </div>

                <div className="divide-y divide-[var(--border-default)]">
                  {courses.map((course) => {
                    const m = getCourseMeta(course);
                    return (
                      <div
                        key={course.courseKey}
                        className="grid grid-cols-[minmax(190px,1.5fr)_minmax(180px,1.15fr)_minmax(156px,1fr)_minmax(130px,0.85fr)_196px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
                      >
                        <div className="min-w-0 leading-tight">
                          <p
                            title={`${course.kodeMk ? `${course.kodeMk} · ` : ''}${course.mataKuliah}`}
                            className="truncate text-[13px] font-semibold text-[var(--ink-primary)]"
                          >
                            {course.kodeMk ? `${course.kodeMk} · ` : ''}
                            {course.mataKuliah}
                          </p>
                          {m.isRevision && m.approval?.catatanRevisi ? (
                            <p
                              title={m.approval.catatanRevisi}
                              className="mt-0.5 truncate text-[11px] font-medium text-[var(--status-warn-fg)]"
                            >
                              Revisi: {m.approval.catatanRevisi}
                            </p>
                          ) : (
                            <p className="tabular mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                              {m.completedCnt}/{course.classes.length} pertemuan selesai
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setDetailCourse(course)}
                            className="btn-action px-2.5"
                            title="Lihat rincian pertemuan kelas"
                          >
                            <Calendar className="h-3.5 w-3.5" />
                            <span className="tabular">
                              Kelas {course.classNames.join(', ') || '—'} ({course.classes.length})
                            </span>
                          </button>
                        </div>

                        <div className="flex items-center">
                          <button
                            type="button"
                            onClick={() => setDocsCourse(course)}
                            className="btn-ghost-blue px-2.5"
                            title="Lihat & unduh 3 dokumen praktikum"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span className="tabular">{m.uploadedCount}/3 Dokumen</span>
                          </button>
                        </div>

                        <div className="flex items-center">
                          <StatusBadge
                            status={
                              m.isApproved
                                ? 'Disetujui'
                                : m.isRevision
                                ? 'Perlu Revisi'
                                : 'Menunggu'
                            }
                            showDot
                          />
                        </div>

                        <div className="flex items-center justify-end gap-1.5">
                          {!m.isApproved && (
                            <>
                              {m.isRevision ? (
                                <button
                                  type="button"
                                  disabled={Boolean(busyKey) || loading}
                                  onClick={() => handleClearRevision(course)}
                                  className="btn-outline px-2.5"
                                  title="Batalkan status revisi"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  Batal
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={Boolean(busyKey) || loading}
                                  onClick={() => {
                                    setReviseNote('');
                                    setReviseModalCourse(course);
                                  }}
                                  className="btn-danger-outline px-2.5"
                                  title="Kirim catatan revisi ke Koordinator Lab"
                                >
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  Revisi
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={Boolean(busyKey) || loading || !m.canApprove}
                                onClick={() => setConfirmApproveCourse(course)}
                                title={
                                  m.uploadedCount < 3
                                    ? 'Lengkapi 3 dokumen praktikum terlebih dahulu'
                                    : !m.allCompleted
                                    ? 'Semua pertemuan harus ditandai Selesai oleh Koordinator'
                                    : m.underMinCnt > 0
                                    ? 'Masih ada pertemuan di bawah kuota minimal asisten'
                                    : 'Setujui data mata kuliah ini'
                                }
                                className="btn-primary-sm"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Setujui
                              </button>
                            </>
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
              {courses.map((course) => {
                const m = getCourseMeta(course);
                return (
                  <div key={course.courseKey} className="card space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 leading-tight">
                        <p className="truncate text-sm font-bold text-[var(--ink-primary)]">
                          {course.kodeMk ? `${course.kodeMk} · ` : ''}
                          {course.mataKuliah}
                        </p>
                        <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                          Kelas {course.classNames.join(', ') || '—'} · {m.completedCnt}/{course.classes.length} selesai
                        </p>
                      </div>
                      <StatusBadge
                        status={
                          m.isApproved
                            ? 'Disetujui'
                            : m.isRevision
                            ? 'Perlu Revisi'
                            : 'Menunggu'
                        }
                        showDot
                      />
                    </div>

                    {m.isRevision && m.approval?.catatanRevisi && (
                      <div className="flex items-start gap-2 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3 py-2 text-[11px] text-[var(--status-warn-fg)]">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{m.approval.catatanRevisi}</span>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setDetailCourse(course)}
                        className="btn-action"
                      >
                        <Calendar className="h-3.5 w-3.5" />
                        {course.classes.length} Pertemuan
                      </button>
                      <button
                        type="button"
                        onClick={() => setDocsCourse(course)}
                        className="btn-ghost-blue"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        {m.uploadedCount}/3 Dokumen
                      </button>
                    </div>

                    {!m.isApproved && (
                      <div className="grid grid-cols-2 gap-2 border-t border-[var(--border-default)] pt-2.5">
                        {m.isRevision ? (
                          <button
                            type="button"
                            disabled={Boolean(busyKey) || loading}
                            onClick={() => handleClearRevision(course)}
                            className="btn-outline"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Batalkan Revisi
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={Boolean(busyKey) || loading}
                            onClick={() => {
                              setReviseNote('');
                              setReviseModalCourse(course);
                            }}
                            className="btn-danger-outline"
                          >
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Revisi
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={Boolean(busyKey) || loading || !m.canApprove}
                          onClick={() => setConfirmApproveCourse(course)}
                          className="btn-primary-sm"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Setujui
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          </>
        )}
      </div>

      {/* Modal 3 Dokumen Praktikum — gaya identik dengan card Berkas di StatusSeleksiPage */}
      <Modal
        open={Boolean(docsCourse)}
        onClose={() => setDocsCourse(null)}
        size="lg"
        title={docsCourse ? `Dokumen · ${docsCourse.mataKuliah}` : ''}
      >
        {docsCourse && (
          <div className="space-y-3 text-xs">
            <div className="space-y-2">
              {activeDocsList.map(({ key, label, doc }) => {
                return (
                  <div
                    key={key}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--bg-canvas)] px-3.5 py-3"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-2.5">
                      <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-1.5 text-[var(--ink-primary)]">
                          <span className="font-semibold">{label}</span>
                          {doc?.sizeLabel && (
                            <span className="tabular text-[11px] text-[var(--ink-muted)]">
                              · {doc.sizeLabel}
                            </span>
                          )}
                        </p>
                        <p
                          title={doc?.fileName || undefined}
                          className="mt-0.5 truncate text-[11px] text-[var(--ink-secondary)]"
                        >
                          {doc?.fileName || 'Belum diunggah oleh Koordinator Lab'}
                        </p>
                      </div>
                    </div>

                    {doc && (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          onClick={() =>
                            setPreviewDoc({
                              label,
                              owner: docsCourse.mataKuliah,
                              mimeType: doc.mimeType,
                              fileMeta: { name: doc.fileName, size: doc.sizeLabel },
                              loadBlob: () => loadCourseDocumentBlob(doc.id),
                            })
                          }
                          className="btn-ghost-blue w-8 px-0"
                          title="Lihat pratinjau dokumen"
                          aria-label={`Lihat ${label}`}
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          onClick={() => handleDownloadDoc(doc)}
                          className="btn-outline w-8 px-0"
                          title="Unduh dokumen"
                          aria-label={`Unduh ${label}`}
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="modal-footer">
              <button
                type="button"
                onClick={() => setDocsCourse(null)}
                className="btn-outline w-full sm:w-auto"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Daftar Pertemuan per Mata Kuliah (Kelas A, B, C) */}
      <Modal
        open={Boolean(detailCourse)}
        onClose={() => setDetailCourse(null)}
        size="lg"
        title={
          detailCourse
            ? `Pertemuan · ${detailCourse.kodeMk ? `${detailCourse.kodeMk} · ` : ''}${detailCourse.mataKuliah}`
            : ''
        }
      >
        {detailCourse && (
          <div className="space-y-4 text-xs">
            <div className="max-h-[56vh] divide-y divide-[var(--border-default)] overflow-y-auto rounded-xl border border-[var(--border-default)]">
              {detailCourse.classes.map((cls) => {
                const dateLabel = cls.tanggal ? formatIsoDateId(cls.tanggal) : cls.hari;
                const count = (cls.asisten || []).length;
                return (
                  <div
                    key={cls.id}
                    className="flex flex-wrap items-center justify-between gap-2 bg-white px-4 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="tabular inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-subtle)] font-bold text-[var(--ink-primary)]">
                        {cls.kelas}
                      </span>
                      <div className="min-w-0">
                        <p className="tabular font-semibold text-[var(--ink-primary)]">
                          Pertemuan {cls.pertemuanKe || 1} · {dateLabel} · {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}
                        </p>
                        <p className="text-[11px] text-[var(--ink-secondary)]">
                          {cls.lokasi || 'Lab System Development'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <StatusBadge status={cls.isCompleted ? 'Selesai' : 'Menunggu'} showDot />
                      <button
                        type="button"
                        onClick={() => setAssistantModalCls(cls)}
                        className="btn-outline px-2.5"
                      >
                        <Users className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                        <span className="tabular">{count} asisten</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="modal-footer">
              <button
                type="button"
                onClick={() => setDetailCourse(null)}
                className="btn-outline w-full sm:w-auto"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Kartu Asisten (Grid 2 Kolom + Foto Profil) — stacked di atas modal Pertemuan */}
      <Modal
        open={Boolean(assistantModalCls)}
        onClose={() => setAssistantModalCls(null)}
        size="lg"
        stacked
        title={
          assistantModalCls
            ? `Asisten · ${assistantModalCls.mataKuliah} Kelas ${assistantModalCls.kelas}`
            : ''
        }
      >
        {assistantModalCls && (
          <div className="space-y-4 text-xs">
            {(assistantModalCls.asisten || []).length === 0 ? (
              <p className="py-4 text-center text-[var(--ink-secondary)]">
                Belum ada asisten yang ditugaskan.
              </p>
            ) : (
              <div className="grid max-h-[55vh] gap-2.5 overflow-y-auto sm:grid-cols-2">
                {(assistantModalCls.asisten || []).map((a) => (
                  <div
                    key={a.id}
                    className="flex items-center gap-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] px-3.5 py-2.5"
                  >
                    <Avatar name={a.nama} src={a.avatarUrl} tone="blue" size="sm" />
                    <div className="min-w-0 flex-1 leading-tight">
                      <p className="truncate font-semibold text-[var(--ink-primary)]">{a.nama}</p>
                      <p className="tabular mt-0.5 text-[11px] text-[var(--ink-secondary)]">{a.nim}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="modal-footer">
              <button
                type="button"
                onClick={() => setAssistantModalCls(null)}
                className="btn-outline w-full sm:w-auto"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Pratinjau PDF In-App (identik dengan halaman pendaftaran/verifikasi) */}
      <PdfViewerModal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        doc={previewDoc}
        stacked
      />

      <ConfirmModal
        open={Boolean(confirmApproveCourse)}
        onClose={() => setConfirmApproveCourse(null)}
        onConfirm={handleConfirmApprove}
        tone="primary"
        title="Setujui Data Mata Kuliah"
        message={`Setujui data praktikum dan 3 dokumen untuk "${confirmApproveCourse?.mataKuliah || ''}"? Setelah disetujui, dokumen mata kuliah ini terkunci.`}
        confirmLabel="Ya, Setujui"
      />

      <Modal
        open={Boolean(reviseModalCourse)}
        onClose={() => {
          if (busyKey) return;
          setReviseModalCourse(null);
        }}
        title={`Revisi · ${reviseModalCourse?.mataKuliah || ''}`}
      >
        <form onSubmit={handleSubmitRevise} className="space-y-4">
          <p className="text-xs text-[var(--ink-secondary)]">
            Kirim catatan revisi dokumen/jadwal praktikum untuk Koordinator Lab.
          </p>
          <div>
            <label htmlFor="rev-course-note" className="mb-1.5 block text-xs font-semibold">
              Catatan Revisi
            </label>
            <textarea
              id="rev-course-note"
              rows={3}
              maxLength={500}
              disabled={Boolean(busyKey)}
              value={reviseNote}
              onChange={(e) => setReviseNote(e.target.value)}
              placeholder="Contoh: Rekap absensi kelas B belum lengkap."
              className="input-field"
              required
            />
          </div>
          <div className="modal-footer">
            <button
              type="button"
              disabled={Boolean(busyKey)}
              onClick={() => setReviseModalCourse(null)}
              className="btn-outline w-full sm:w-auto"
            >
              Batal
            </button>
            <button type="submit" disabled={Boolean(busyKey)} className="btn-danger-solid w-full sm:w-auto">
              {busyKey ? 'Mengirim…' : 'Kirim Revisi'}
            </button>
          </div>
        </form>
      </Modal>

      <AlertPopupModal
        open={Boolean(errPopup)}
        onClose={() => setErrPopup('')}
        title="Perhatian"
        message={errPopup}
        tone="danger"
      />
    </DashboardLayout>
  );
}
