import React, { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Trash2,
  Upload,
  FileText,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  Calendar,
  Plus,
  Eye,
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge } from '../../components/UI';
import PdfViewerModal from '../../components/PdfViewerModal';
import {
  useApp,
  HARI_OPTIONS,
  timeToMinutes,
  isTimeOverlap,
  formatTimeDisplay,
} from '../../context/AppContext';
import { generateId, validatePdfFile } from '../../utils/security';

const MAX_SCHEDULE_ROWS = 30;

export default function PendaftaranPage() {
  const { currentUser, activePeriod, applicants, allApplicants, submitPendaftaran } = useApp();
  const navigate = useNavigate();
  const submitLockRef = useRef(false);

  const isPeriodOpen = activePeriod?.status === 'Dibuka';
  const activeSubmission = applicants.find(
    (a) => a.userId === currentUser?.id && a.periodeId === activePeriod?.id
  );
  const pastSubmissions = allApplicants.filter(
    (a) => a.userId === currentUser?.id && a.periodeId !== activePeriod?.id
  );

  const [jadwalKuliah, setJadwalKuliah] = useState([
    { id: generateId('jk'), mataKuliah: '', hari: 'Senin', jamMulai: '08:00', jamSelesai: '10:00' },
  ]);

  // Authentic File objects + verified metadata (no dummy preloaded files)
  const [cv, setCv] = useState({ fileObj: null, meta: null });
  const [transkrip, setTranskrip] = useState({ fileObj: null, meta: null });
  const [dragKey, setDragKey] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [previewDoc, setPreviewDoc] = useState(null);

  const validateSchedules = (rows) => {
    if (!rows.length) return 'Minimal 1 jadwal kuliah wajib diisi.';
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      if (!r.mataKuliah.trim()) return `Mata kuliah baris ${i + 1} belum diisi.`;
      const s = timeToMinutes(r.jamMulai);
      const e = timeToMinutes(r.jamSelesai);
      if (Number.isNaN(s) || Number.isNaN(e) || s >= e) {
        return `Jam selesai baris ${i + 1} harus setelah jam mulai.`;
      }
      for (let j = i + 1; j < rows.length; j += 1) {
        const other = rows[j];
        if (
          r.hari === other.hari &&
          isTimeOverlap(r.jamMulai, r.jamSelesai, other.jamMulai, other.jamSelesai)
        ) {
          return `"${r.mataKuliah}" bentrok dengan "${other.mataKuliah}" (${r.hari}).`;
        }
      }
    }
    return '';
  };

  const handleAddRow = () => {
    if (jadwalKuliah.length >= MAX_SCHEDULE_ROWS) return;
    setJadwalKuliah((prev) => [
      ...prev,
      { id: generateId('jk'), mataKuliah: '', hari: 'Senin', jamMulai: '08:00', jamSelesai: '10:00' },
    ]);
  };

  const handleUpdateRow = (id, field, value) => {
    setJadwalKuliah((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
    if (formError) setFormError('');
  };

  const handleDeleteRow = (id) => {
    setJadwalKuliah((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.id !== id)));
  };

  const processFile = async (file, setter) => {
    if (!file) return;
    const meta = await validatePdfFile(file);
    setter({ fileObj: meta.valid ? file : null, meta });
    setFormError('');
  };

  const handleDrop = (key, setter) => async (e) => {
    e.preventDefault();
    setDragKey('');
    if (!isPeriodOpen) return;
    const file = e.dataTransfer?.files?.[0];
    if (file) await processFile(file, setter);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitLockRef.current || submitting) return;
    if (!isPeriodOpen || !activePeriod) return setFormError('Periode pendaftaran ditutup.');
    const schedErr = validateSchedules(jadwalKuliah);
    if (schedErr) return setFormError(schedErr);
    if (!cv.fileObj || !cv.meta?.valid) {
      return setFormError('Unggah file CV PDF yang valid (maks 5 MB).');
    }
    if (!transkrip.fileObj || !transkrip.meta?.valid) {
      return setFormError('Unggah file Transkrip Nilai PDF yang valid (maks 5 MB).');
    }

    submitLockRef.current = true;
    setSubmitting(true);
    setFormError('');
    try {
      const res = await submitPendaftaran({
        periodeId: activePeriod.id,
        jadwalKuliah,
        cvFileObj: cv.fileObj,
        cvMeta: cv.meta,
        transkripFileObj: transkrip.fileObj,
        transkripMeta: transkrip.meta,
      });
      if (!res.ok) {
        setFormError(res.error);
        return;
      }
      navigate('/mahasiswa/status');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const renderUploadZone = (key, label, state, setter, inputId) => {
    const meta = state.meta;
    const isErr = meta && !meta.valid;
    const isOk = meta && meta.valid && state.fileObj;
    const isDragging = dragKey === key;

    return (
      <div className="flex h-full flex-col space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--ink-primary)]">{label} *</span>
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">PDF · maks 5 MB</span>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (isPeriodOpen) setDragKey(key);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setDragKey('');
          }}
          onDrop={handleDrop(key, setter)}
          className={`flex flex-1 flex-col justify-center rounded-xl border border-dashed p-4 transition ${
            isErr
              ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)]'
              : isDragging
              ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
              : isOk
              ? 'border-[var(--status-success-border)] bg-[var(--status-success-bg)]'
              : 'border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:border-[var(--accent-primary)]'
          }`}
        >
          {meta ? (
            <div className="space-y-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[var(--accent-primary)] shadow-surface">
                  <FileText className={`h-4 w-4 ${isErr ? 'text-[var(--status-danger-fg)]' : ''}`} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-[var(--ink-primary)]">
                    {meta.name}
                  </p>
                  <p className="tabular mt-0.5 flex items-center gap-1 text-[11px] font-medium text-[var(--ink-secondary)]">
                    {isOk && <CheckCircle2 className="h-3 w-3 shrink-0 text-[#157347]" />}
                    <span>{meta.size}</span>
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {isOk && (
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewDoc({ label, fileObj: state.fileObj, fileMeta: meta })
                    }
                    className="btn-ghost-blue flex-1 sm:flex-none"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Lihat
                  </button>
                )}
                <label htmlFor={inputId} className="btn-action flex-1 cursor-pointer sm:flex-none">
                  Ganti
                </label>
                <button
                  type="button"
                  onClick={() => setter({ fileObj: null, meta: null })}
                  className="btn-danger-outline w-9 px-0"
                  aria-label={`Hapus ${label}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <label
              htmlFor={inputId}
              className={`flex flex-col items-center py-4 text-center ${
                isPeriodOpen ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'
              }`}
            >
              <Upload className="h-5 w-5 text-[var(--accent-primary)]" />
              <span className="mt-2 text-xs font-semibold text-[var(--ink-primary)]">
                Tarik &amp; lepas PDF atau klik pilih
              </span>
              <span className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                Header %PDF diverifikasi otomatis
              </span>
            </label>
          )}

          <input
            id={inputId}
            type="file"
            accept=".pdf,application/pdf"
            onChange={(e) => {
              processFile(e.target.files?.[0], setter);
              e.target.value = '';
            }}
            disabled={!isPeriodOpen}
            className="sr-only"
          />
        </div>

        {isErr && (
          <p role="alert" className="text-xs font-semibold text-[var(--status-danger-fg)]">
            {meta.error}
          </p>
        )}
      </div>
    );
  };

  return (
    <DashboardLayout
      role="mahasiswa"
      title="Pendaftaran Asisten"
      subtitle={
        activePeriod
          ? `Periode ${activePeriod.nama} · Tutup ${activePeriod.tanggalTutup}`
          : 'Belum ada periode rekrutmen.'
      }
      headerRight={
        activePeriod ? <StatusBadge status={isPeriodOpen ? 'Dibuka' : 'Ditutup'} showDot /> : null
      }
    >
      <div className="space-y-5">
        {/* Already registered on active period (BR-04 duplicate protection) */}
        {activeSubmission ? (
          <section className="card divide-y divide-[var(--border-default)]">
            <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
              <div className="min-w-0">
                <p className="tabular text-xs font-medium text-[var(--ink-secondary)]">
                  Terkirim {activeSubmission.tanggalDaftar}
                </p>
                <h2 className="mt-0.5 text-[15px] font-bold text-[var(--ink-primary)]">
                  Pendaftaran Anda Sudah Tercatat
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  status={
                    activeSubmission.statusBerkas === 'Menunggu Verifikasi'
                      ? 'Menunggu'
                      : activeSubmission.statusBerkas
                  }
                  showDot
                />
                <Link to="/mahasiswa/status" className="btn-primary">
                  Pantau Status
                </Link>
              </div>
            </div>

            <div className="grid gap-5 p-5 sm:p-6 md:grid-cols-2">
              <div className="min-w-0">
                <h3 className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                  Jadwal Kuliah Terdaftar
                </h3>
                <ul className="mt-3 space-y-2 text-xs">
                  {activeSubmission.jadwalKuliah.map((j) => (
                    <li
                      key={j.id}
                      className="flex flex-col gap-1 rounded-xl bg-[var(--bg-canvas)] px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                    >
                      <span className="truncate font-semibold text-[var(--ink-primary)]">
                        {j.mataKuliah}
                      </span>
                      <span className="tabular shrink-0 text-[var(--ink-secondary)]">
                        {j.hari}, {formatTimeDisplay(j.jamMulai, j.jamSelesai)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="min-w-0">
                <h3 className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                  Berkas Terunggah
                </h3>
                <div className="mt-3 space-y-2">
                  {[
                    { key: 'cv', label: 'CV', file: activeSubmission.cvFile },
                    { key: 'transkrip', label: 'Transkrip', file: activeSubmission.transkripFile },
                  ].map((d) => (
                    <div
                      key={d.key}
                      className="flex items-center justify-between gap-3 rounded-xl bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-[var(--ink-primary)]">
                          {d.label}: {d.file?.name || '—'}
                        </p>
                        <p className="tabular text-[11px] text-[var(--ink-secondary)]">
                          {d.file?.size || '—'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewDoc({
                            label: d.label,
                            owner: currentUser?.nama,
                            applicationId: activeSubmission.id,
                            docType: d.key,
                            fileMeta: d.file,
                          })
                        }
                        className="btn-ghost-blue shrink-0"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Lihat
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        ) : !isPeriodOpen ? (
          <section className="card flex flex-col items-center justify-center px-6 py-12 text-center">
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]">
              <Calendar className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2 className="mt-3 text-base font-bold text-[var(--ink-primary)]">
              Bukan Sesi Pendaftaran
            </h2>
            <p className="mt-1 max-w-sm text-xs text-[var(--ink-secondary)]">
              {activePeriod
                ? `Pendaftaran periode ${activePeriod.nama} sedang ditutup.`
                : 'Belum ada periode rekrutmen yang dibuka.'}
            </p>
          </section>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5" noValidate>
            <div className="card divide-y divide-[var(--border-default)]">
              {/* 01 Biodata */}
              <section className="p-5 sm:p-6">
                <h2 className="text-[15px] font-bold text-[var(--ink-primary)]">01 · Biodata</h2>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="reg-nim"
                      className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]"
                    >
                      NIM
                    </label>
                    <input
                      id="reg-nim"
                      type="text"
                      value={currentUser?.nimNip || ''}
                      disabled
                      className="input-field tabular"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="reg-nama"
                      className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]"
                    >
                      Nama Lengkap
                    </label>
                    <input
                      id="reg-nama"
                      type="text"
                      value={currentUser?.nama || ''}
                      disabled
                      className="input-field"
                    />
                  </div>
                </div>
              </section>

              {/* 02 Jadwal Kuliah */}
              <section className="p-5 sm:p-6">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-[15px] font-bold text-[var(--ink-primary)]">
                    02 · Jadwal Kuliah Aktif
                  </h2>
                  <button
                    type="button"
                    onClick={handleAddRow}
                    disabled={!isPeriodOpen || jadwalKuliah.length >= MAX_SCHEDULE_ROWS}
                    className="btn-ghost-blue"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Tambah
                  </button>
                </div>

                {/* Desktop Table Rows */}
                <div className="mt-4 hidden space-y-2.5 md:block">
                  <div className="grid grid-cols-[1fr_124px_116px_116px_38px] items-center gap-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                    <span>Mata Kuliah</span>
                    <span>Hari</span>
                    <span>Mulai</span>
                    <span>Selesai</span>
                    <span />
                  </div>
                  {jadwalKuliah.map((row, idx) => (
                    <div
                      key={row.id}
                      className="grid grid-cols-[1fr_124px_116px_116px_38px] items-center gap-2.5"
                    >
                      <input
                        type="text"
                        maxLength={80}
                        aria-label={`Mata kuliah ${idx + 1}`}
                        value={row.mataKuliah}
                        onChange={(e) => handleUpdateRow(row.id, 'mataKuliah', e.target.value)}
                        placeholder="Nama mata kuliah"
                        disabled={!isPeriodOpen}
                        className="input-field"
                      />
                      <select
                        aria-label={`Hari ${idx + 1}`}
                        value={row.hari}
                        onChange={(e) => handleUpdateRow(row.id, 'hari', e.target.value)}
                        disabled={!isPeriodOpen}
                        className="input-field"
                      >
                        {HARI_OPTIONS.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                      <input
                        type="time"
                        aria-label={`Mulai ${idx + 1}`}
                        value={row.jamMulai}
                        onChange={(e) => handleUpdateRow(row.id, 'jamMulai', e.target.value)}
                        disabled={!isPeriodOpen}
                        className="input-field tabular"
                      />
                      <input
                        type="time"
                        aria-label={`Selesai ${idx + 1}`}
                        value={row.jamSelesai}
                        onChange={(e) => handleUpdateRow(row.id, 'jamSelesai', e.target.value)}
                        disabled={!isPeriodOpen}
                        className="input-field tabular"
                      />
                      <button
                        type="button"
                        onClick={() => handleDeleteRow(row.id)}
                        disabled={!isPeriodOpen || jadwalKuliah.length <= 1}
                        className="focus-ring inline-flex h-10 w-[38px] items-center justify-center rounded-xl text-[var(--status-danger-fg)] transition hover:bg-[var(--status-danger-bg)] disabled:opacity-30"
                        aria-label={`Hapus jadwal ${idx + 1}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>

                {/* Mobile Cards */}
                <div className="mt-4 space-y-3 md:hidden">
                  {jadwalKuliah.map((row, idx) => (
                    <div
                      key={row.id}
                      className="space-y-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="tabular text-xs font-bold text-[var(--ink-primary)]">
                          Jadwal {idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDeleteRow(row.id)}
                          disabled={!isPeriodOpen || jadwalKuliah.length <= 1}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)] disabled:opacity-30"
                          aria-label={`Hapus jadwal ${idx + 1}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                      <div>
                        <label
                          htmlFor={`m-mk-${row.id}`}
                          className="mb-1 block text-[11px] font-semibold text-[var(--ink-secondary)]"
                        >
                          Mata Kuliah
                        </label>
                        <input
                          id={`m-mk-${row.id}`}
                          type="text"
                          maxLength={80}
                          value={row.mataKuliah}
                          onChange={(e) => handleUpdateRow(row.id, 'mataKuliah', e.target.value)}
                          placeholder="Nama mata kuliah"
                          disabled={!isPeriodOpen}
                          className="input-field"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`m-hari-${row.id}`}
                          className="mb-1 block text-[11px] font-semibold text-[var(--ink-secondary)]"
                        >
                          Hari
                        </label>
                        <select
                          id={`m-hari-${row.id}`}
                          value={row.hari}
                          onChange={(e) => handleUpdateRow(row.id, 'hari', e.target.value)}
                          disabled={!isPeriodOpen}
                          className="input-field"
                        >
                          {HARI_OPTIONS.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label
                            htmlFor={`m-start-${row.id}`}
                            className="mb-1 block text-[11px] font-semibold text-[var(--ink-secondary)]"
                          >
                            Mulai
                          </label>
                          <input
                            id={`m-start-${row.id}`}
                            type="time"
                            value={row.jamMulai}
                            onChange={(e) => handleUpdateRow(row.id, 'jamMulai', e.target.value)}
                            disabled={!isPeriodOpen}
                            className="input-field tabular"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`m-end-${row.id}`}
                            className="mb-1 block text-[11px] font-semibold text-[var(--ink-secondary)]"
                          >
                            Selesai
                          </label>
                          <input
                            id={`m-end-${row.id}`}
                            type="time"
                            value={row.jamSelesai}
                            onChange={(e) => handleUpdateRow(row.id, 'jamSelesai', e.target.value)}
                            disabled={!isPeriodOpen}
                            className="input-field tabular"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* 03 Berkas PDF Asli */}
              <section className="p-5 sm:p-6">
                <h2 className="text-[15px] font-bold text-[var(--ink-primary)]">
                  03 · Berkas Wajib
                </h2>
                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  {renderUploadZone('cv', 'CV', cv, setCv, 'upload-cv')}
                  {renderUploadZone(
                    'transkrip',
                    'Transkrip Nilai',
                    transkrip,
                    setTranskrip,
                    'upload-transkrip'
                  )}
                </div>
              </section>
            </div>

            {formError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-danger-fg)]"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span className="min-w-0 break-words">{formError}</span>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={!isPeriodOpen || submitting}
                className="btn-primary w-full sm:w-auto sm:px-6"
              >
                {submitting ? 'Mengunggah…' : 'Kirim Pendaftaran'}
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </form>
        )}

        {/* Riwayat Pendaftaran Periode Sebelumnya (FR-22) */}
        {pastSubmissions.length > 0 && (
          <section className="card overflow-hidden">
            <div className="border-b border-[var(--border-default)] px-5 py-3.5 sm:px-6">
              <h2 className="text-sm font-bold text-[var(--ink-primary)]">Riwayat Pendaftaran</h2>
            </div>
            <div className="divide-y divide-[var(--border-default)]">
              {pastSubmissions.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 text-xs sm:px-6"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[var(--ink-primary)]">
                      {item.periodeNama || item.periodeId}
                    </p>
                    <p className="tabular text-[var(--ink-secondary)]">{item.tanggalDaftar}</p>
                  </div>
                  <StatusBadge
                    status={
                      item.diumumkan && item.statusKelulusan
                        ? item.statusKelulusan
                        : item.statusBerkas === 'Menunggu Verifikasi'
                        ? 'Menunggu'
                        : item.statusBerkas
                    }
                  />
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      <PdfViewerModal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        doc={previewDoc}
      />
    </DashboardLayout>
  );
}
