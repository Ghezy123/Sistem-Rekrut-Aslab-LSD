import React, { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, AlertCircle, AlertTriangle, ScanText } from 'lucide-react';
import { Modal, AlertPopupModal } from './UI';
import { HARI_OPTIONS, isTimeOverlap, timeToMinutes, useApp } from '../context/AppContext';
import { generateId } from '../utils/security';

const createEmptyRow = () => ({
  id: generateId('jk'),
  mataKuliah: '',
  hari: 'Senin',
  jamMulai: '08:00',
  jamSelesai: '10:00',
});

export default function MyScheduleModal({ open, onClose }) {
  const { currentUser, mySchedules, mySchedulesMeta, allApplicants, periods, saveMySchedules, scanKrsFile, showToast } =
    useApp();

  const [rows, setRows] = useState([]);
  const [alasan, setAlasan] = useState('');
  const [conflicts, setConflicts] = useState([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [scanningKrs, setScanningKrs] = useState(false);
  const wasOpenRef = useRef(false);
  const savingRef = useRef(false);

  // Mahasiswa with an active unapproved application must keep >= 1 schedule row
  const approvedPeriodIds = new Set(periods.filter((p) => p.isApproved).map((p) => p.id));
  const hasUnapprovedApp =
    currentUser?.role === 'mahasiswa' &&
    allApplicants.some((a) => !approvedPeriodIds.has(a.periodeId));

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      const seeded =
        Array.isArray(mySchedules) && mySchedules.length > 0
          ? mySchedules.map((s) => ({
              id: s.id || generateId('jk'),
              mataKuliah: s.mataKuliah || '',
              hari: s.hari || 'Senin',
              jamMulai: s.jamMulai || '08:00',
              jamSelesai: s.jamSelesai || '10:00',
            }))
          : hasUnapprovedApp
          ? [createEmptyRow()]
          : [];
      setRows(seeded);
      setAlasan('');
      setConflicts([]);
      setError('');
    } else if (!open && wasOpenRef.current) {
      setConflicts([]);
      setError('');
      setAlasan('');
      savingRef.current = false;
      setSaving(false);
    }
    wasOpenRef.current = open;
  }, [open, mySchedules, hasUnapprovedApp]);

  const handleScanKrs = async (file) => {
    if (!file || saving || scanningKrs) return;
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
      setRows(
        res.schedules.slice(0, 30).map((s) => ({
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

  const addRow = () => {
    if (rows.length >= 30) return;
    setRows((prev) => [...prev, createEmptyRow()]);
    if (error) setError('');
  };

  const removeRow = (id) => {
    if (hasUnapprovedApp && rows.length <= 1) return;
    setRows((prev) => prev.filter((r) => r.id !== id));
    setConflicts([]);
    if (error) setError('');
  };

  const updateRow = (id, field, value) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
    if (error) setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (savingRef.current || saving) return;

    if (hasUnapprovedApp && rows.length === 0) {
      return setError('Minimal 1 mata kuliah wajib diisi selama seleksi masih berjalan.');
    }
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      if (!r.mataKuliah.trim()) return setError(`Nama mata kuliah baris ${i + 1} belum diisi.`);
      if (!r.jamMulai || !r.jamSelesai) return setError(`Jam kuliah baris ${i + 1} belum lengkap.`);
      if (timeToMinutes(r.jamMulai) >= timeToMinutes(r.jamSelesai)) {
        return setError(`Jam selesai baris ${i + 1} harus setelah jam mulai.`);
      }
    }
    for (let i = 0; i < rows.length; i += 1) {
      for (let j = i + 1; j < rows.length; j += 1) {
        const a = rows[i];
        const b = rows[j];
        if (a.hari === b.hari && isTimeOverlap(a.jamMulai, a.jamSelesai, b.jamMulai, b.jamSelesai)) {
          return setError(`"${a.mataKuliah.trim()}" bentrok dengan "${b.mataKuliah.trim()}" (${a.hari}).`);
        }
      }
    }
    if (conflicts.length > 0 && alasan.trim().length < 5) {
      return setError('Masukkan alasan perubahan minimal 5 karakter karena ada jadwal lab yang bentrok.');
    }

    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      const res = await saveMySchedules({
        schedules: rows.map((r) => ({
          mataKuliah: r.mataKuliah.trim(),
          hari: r.hari,
          jamMulai: r.jamMulai,
          jamSelesai: r.jamSelesai,
        })),
        alasan: alasan.trim(),
      });
      if (!res.ok) {
        if (res.code === 'CONFLICT_REASON_REQUIRED' && Array.isArray(res.details)) {
          setConflicts(res.details);
        }
        return setError(res.error);
      }
      onClose();
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const lastUpdatedLabel = mySchedulesMeta?.updatedAt
    ? new Date(mySchedulesMeta.updatedAt).toLocaleString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  return (
    <>
    <Modal open={open} onClose={saving ? () => {} : onClose} title="Jadwal Kuliah Saya" size="xl">
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-[var(--ink-primary)]">
                Mata Kuliah ({rows.length}/30)
              </p>
              {lastUpdatedLabel && (
                <p className="text-[11px] text-[var(--ink-muted)]">
                  Diperbarui {lastUpdatedLabel}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <label
                htmlFor="mys-scan-krs"
                className={`btn-outline cursor-pointer ${
                  saving || scanningKrs ? 'pointer-events-none opacity-60' : ''
                }`}
                title="Auto-isi jadwal dari file KRS (Gambar, PDF, atau Word .docx)"
              >
                <ScanText className="h-3.5 w-3.5" />
                {scanningKrs ? 'Memindai…' : 'Scan KRS'}
                <input
                  id="mys-scan-krs"
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,.pdf,.docx"
                  disabled={saving || scanningKrs}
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
                disabled={saving || rows.length >= 30}
                onClick={addRow}
                className="btn-action disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Tambah Matkul
              </button>
            </div>
          </div>

          {rows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)] px-4 py-6 text-center text-xs text-[var(--ink-secondary)]">
              Belum ada jadwal kuliah.
            </div>
          ) : (
            <div className="space-y-2">
              {rows.map((row, idx) => (
                <div
                  key={row.id}
                  className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-2.5 sm:grid-cols-[1fr_124px_228px_36px] sm:items-center"
                >
                  <div>
                    <input
                      type="text"
                      maxLength={80}
                      disabled={saving}
                      value={row.mataKuliah}
                      onChange={(e) => updateRow(row.id, 'mataKuliah', e.target.value)}
                      placeholder={`Nama mata kuliah #${idx + 1}`}
                      aria-label={`Mata kuliah baris ${idx + 1}`}
                      className="input-field bg-white"
                    />
                  </div>
                  <div>
                    <select
                      disabled={saving}
                      value={row.hari}
                      onChange={(e) => updateRow(row.id, 'hari', e.target.value)}
                      aria-label={`Hari baris ${idx + 1}`}
                      className="input-field bg-white px-2.5"
                    >
                      {HARI_OPTIONS.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="time"
                      disabled={saving}
                      value={row.jamMulai}
                      onChange={(e) => updateRow(row.id, 'jamMulai', e.target.value)}
                      aria-label={`Jam mulai baris ${idx + 1}`}
                      className="input-field tabular bg-white px-2.5"
                    />
                    <input
                      type="time"
                      disabled={saving}
                      value={row.jamSelesai}
                      onChange={(e) => updateRow(row.id, 'jamSelesai', e.target.value)}
                      aria-label={`Jam selesai baris ${idx + 1}`}
                      className="input-field tabular bg-white px-2.5"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={saving || (hasUnapprovedApp && rows.length <= 1)}
                      onClick={() => removeRow(row.id)}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--status-danger-fg)] transition hover:bg-[var(--status-danger-bg)] disabled:cursor-not-allowed disabled:opacity-35"
                      aria-label={`Hapus baris ${idx + 1}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {conflicts.length > 0 && (
          <div className="space-y-2.5 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] p-3.5 text-xs text-[var(--status-warn-fg)]">
            <div className="flex items-center gap-2 font-bold">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Bentrok dengan {conflicts.length} agenda lab</span>
            </div>
            <ul className="list-disc space-y-1 pl-5 text-[11px] leading-relaxed">
              {conflicts.map((c, i) => (
                <li key={`${c.type}-${i}`}>{c.detail}</li>
              ))}
            </ul>
            <p className="text-[11px] font-medium">
              Isi alasan di bawah untuk tetap menyimpan (dilaporkan ke Koordinator).
            </p>
          </div>
        )}

        <div>
          <label
            htmlFor="my-sched-reason"
            className="mb-1.5 block text-xs font-semibold text-[var(--ink-primary)]"
          >
            {conflicts.length > 0 ? 'Alasan Perubahan' : 'Catatan (Opsional)'}
          </label>
          <textarea
            id="my-sched-reason"
            rows={2}
            maxLength={200}
            disabled={saving}
            value={alasan}
            onChange={(e) => {
              setAlasan(e.target.value);
              if (error) setError('');
            }}
            placeholder={
              conflicts.length > 0
                ? 'Tulis alasan perubahan (min. 5 karakter)'
                : 'Mis. update KRS semester baru'
            }
            className="input-field resize-none"
          />
        </div>

        <div className="modal-footer">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="btn-outline w-full sm:w-auto"
          >
            Batal
          </button>
          <button type="submit" disabled={saving} className="btn-primary w-full sm:w-auto">
            {saving
              ? 'Menyimpan…'
              : conflicts.length > 0
              ? 'Tetap Simpan'
              : 'Simpan Jadwal'}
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
