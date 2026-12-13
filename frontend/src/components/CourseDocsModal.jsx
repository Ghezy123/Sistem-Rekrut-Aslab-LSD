import React, { useMemo, useRef, useState } from 'react';
import {
  Upload,
  Trash2,
  Download,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Eye,
  Loader2,
} from 'lucide-react';
import { Modal, StatusBadge, AlertPopupModal } from './UI';
import PdfViewerModal from './PdfViewerModal';
import { useApp } from '../context/AppContext';

export const COURSE_DOC_SLOTS = [
  { key: 'laporan', label: '1. Laporan Data Praktikum' },
  { key: 'absensi', label: '2. Rekap Absensi Praktikan' },
  { key: 'modul', label: '3. Kumpulan Modul Praktikum' },
];

export function normalizeCourseKeyClient(kodeMk = '', mataKuliah = '') {
  const kode = String(kodeMk || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const mk = String(mataKuliah || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return `${kode}::${mk}`;
}

export function groupClassesByCourse(classes = [], masterCourses = []) {
  const map = new Map();
  for (const mc of masterCourses || []) {
    const key = normalizeCourseKeyClient(mc.kodeMk, mc.mataKuliah);
    if (!map.has(key)) {
      map.set(key, {
        id: mc.id,
        courseKey: key,
        kodeMk: mc.kodeMk || '',
        mataKuliah: mc.mataKuliah,
        sks: mc.sks || 2,
        semesterMatkul: mc.semesterMatkul || 1,
        classes: [],
        classNames: new Set(),
      });
    }
  }
  for (const cls of classes) {
    const key = normalizeCourseKeyClient(cls.kodeMk, cls.mataKuliah);
    if (!map.has(key)) {
      map.set(key, {
        id: cls.courseId || null,
        courseKey: key,
        kodeMk: cls.kodeMk || '',
        mataKuliah: cls.mataKuliah,
        sks: cls.sks || 2,
        semesterMatkul: cls.semesterMatkul || 1,
        classes: [],
        classNames: new Set(),
      });
    }
    const entry = map.get(key);
    entry.classes.push(cls);
    if (cls.kelas) entry.classNames.add(cls.kelas);
  }
  return Array.from(map.values()).map((entry) => ({
    ...entry,
    classNames: Array.from(entry.classNames).sort(),
  }));
}

export default function CourseDocsModal({ open, onClose, filterCourseKey = '' }) {
  const {
    selectedSemester,
    courses: masterCourses,
    classes,
    courseDocuments,
    courseApprovals,
    uploadCourseDocument,
    loadCourseDocumentBlob,
    deleteCourseDocument,
  } = useApp();

  const [busyKey, setBusyKey] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [previewDoc, setPreviewDoc] = useState(null);
  const busyRef = useRef(false);

  const courses = useMemo(() => {
    const all = groupClassesByCourse(classes, masterCourses);
    return filterCourseKey ? all.filter((c) => c.courseKey === filterCourseKey) : all;
  }, [classes, masterCourses, filterCourseKey]);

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

  const handleFilePick = async (course, docType, file) => {
    if (!file || busyRef.current || !selectedSemester) return;
    if (file.size > 20 * 1024 * 1024) {
      setErrMsg('Ukuran file maksimal 20 MB.');
      return;
    }
    const lower = (file.name || '').toLowerCase();
    if (!/\.(pdf|doc|docx|zip)$/i.test(lower)) {
      setErrMsg('Format file harus PDF, Word (.doc/.docx), atau ZIP.');
      return;
    }
    const slotId = `${course.courseKey}:${docType}`;
    busyRef.current = true;
    setBusyKey(slotId);
    try {
      const res = await uploadCourseDocument({
        semesterId: selectedSemester.id,
        kodeMk: course.kodeMk,
        mataKuliah: course.mataKuliah,
        docType,
        file,
      });
      if (!res?.ok) setErrMsg(res?.error || 'Gagal mengunggah dokumen.');
    } finally {
      busyRef.current = false;
      setBusyKey('');
    }
  };

  const handleDownload = async (doc) => {
    if (!doc || busyRef.current) return;
    busyRef.current = true;
    setBusyKey(`dl:${doc.id}`);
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
      setErrMsg(err?.message || 'Gagal mengunduh dokumen.');
    } finally {
      busyRef.current = false;
      setBusyKey('');
    }
  };

  const handleDelete = async (doc) => {
    if (!doc || busyRef.current) return;
    busyRef.current = true;
    setBusyKey(`del:${doc.id}`);
    try {
      const res = await deleteCourseDocument(doc.id);
      if (!res?.ok) setErrMsg(res?.error || 'Gagal menghapus dokumen.');
    } finally {
      busyRef.current = false;
      setBusyKey('');
    }
  };

  return (
    <>
      <Modal
        open={open}
        onClose={busyKey ? () => {} : onClose}
        size="xl"
        title={`Dokumen Praktikum · ${selectedSemester?.nama || ''}`}
      >
        <div className="space-y-4 text-xs">
          <p className="text-[var(--ink-secondary)]">
            Unggah 3 dokumen per mata kuliah (PDF, Word, atau ZIP · maks. 20 MB) untuk diverifikasi Kepala Lab.
          </p>

          {courses.length === 0 ? (
            <p className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-4 text-center text-[var(--ink-secondary)]">
              Tambahkan pertemuan praktikum terlebih dahulu.
            </p>
          ) : (
            <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1">
              {courses.map((course) => {
                const approval = approvalByCourse.get(course.courseKey);
                const isApproved = approval?.status === 'Disetujui';
                const isRevision = approval?.status === 'Perlu Revisi';
                const uploadedCount = COURSE_DOC_SLOTS.filter((s) =>
                  docsByCourseSlot.has(`${course.courseKey}::${s.key}`)
                ).length;

                return (
                  <div
                    key={course.courseKey}
                    className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[var(--ink-primary)]">
                          {course.kodeMk ? `${course.kodeMk} — ` : ''}
                          {course.mataKuliah}
                        </p>
                        <p className="tabular mt-0.5 text-[11px] text-[var(--ink-secondary)]">
                          Kelas: {course.classNames.join(', ') || '—'} · {course.classes.length} pertemuan ·{' '}
                          {uploadedCount}/3 dokumen
                        </p>
                      </div>
                      <StatusBadge
                        status={
                          isApproved
                            ? 'Disetujui'
                            : isRevision
                            ? 'Perlu Revisi'
                            : uploadedCount === 3
                            ? 'Lengkap'
                            : 'Belum Lengkap'
                        }
                        showDot
                      />
                    </div>

                    {isRevision && approval?.catatanRevisi && (
                      <div className="mt-3 flex items-start gap-2 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3 py-2 text-[11px] text-[var(--status-warn-fg)]">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          <strong>Revisi Kepala Lab:</strong> {approval.catatanRevisi}
                        </span>
                      </div>
                    )}

                    <div className="mt-3 space-y-2">
                      {COURSE_DOC_SLOTS.map((slot) => {
                        const doc = docsByCourseSlot.get(`${course.courseKey}::${slot.key}`);
                        const slotBusy = busyKey === `${course.courseKey}:${slot.key}`;
                        const inputId = `cdoc-${course.courseKey}-${slot.key}`.replace(/[^a-zA-Z0-9_-]/g, '_');

                        return (
                          <div
                            key={slot.key}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-default)] bg-white px-3 py-2.5"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold text-[var(--ink-primary)]">{slot.label}</p>
                              {doc ? (
                                <p className="tabular mt-0.5 flex items-center gap-1 truncate text-[11px] text-[#157347]">
                                  <CheckCircle2 className="h-3 w-3 shrink-0" />
                                  <span className="truncate">{doc.fileName}</span>
                                  {doc.sizeLabel && <span className="shrink-0 text-[var(--ink-muted)]">· {doc.sizeLabel}</span>}
                                </p>
                              ) : (
                                <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                                  Belum diunggah
                                </p>
                              )}
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              {doc && (
                                <>
                                  <button
                                    type="button"
                                    disabled={Boolean(busyKey)}
                                    onClick={() =>
                                      setPreviewDoc({
                                        label: slot.label,
                                        owner: course.mataKuliah,
                                        mimeType: doc.mimeType,
                                        fileMeta: { name: doc.fileName, size: doc.sizeLabel },
                                        loadBlob: () => loadCourseDocumentBlob(doc.id),
                                      })
                                    }
                                    className="btn-ghost-blue w-8 px-0"
                                    title="Lihat pratinjau dokumen"
                                    aria-label={`Lihat ${slot.label}`}
                                  >
                                    <Eye className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={Boolean(busyKey)}
                                    onClick={() => handleDownload(doc)}
                                    className="btn-outline w-8 px-0"
                                    title="Unduh dokumen"
                                    aria-label={`Unduh ${slot.label}`}
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                  </button>
                                  {!isApproved && (
                                    <button
                                      type="button"
                                      disabled={Boolean(busyKey)}
                                      onClick={() => handleDelete(doc)}
                                      className="btn-danger-outline w-8 px-0"
                                      title="Hapus dokumen"
                                      aria-label={`Hapus ${slot.label}`}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </>
                              )}

                              {!isApproved ? (
                                <label
                                  htmlFor={inputId}
                                  className={
                                    doc
                                      ? 'btn-outline w-8 cursor-pointer px-0'
                                      : 'btn-outline cursor-pointer px-2.5'
                                  }
                                  title={slotBusy ? 'Mengunggah…' : doc ? 'Ganti dokumen' : 'Unggah dokumen'}
                                  aria-label={doc ? `Ganti ${slot.label}` : `Unggah ${slot.label}`}
                                >
                                  {slotBusy ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Upload className="h-3.5 w-3.5" />
                                  )}
                                  {!doc && (slotBusy ? 'Mengunggah…' : 'Unggah')}
                                  <input
                                    id={inputId}
                                    type="file"
                                    accept=".pdf,.doc,.docx,.zip"
                                    disabled={Boolean(busyKey)}
                                    className="hidden"
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      e.target.value = '';
                                      if (f) handleFilePick(course, slot.key, f);
                                    }}
                                  />
                                </label>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ink-muted)]">
                                  <Lock className="h-3 w-3" />
                                  Terkunci
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="modal-footer">
            <button
              type="button"
              disabled={Boolean(busyKey)}
              onClick={onClose}
              className="btn-outline w-full sm:w-auto"
            >
              Tutup
            </button>
          </div>
        </div>
      </Modal>

      <AlertPopupModal
        open={Boolean(errMsg)}
        onClose={() => setErrMsg('')}
        title="Gagal Memproses Dokumen"
        message={errMsg}
        tone="danger"
      />

      <PdfViewerModal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        doc={previewDoc}
        stacked
      />
    </>
  );
}
