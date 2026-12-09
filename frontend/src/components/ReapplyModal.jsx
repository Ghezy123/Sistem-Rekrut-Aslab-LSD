import React, { useEffect, useRef, useState } from 'react';
import { Trash2, Upload, FileText, AlertCircle, CheckCircle2, Plus, Eye, ScanText } from 'lucide-react';
import { Modal, AlertPopupModal } from './UI';
import {
  useApp,
  HARI_OPTIONS,
  timeToMinutes,
  isTimeOverlap,
} from '../context/AppContext';
import { generateId, validateApplicantNimSemester, validatePdfFile } from '../utils/security';

const MAX_SCHEDULE_ROWS = 30;

/**
 * In-place re-application modal for existing active students on a new recruitment period.
 * Avoids orphan registration tabs/routes after Opsi B moved initial registration to /daftar.
 */
export default function ReapplyModal({ open, onClose, onPreviewDoc, isFirstTime = false }) {
  const { currentUser, activePeriod, submitPendaftaran, scanKrsFile, showToast } = useApp();
  const lockRef = useRef(false);
  const uploadSeqRef = useRef({ cv: 0, transkrip: 0 });
  const [scanningKrs, setScanningKrs] = useState(false);

  const [jadwalKuliah, setJadwalKuliah] = useState(() => [
    { id: generateId('jk'), mataKuliah: '', hari: 'Senin', jamMulai: '08:00', jamSelesai: '10:00' },
  ]);
  const [cv, setCv] = useState({ fileObj: null, meta: null });
  const [transkrip, setTranskrip] = useState({ fileObj: null, meta: null });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setJadwalKuliah([
        { id: generateId('jk'), mataKuliah: '', hari: 'Senin', jamMulai: '08:00', jamSelesai: '10:00' },
      ]);
      setCv({ fileObj: null, meta: null });
      setTranskrip({ fileObj: null, meta: null });
      setError('');
    }
  }, [open]);

  const handleScanKrs = async (file) => {
    if (!file || submitting || scanningKrs) return;
    if (file.size > 10 * 1024 * 1024) {
      return setError('Ukuran file KRS maksimal 10 MB.');
    }
    setScanningKrs(true);
    setError('');
    try {
      const res = await scanKrsFile(file);
      if (!res.ok) return setError(res.error);
      if (!Array.isArray(res.schedules) || res.schedules.length === 0) {
        return setError('Tidak ditemukan jadwal kuliah yang terbaca di file KRS. Silakan isi manual.');
      }
      setJadwalKuliah(
        res.schedules.slice(0, MAX_SCHEDULE_ROWS).map((s) => ({
          id: generateId('jk'),
          mataKuliah: s.mataKuliah || '',
          hari: HARI_OPTIONS.includes(s.hari) ? s.hari : 'Senin',
          jamMulai: s.jamMulai || '08:00',
          jamSelesai: s.jamSelesai || '10:00',
        }))
      );
      showToast(`${res.schedules.length} mata kuliah dari KRS berhasil diisi.`);
    } finally {
      setScanningKrs(false);
    }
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
    if (error) setError('');
  };

  const handleDeleteRow = (id) => {
    setJadwalKuliah((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.id !== id)));
    if (error) setError('');
  };

  const processFile = async (slot, file, setter) => {
    if (!file || submitting) return;
    const seq = (uploadSeqRef.current[slot] || 0) + 1;
    uploadSeqRef.current[slot] = seq;
    const meta = await validatePdfFile(file);
    if (uploadSeqRef.current[slot] !== seq) return;
    setter({ fileObj: meta.valid ? file : null, meta });
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (lockRef.current || submitting || !activePeriod) return;

    const nimSemErr = validateApplicantNimSemester(
      currentUser?.nimNip,
      activePeriod.nama,
      activePeriod.tanggalMulai
    );
    if (nimSemErr) return setError(nimSemErr);

    // Pass 1: validate every row format & bounds before checking pairwise overlaps
    for (let i = 0; i < jadwalKuliah.length; i += 1) {
      const r = jadwalKuliah[i];
      if (!r.mataKuliah.trim()) return setError(`Mata kuliah baris ${i + 1} belum diisi.`);
      const startMin = timeToMinutes(r.jamMulai);
      const endMin = timeToMinutes(r.jamSelesai);
      if (Number.isNaN(startMin) || Number.isNaN(endMin)) {
        return setError(`Format jam baris ${i + 1} belum lengkap.`);
      }
      if (startMin >= endMin) {
        return setError(`Jam selesai baris ${i + 1} harus setelah jam mulai.`);
      }
    }
    // Pass 2: pairwise conflict check
    for (let i = 0; i < jadwalKuliah.length; i += 1) {
      const r = jadwalKuliah[i];
      for (let j = i + 1; j < jadwalKuliah.length; j += 1) {
        const o = jadwalKuliah[j];
        if (r.hari === o.hari && isTimeOverlap(r.jamMulai, r.jamSelesai, o.jamMulai, o.jamSelesai)) {
          return setError(`"${r.mataKuliah}" bentrok dengan "${o.mataKuliah}" (${r.hari}).`);
        }
      }
    }
    if (!cv.fileObj || !cv.meta?.valid) return setError('Unggah file CV PDF valid (maks 5 MB).');
    if (!transkrip.fileObj || !transkrip.meta?.valid) {
      return setError('Unggah file Transkrip PDF valid (maks 5 MB).');
    }

    lockRef.current = true;
    setSubmitting(true);
    setError('');
    try {
      const res = await submitPendaftaran({
        periodeId: activePeriod.id,
        jadwalKuliah,
        cvFileObj: cv.fileObj,
        transkripFileObj: transkrip.fileObj,
      });
      if (!res.ok) return setError(res.error);
      onClose();
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  const renderUpload = (slot, label, state, setter, inputId) => {
    const meta = state.meta;
    const isErr = meta && !meta.valid;
    const isOk = meta && meta.valid && state.fileObj;
    return (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-[var(--ink-primary)]">{label}</span>
          <span className="text-[11px] text-[var(--ink-muted)]">PDF · maks 5 MB</span>
        </div>
        <div
          className={`rounded-xl border border-dashed p-3 ${
            isErr
              ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)]'
              : isOk
              ? 'border-[var(--status-success-border)] bg-[var(--status-success-bg)]'
              : 'border-[var(--border-strong)] bg-[var(--bg-canvas)]'
          }`}
        >
          {meta ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <FileText className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold">{meta.name}</p>
                  <p className="tabular flex items-center gap-1 text-[11px] text-[var(--ink-secondary)]">
                    {isOk && <CheckCircle2 className="h-3 w-3 text-[#157347]" />}
                    {meta.size}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {isOk && onPreviewDoc && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => onPreviewDoc({ label, fileObj: state.fileObj, fileMeta: meta })}
                    className="btn-ghost-blue disabled:opacity-50"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Lihat
                  </button>
                )}
                <label
                  htmlFor={inputId}
                  className={`btn-action ${submitting ? 'pointer-events-none opacity-50' : 'cursor-pointer'}`}
                >
                  Ganti
                </label>
              </div>
            </div>
          ) : (
            <label
              htmlFor={inputId}
              className={`flex items-center justify-center gap-2 py-2.5 text-xs font-semibold text-[var(--ink-primary)] ${
                submitting ? 'pointer-events-none opacity-50' : 'cursor-pointer'
              }`}
            >
              <Upload className="h-4 w-4 text-[var(--accent-primary)]" />
              Pilih file PDF
            </label>
          )}
          <input
            id={inputId}
            type="file"
            disabled={submitting}
            accept=".pdf,application/pdf"
            onChange={(e) => {
              processFile(slot, e.target.files?.[0], setter);
              e.target.value = '';
            }}
            className="sr-only"
          />
        </div>
        {isErr && <p className="text-xs font-semibold text-[var(--status-danger-fg)]">{meta.error}</p>}
      </div>
    );
  };

  return (
    <>
    <Modal
      open={open}
      onClose={submitting ? () => {} : onClose}
      size="xl"
      title={`${isFirstTime ? 'Pendaftaran' : 'Daftar Ulang'} · ${activePeriod?.nama || ''}`}
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-[var(--ink-primary)]">Jadwal Kuliah Aktif</p>
            <div className="flex items-center gap-2">
              <label
                htmlFor="reapply-scan-krs"
                className={`btn-outline cursor-pointer ${
                  submitting || scanningKrs ? 'pointer-events-none opacity-60' : ''
                }`}
                title="Auto-isi jadwal dari file KRS (Gambar, PDF, atau Word .docx)"
              >
                <ScanText className="h-3.5 w-3.5" />
                {scanningKrs ? 'Memindai…' : 'Scan KRS'}
                <input
                  id="reapply-scan-krs"
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,.pdf,.docx"
                  disabled={submitting || scanningKrs}
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) handleScanKrs(f);
                  }}
                />
              </label>
              <button
                type="button"
                onClick={handleAddRow}
                disabled={submitting || jadwalKuliah.length >= MAX_SCHEDULE_ROWS}
                className="btn-ghost-blue disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Tambah
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            {jadwalKuliah.map((row, idx) => (
              <div
                key={row.id}
                className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3 sm:grid-cols-[1fr_124px_112px_112px_36px] sm:items-center sm:border-0 sm:bg-transparent sm:p-0"
              >
                <input
                  type="text"
                  maxLength={80}
                  disabled={submitting}
                  aria-label={`Mata kuliah ${idx + 1}`}
                  value={row.mataKuliah}
                  onChange={(e) => handleUpdateRow(row.id, 'mataKuliah', e.target.value)}
                  placeholder="Nama mata kuliah"
                  className="input-field"
                />
                <select
                  aria-label={`Hari ${idx + 1}`}
                  disabled={submitting}
                  value={row.hari}
                  onChange={(e) => handleUpdateRow(row.id, 'hari', e.target.value)}
                  className="input-field px-2.5"
                >
                  {HARI_OPTIONS.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
                <input
                  type="time"
                  disabled={submitting}
                  aria-label={`Mulai ${idx + 1}`}
                  value={row.jamMulai}
                  onChange={(e) => handleUpdateRow(row.id, 'jamMulai', e.target.value)}
                  className="input-field tabular"
                />
                <input
                  type="time"
                  disabled={submitting}
                  aria-label={`Selesai ${idx + 1}`}
                  value={row.jamSelesai}
                  onChange={(e) => handleUpdateRow(row.id, 'jamSelesai', e.target.value)}
                  className="input-field tabular"
                />
                <button
                  type="button"
                  onClick={() => handleDeleteRow(row.id)}
                  disabled={submitting || jadwalKuliah.length <= 1}
                  className="focus-ring inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)] disabled:opacity-30"
                  aria-label={`Hapus jadwal ${idx + 1}`}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {renderUpload('cv', 'CV', cv, setCv, 'reapply-cv')}
          {renderUpload('transkrip', 'Transkrip Nilai', transkrip, setTranskrip, 'reapply-transkrip')}
        </div>

        <div className="modal-footer">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="btn-outline w-full sm:w-auto"
          >
            Batal
          </button>
          <button type="submit" disabled={submitting} className="btn-primary w-full sm:w-auto">
            {submitting ? 'Mengunggah…' : 'Kirim Pendaftaran'}
          </button>
        </div>
      </form>
    </Modal>
    <AlertPopupModal
      open={Boolean(error)}
      onClose={() => setError('')}
      title="Perhatian"
      message={error}
      tone="danger"
    />
    </>
  );
}
