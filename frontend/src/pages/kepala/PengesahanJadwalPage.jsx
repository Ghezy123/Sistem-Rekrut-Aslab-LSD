import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  RotateCcw,
  Calendar,
  ChevronDown,
  ChevronRight,
  Users,
  FileText,
  Download,
  ExternalLink,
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

  const [expandedKeys, setExpandedKeys] = useState({});
  const [assistantModalCls, setAssistantModalCls] = useState(null);
  const [confirmApproveCourse, setConfirmApproveCourse] = useState(null);
  const [reviseModalCourse, setReviseModalCourse] = useState(null);
  const [reviseNote, setReviseNote] = useState('');
  const [errPopup, setErrPopup] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const busyRef = useRef(false);

  useEffect(() => {
    setExpandedKeys({});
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

  const toggleExpand = (key) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleOpenDoc = async (doc, mode = 'download') => {
    if (!doc || busyRef.current) return;
    busyRef.current = true;
    setBusyKey(`doc:${doc.id}`);
    try {
      const blob = await loadCourseDocumentBlob(doc.id);
      const url = URL.createObjectURL(blob);
      if (mode === 'preview' && doc.mimeType === 'application/pdf') {
        window.open(url, '_blank', 'noopener,noreferrer');
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = doc.fileName || 'dokumen';
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (err) {
      setErrPopup(err?.message || 'Gagal membuka dokumen.');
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
          <div className="space-y-4">
            {courses.map((course) => {
              const approval = approvalByCourse.get(course.courseKey);
              const isApproved = approval?.status === 'Disetujui';
              const isRevision = approval?.status === 'Perlu Revisi';
              const isExpanded = Boolean(expandedKeys[course.courseKey]);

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

              return (
                <section key={course.courseKey} className="card overflow-hidden">
                  <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
                    <button
                      type="button"
                      onClick={() => toggleExpand(course.courseKey)}
                      className="flex min-w-0 flex-1 items-start gap-3 text-left"
                    >
                      <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                        {isExpanded ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-sm font-bold text-[var(--ink-primary)]">
                            {course.kodeMk ? `${course.kodeMk} · ` : ''}
                            {course.mataKuliah}
                          </h2>
                          <StatusBadge
                            status={
                              isApproved
                                ? 'Disetujui'
                                : isRevision
                                ? 'Perlu Revisi'
                                : 'Menunggu'
                            }
                            showDot
                          />
                        </div>
                        <p className="tabular mt-1 text-xs text-[var(--ink-secondary)]">
                          Kelas {course.classNames.join(', ') || '—'} · {course.classes.length} pertemuan ({completedCnt} selesai) ·{' '}
                          <span className={uploadedCount === 3 ? 'font-semibold text-[#157347]' : 'font-semibold text-[#B45309]'}>
                            {uploadedCount}/3 dokumen
                          </span>
                        </p>
                      </div>
                    </button>

                    <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                      {!isApproved && (
                        <>
                          {isRevision ? (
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
                              className="btn-danger-outline-lg"
                            >
                              <AlertTriangle className="h-3.5 w-3.5" />
                              Revisi
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={Boolean(busyKey) || loading || !canApprove}
                            onClick={() => setConfirmApproveCourse(course)}
                            title={
                              uploadedCount < 3
                                ? 'Lengkapi 3 dokumen praktikum terlebih dahulu'
                                : !allCompleted
                                ? 'Semua pertemuan harus ditandai Selesai oleh Koordinator'
                                : underMinCnt > 0
                                ? 'Masih ada pertemuan di bawah kuota minimal asisten'
                                : 'Konfirmasi & setujui data mata kuliah ini'
                            }
                            className="btn-primary"
                          >
                            <CheckCircle2 className="h-4 w-4" />
                            Setujui
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {isRevision && approval?.catatanRevisi && (
                    <div className="mx-5 mb-4 flex items-start gap-2 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3.5 py-2.5 text-xs text-[var(--status-warn-fg)]">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        <strong>Catatan Revisi:</strong> {approval.catatanRevisi}
                      </span>
                    </div>
                  )}

                  {isExpanded && (
                    <div className="space-y-4 border-t border-[var(--border-default)] bg-[var(--bg-canvas)] p-5">
                      {/* 3 Dokumen Praktikum */}
                      <div>
                        <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                          Dokumen Praktikum ({uploadedCount}/3)
                        </p>
                        <div className="grid gap-2 sm:grid-cols-3">
                          {docs.map(({ key, label, doc }) => (
                            <div
                              key={key}
                              className="flex flex-col justify-between rounded-xl border border-[var(--border-default)] bg-white p-3 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-[var(--ink-primary)]">{label}</p>
                                {doc ? (
                                  <p className="mt-1 truncate text-[11px] text-[#157347]" title={doc.fileName}>
                                    {doc.fileName} {doc.sizeLabel ? `· ${doc.sizeLabel}` : ''}
                                  </p>
                                ) : (
                                  <p className="mt-1 text-[11px] text-[var(--ink-muted)]">Belum diunggah</p>
                                )}
                              </div>
                              {doc && (
                                <div className="mt-2.5 flex items-center gap-1.5">
                                  {doc.mimeType === 'application/pdf' && (
                                    <button
                                      type="button"
                                      disabled={Boolean(busyKey)}
                                      onClick={() => handleOpenDoc(doc, 'preview')}
                                      className="btn-ghost-blue flex-1 px-2 py-1"
                                    >
                                      <ExternalLink className="h-3 w-3" />
                                      Lihat
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={Boolean(busyKey)}
                                    onClick={() => handleOpenDoc(doc, 'download')}
                                    className="btn-outline flex-1 px-2 py-1"
                                  >
                                    <Download className="h-3 w-3" />
                                    Unduh
                                  </button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Daftar Pertemuan (Kelas A, B, C, ...) */}
                      <div>
                        <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                          Daftar Pertemuan ({course.classes.length})
                        </p>
                        <div className="divide-y divide-[var(--border-default)] overflow-hidden rounded-xl border border-[var(--border-default)] bg-white">
                          {course.classes.map((cls) => {
                            const dateLabel = cls.tanggal ? formatIsoDateId(cls.tanggal) : cls.hari;
                            const count = (cls.asisten || []).length;
                            return (
                              <div
                                key={cls.id}
                                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                              >
                                <div className="flex min-w-0 items-center gap-3">
                                  <span className="tabular inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-subtle)] font-bold text-[var(--ink-primary)]">
                                    {cls.kelas}
                                  </span>
                                  <div className="min-w-0">
                                    <p className="tabular font-semibold text-[var(--ink-primary)]">
                                      {dateLabel} · {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)}
                                    </p>
                                    <p className="text-[11px] text-[var(--ink-secondary)]">
                                      {cls.lokasi || 'Lab System Development'}
                                    </p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2">
                                  <StatusBadge
                                    status={cls.isCompleted ? 'Selesai' : 'Menunggu'}
                                    showDot
                                  />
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
                      </div>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal Kartu Asisten (Grid 2 Kolom + Foto Profil) */}
      <Modal
        open={Boolean(assistantModalCls)}
        onClose={() => setAssistantModalCls(null)}
        size="lg"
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

      {/* Modal Konfirmasi Setujui per Mata Kuliah */}
      <ConfirmModal
        open={Boolean(confirmApproveCourse)}
        onClose={() => setConfirmApproveCourse(null)}
        onConfirm={handleConfirmApprove}
        tone="primary"
        title="Setujui Data Mata Kuliah"
        message={`Setujui data praktikum dan 3 dokumen untuk "${confirmApproveCourse?.mataKuliah || ''}"? Setelah disetujui, dokumen mata kuliah ini terkunci.`}
        confirmLabel="Ya, Setujui"
      />

      {/* Modal Revisi per Mata Kuliah */}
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
