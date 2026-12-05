import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Trash2,
  Upload,
  FileText,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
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
import { validatePdfFile } from '../../utils/security';

export default function PendaftaranPage() {
  const { currentUser, activePeriod, applicants, submitPendaftaran } = useApp();
  const navigate = useNavigate();

  const isPeriodOpen = activePeriod?.status === 'Dibuka';
  const activeSubmission = applicants.find(
    (a) => a.userId === currentUser?.id && a.periodeId === activePeriod?.id
  );
  const pastSubmissions = applicants.filter(
    (a) => a.userId === currentUser?.id && a.periodeId !== activePeriod?.id
  );

  const [jadwalKuliah, setJadwalKuliah] = useState([
    { id: 'jk-1', mataKuliah: '', hari: 'Senin', jamMulai: '08:00', jamSelesai: '10:00' },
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
      if (Number.isNaN(s) || Number.isNaN(e) || s >= e) return `Jam baris ${i + 1} tidak valid.`;
      for (let j = i + 1; j < rows.length; j += 1) {
        const other = rows[j];
        if (r.hari === other.hari && isTimeOverlap(r.jamMulai, r.jamSelesai, other.jamMulai, other.jamSelesai)) {
          return `"${r.mataKuliah}" bentrok dengan "${other.mataKuliah}" (${r.hari}).`;
        }
      }
    }
    return '';
  };

  const handleAddRow = () => {
    setJadwalKuliah((prev) => [
      ...prev,
      { id: `jk-${Date.now()}`, mataKuliah: '', hari: 'Senin', jamMulai: '08:00', jamSelesai: '10:00' },
    ]);
  };

  const handleUpdateRow = (id, field, value) => {
    setJadwalKuliah((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
    setFormError('');
  };

  const handleDeleteRow = (id) => {
    setJadwalKuliah((prev) => prev.filter((r) => r.id !== id));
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
    await processFile(file, setter);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isPeriodOpen || !activePeriod) return setFormError('Periode pendaftaran ditutup.');
    const schedErr = validateSchedules(jadwalKuliah);
    if (schedErr) return setFormError(schedErr);
    if (!cv.fileObj || !cv.meta?.valid) return setFormError('Unggah file CV PDF yang valid (maks 2 MB).');
    if (!transkrip.fileObj || !transkrip.meta?.valid) {
      return setFormError('Unggah file Transkrip Nilai PDF yang valid (maks 2 MB).');
    }

    setSubmitting(true);
    setFormError('');
    const res = await submitPendaftaran({
      periodeId: activePeriod.id,
      jadwalKuliah,
      cvFileObj: cv.fileObj,
      cvMeta: cv.meta,
      transkripFileObj: transkrip.fileObj,
      transkripMeta: transkrip.meta,
    });
    setSubmitting(false);
    if (!res.ok) return setFormError(res.error);
    navigate('/mahasiswa/status');
  };

  const renderUploadZone = (key, label, state, setter, inputId) => {
    const meta = state.meta;
    const isErr = meta && !meta.valid;
    const isOk = meta && meta.valid && state.fileObj;
    const isDragging = dragKey === key;

    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[var(--ink-primary)]">{label} *</span>
          <span className="text-[11px] text-[var(--ink-secondary)]">PDF · maks 2 MB</span>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (isPeriodOpen) setDragKey(key);
          }}
          onDragLeave={() => setDragKey('')}
          onDrop={handleDrop(key, setter)}
          className={`rounded-xl border border-dashed p-4 transition ${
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
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[var(--accent-primary)] shadow-surface">
                  <FileText className={`h-4 w-4 ${isErr ? 'text-[var(--status-danger-fg)]' : ''}`} />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-[var(--ink-primary)]">
                    {meta.name}
                  </p>
                  <p className="flex items-center gap-1 font-mono tabular text-[11px] text-[var(--ink-secondary)]">
                    {isOk && <CheckCircle2 className="h-3 w-3 text-[#157347]" />}
                    <span>{meta.size}</span>
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {isOk && (
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewDoc({ label, fileObj: state.fileObj, fileMeta: meta })
                    }
                    className="btn-ghost-blue"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Lihat
                  </button>
                )}
                <label htmlFor={inputId} className="btn-outline min-h-[38px] cursor-pointer px-3 py-1.5 text-xs">
                  Ganti
                </label>
                <button
                  type="button"
                  onClick={() => setter({ fileObj: null, meta: null })}
                  className="btn-danger-outline px-2.5"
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
              <span className="mt-0.5 text-[11px] text-[var(--ink-secondary)]">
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
          <p role="alert" className="text-xs font-medium text-[var(--status-danger-fg)]">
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
      <div className="space-y-6">
        {/* Already registered on active period (BR-04 duplicate protection) */}
        {activeSubmission ? (
          <section className="card divide-y divide-[var(--border-default)]">
            <div className="flex flex-wrap items-center justify-between gap-3 p-6">
              <div>
                <p className="text-xs text-[var(--ink-secondary)]">
                  Terkirim {activeSubmission.tanggalDaftar}
                </p>
                <h2 className="mt-0.5 font-display text-base font-bold text-[var(--ink-primary)]">
                  Pendaftaran Anda Sudah Tercatat
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge status={activeSubmission.statusBerkas} showDot />
                <Link to="/mahasiswa/status" className="btn-primary min-h-[38px] py-1.5 text-xs">
                  Pantau Status
                </Link>
              </div>
            </div>

            <div className="grid gap-6 p-6 md:grid-cols-2">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ink-muted)]">
                  Jadwal Kuliah Terdaftar
                </h3>
                <ul className="mt-3 space-y-2 text-xs">
                  {activeSubmission.jadwalKuliah.map((j) => (
                    <li
                      key={j.id}
                      className="flex items-center justify-between rounded-xl bg-[var(--bg-canvas)] px-3.5 py-2.5"
                    >
                      <span className="font-semibold text-[var(--ink-primary)]">{j.mataKuliah}</span>
                      <span className="font-mono tabular text-[var(--ink-secondary)]">
                        {j.hari}, {formatTimeDisplay(j.jamMulai, j.jamSelesai)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ink-muted)]">
                  Berkas Terunggah
                </h3>
                <div className="mt-3 space-y-2">
                  {[
                    { key: 'cv', label: 'CV', file: activeSubmission.cvFile },
                    { key: 'transkrip', label: 'Transkrip Nilai', file: activeSubmission.transkripFile },
                  ].map((d) => (
                    <div
                      key={d.key}
                      className="flex items-center justify-between gap-3 rounded-xl bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[var(--ink-primary)]">
                          {d.label}: {d.file?.name}
                        </p>
                        <p className="font-mono tabular text-[11px] text-[var(--ink-secondary)]">
                          {d.file?.size}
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
                        Lihat PDF
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5" noValidate>
            {!isPeriodOpen && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-warn-fg)]"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>Periode pendaftaran belum dibuka atau sudah ditutup.</span>
              </div>
            )}

            <div className="card divide-y divide-[var(--border-default)]">
              {/* 01 Biodata */}
              <section className="p-5 sm:p-6">
                <h2 className="font-display text-sm font-bold text-[var(--ink-primary)]">
                  01 · Biodata
                </h2>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="reg-nim" className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]">
                      NIM
                    </label>
                    <input
                      id="reg-nim"
                      type="text"
                      value={currentUser?.nimNip || ''}
                      disabled
                      className="input-field font-mono tabular"
                    />
                  </div>
                  <div>
                    <label htmlFor="reg-nama" className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]">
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
                  <h2 className="font-display text-sm font-bold text-[var(--ink-primary)]">
                    02 · Jadwal Kuliah Aktif
                  </h2>
                  <button
                    type="button"
                    onClick={handleAddRow}
                    disabled={!isPeriodOpen}
                    className="btn-ghost-blue"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Tambah
                  </button>
                </div>

                <div className="mt-4 hidden space-y-2.5 md:block">
                  <div className="grid grid-cols-[1fr_128px_118px_118px_40px] gap-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <span>Mata Kuliah</span>
                    <span>Hari</span>
                    <span>Mulai</span>
                    <span>Selesai</span>
                    <span />
                  </div>
                  {jadwalKuliah.map((row, idx) => (
                    <div
                      key={row.id}
                      className="grid grid-cols-[1fr_128px_118px_118px_40px] items-center gap-3"
                    >
                      <input
                        type="text"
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
                        className="input-field font-mono tabular"
                      />
                      <input
                        type="time"
                        aria-label={`Selesai ${idx + 1}`}
                        value={row.jamSelesai}
                        onChange={(e) => handleUpdateRow(row.id, 'jamSelesai', e.target.value)}
                        disabled={!isPeriodOpen}
                        className="input-field font-mono tabular"
                      />
                      <button
                        type="button"
                        onClick={() => handleDeleteRow(row.id)}
                        disabled={!isPeriodOpen || jadwalKuliah.length <= 1}
                        className="focus-ring inline-flex h-10 w-10 items-center justify-center rounded-xl text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)] disabled:opacity-30"
                        aria-label={`Hapus jadwal ${idx + 1}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="mt-4 space-y-3 md:hidden">
                  {jadwalKuliah.map((row, idx) => (
                    <div
                      key={row.id}
                      className="space-y-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs font-semibold">Jadwal {idx + 1}</span>
                        <button
                          type="button"
                          onClick={() => handleDeleteRow(row.id)}
                          disabled={!isPeriodOpen || jadwalKuliah.length <= 1}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--status-danger-fg)]"
                          aria-label={`Hapus jadwal ${idx + 1}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                      <input
                        type="text"
                        value={row.mataKuliah}
                        onChange={(e) => handleUpdateRow(row.id, 'mataKuliah', e.target.value)}
                        placeholder="Nama mata kuliah"
                        disabled={!isPeriodOpen}
                        className="input-field"
                      />
                      <select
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
                      <div className="grid grid-cols-2 gap-2.5">
                        <input
                          type="time"
                          value={row.jamMulai}
                          onChange={(e) => handleUpdateRow(row.id, 'jamMulai', e.target.value)}
                          disabled={!isPeriodOpen}
                          className="input-field font-mono tabular"
                        />
                        <input
                          type="time"
                          value={row.jamSelesai}
                          onChange={(e) => handleUpdateRow(row.id, 'jamSelesai', e.target.value)}
                          disabled={!isPeriodOpen}
                          className="input-field font-mono tabular"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* 03 Berkas PDF Asli */}
              <section className="p-5 sm:p-6">
                <h2 className="font-display text-sm font-bold text-[var(--ink-primary)]">
                  03 · Berkas Wajib
                </h2>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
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
                className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-3 text-xs font-medium text-[var(--status-danger-fg)]"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{formError}</span>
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
            <div className="border-b border-[var(--border-default)] px-6 py-4">
              <h2 className="font-display text-sm font-bold text-[var(--ink-primary)]">
                Riwayat Pendaftaran
              </h2>
            </div>
            <div className="divide-y divide-[var(--border-default)]">
              {pastSubmissions.map((item) => (
                <div key={item.id} className="flex items-center justify-between px-6 py-3.5 text-xs">
                  <div>
                    <p className="font-semibold text-[var(--ink-primary)]">
                      {item.periodeNama || item.periodeId}
                    </p>
                    <p className="text-[var(--ink-secondary)]">{item.tanggalDaftar}</p>
                  </div>
                  <StatusBadge status={item.statusKelulusan || item.statusBerkas} />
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
