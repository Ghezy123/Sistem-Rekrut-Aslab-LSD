import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, Lock, Plus, Trash2 } from 'lucide-react';
import { Modal } from './UI';
import { distributeEqualWeights, formatRawScore, MAX_CRITERIA } from '../utils/saw';

function createDraftRow(item = {}, keyPrefix = 'row') {
  return {
    key: item.id || `${keyPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    id: item.id || '',
    nama: item.nama || '',
    tipe: item.tipe === 'cost' ? 'cost' : 'benefit',
    bobot: item.bobot !== undefined && item.bobot !== null ? String(item.bobot) : '',
    nilaiMaks:
      item.nilaiMaks !== undefined && item.nilaiMaks !== null
        ? formatRawScore(item.nilaiMaks)
        : '100',
  };
}

export default function CriteriaModal({
  open,
  onClose,
  criteria = [],
  applicants = [],
  isLocked = false,
  onSave,
}) {
  const [rows, setRows] = useState([]);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    setErr('');
    setSaving(false);
    savingRef.current = false;
    setRows(
      Array.isArray(criteria) && criteria.length > 0
        ? criteria.map((c) => createDraftRow(c))
        : [createDraftRow({ nama: 'Wawancara', tipe: 'benefit', bobot: 100, nilaiMaks: 100 })]
    );
  }, [open, criteria]);

  const scoredCriterionIds = useMemo(() => {
    const set = new Set();
    (applicants || []).forEach((a) => {
      if (!a?.scores || typeof a.scores !== 'object') return;
      Object.entries(a.scores).forEach(([cid, val]) => {
        if (val !== '' && val !== null && val !== undefined) set.add(cid);
      });
    });
    return set;
  }, [applicants]);

  const removedScoredCount = useMemo(() => {
    const keptIds = new Set(rows.map((r) => r.id).filter(Boolean));
    let count = 0;
    (criteria || []).forEach((c) => {
      if (c.id && !keptIds.has(c.id) && scoredCriterionIds.has(c.id)) count += 1;
    });
    return count;
  }, [criteria, rows, scoredCriterionIds]);

  const totalBobot = useMemo(
    () =>
      rows.reduce((sum, r) => {
        const n = /^\d+$/.test(String(r.bobot).trim()) ? Number(r.bobot) : 0;
        return sum + n;
      }, 0),
    [rows]
  );

  const weightDiff = totalBobot - 100;
  const isWeightExact = totalBobot === 100;

  const updateRow = (key, field, value) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, [field]: value } : r)));
    if (err) setErr('');
  };

  const handleEqualize = () => {
    if (isLocked || saving || rows.length === 0) return;
    const weights = distributeEqualWeights(rows.length);
    setRows((prev) => prev.map((r, idx) => ({ ...r, bobot: String(weights[idx]) })));
    if (err) setErr('');
  };

  const handleAddRow = () => {
    if (isLocked || saving || rows.length >= MAX_CRITERIA) return;
    const rem = Math.max(0, 100 - totalBobot);
    setRows((prev) => [
      ...prev,
      createDraftRow({ nama: '', tipe: 'benefit', bobot: rem > 0 ? rem : '', nilaiMaks: 100 }),
    ]);
    if (err) setErr('');
  };

  const handleRemoveRow = (key) => {
    if (isLocked || saving || rows.length <= 1) return;
    setRows((prev) => prev.filter((r) => r.key !== key));
    if (err) setErr('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isLocked || savingRef.current || saving) return;

    const seen = new Set();
    const payload = [];
    let sum = 0;

    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      const nama = r.nama.trim();
      if (!nama) {
        setErr(`Nama kriteria C${i + 1} wajib diisi.`);
        return;
      }
      if (nama.length > 50) {
        setErr(`Nama kriteria C${i + 1} maksimal 50 karakter.`);
        return;
      }
      const lower = nama.toLowerCase();
      if (seen.has(lower)) {
        setErr(`Nama kriteria "${nama}" tidak boleh duplikat.`);
        return;
      }
      seen.add(lower);

      const rawBobot = String(r.bobot).trim();
      if (!/^\d+$/.test(rawBobot)) {
        setErr(`Bobot "${nama}" harus bilangan bulat 1–100.`);
        return;
      }
      const bobot = Number(rawBobot);
      if (bobot < 1 || bobot > 100) {
        setErr(`Bobot "${nama}" harus antara 1 hingga 100.`);
        return;
      }
      sum += bobot;

      const rawMax = String(r.nilaiMaks).trim().replace(',', '.');
      const maxNum = rawMax === '' ? 100 : Number(rawMax);
      if (!Number.isFinite(maxNum) || maxNum <= 0 || maxNum > 100000) {
        setErr(`Nilai maks. "${nama}" harus lebih dari 0 (maks. 100000).`);
        return;
      }

      payload.push({
        ...(r.id ? { id: r.id } : {}),
        nama,
        tipe: r.tipe === 'cost' ? 'cost' : 'benefit',
        bobot,
        nilaiMaks: Math.round(maxNum * 100) / 100,
      });
    }

    if (sum !== 100) {
      setErr(`Total bobot harus tepat 100% (saat ini ${sum}%).`);
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setErr('');
    try {
      const res = await onSave(payload);
      if (res?.ok) {
        onClose();
      } else {
        setErr(res?.error || 'Gagal menyimpan kriteria.');
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title={isLocked ? 'Kriteria Penilaian (SAW)' : 'Atur Kriteria & Bobot (SAW)'}
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {/* Top weight summary bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-[var(--ink-secondary)]">Total bobot</span>
            <span
              className={`tabular inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                isWeightExact
                  ? 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]'
                  : 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]'
              }`}
            >
              {totalBobot}%
              {!isWeightExact &&
                (weightDiff < 0 ? ` · kurang ${Math.abs(weightDiff)}%` : ` · lebih ${weightDiff}%`)}
            </span>
          </div>
          {isLocked ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--status-success-fg)]">
              <Lock className="h-3 w-3" />
              Terkunci
            </span>
          ) : (
            <button
              type="button"
              disabled={saving || rows.length === 0}
              onClick={handleEqualize}
              className="focus-ring rounded-lg px-2 py-1 text-[11px] font-semibold text-[var(--accent-primary)] transition hover:bg-[var(--accent-soft)] disabled:opacity-45"
            >
              Bagi rata
            </button>
          )}
        </div>

        {err && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-medium text-[var(--status-danger-fg)]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words">{err}</span>
          </div>
        )}

        {!isLocked && removedScoredCount > 0 && (
          <div className="flex items-start gap-2 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3.5 py-2.5 text-xs text-[var(--status-warn-fg)]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {removedScoredCount} kriteria yang dihapus sudah memiliki nilai. Nilai terkait akan ikut terhapus saat disimpan.
            </span>
          </div>
        )}

        {/* Column labels (desktop) */}
        <div
          className={`hidden items-center gap-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--ink-muted)] sm:grid ${
            isLocked
              ? 'sm:grid-cols-[44px_1fr_104px_82px_78px]'
              : 'sm:grid-cols-[44px_1fr_104px_82px_78px_36px]'
          }`}
        >
          <span>Kode</span>
          <span>Kriteria</span>
          <span>Tipe</span>
          <span className="text-center">Bobot %</span>
          <span className="text-center">Maks.</span>
          {!isLocked && <span />}
        </div>

        {/* Rows */}
        <div className="max-h-80 space-y-2.5 overflow-y-auto pr-0.5">
          {rows.map((r, idx) => {
            const code = `C${idx + 1}`;
            return (
              <div
                key={r.key}
                className={`rounded-xl border border-[var(--border-default)] bg-white p-2.5 sm:grid sm:items-center sm:gap-2 sm:border-0 sm:bg-transparent sm:p-0 ${
                  isLocked
                    ? 'sm:grid-cols-[44px_1fr_104px_82px_78px]'
                    : 'sm:grid-cols-[44px_1fr_104px_82px_78px_36px]'
                }`}
              >
                {/* Mobile header row */}
                <div className="mb-2 flex items-center justify-between gap-2 sm:mb-0 sm:block">
                  <span className="tabular inline-flex h-9 w-11 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-xs font-bold text-[var(--ink-secondary)]">
                    {code}
                  </span>
                  {!isLocked && (
                    <button
                      type="button"
                      disabled={saving || rows.length <= 1}
                      onClick={() => handleRemoveRow(r.key)}
                      className="btn-danger-outline w-9 px-0 sm:hidden"
                      aria-label={`Hapus kriteria ${r.nama || code}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <input
                  type="text"
                  maxLength={50}
                  disabled={isLocked || saving}
                  aria-label={`Nama kriteria ${code}`}
                  value={r.nama}
                  onChange={(e) => updateRow(r.key, 'nama', e.target.value)}
                  placeholder="Contoh: Microteaching, IPK"
                  className="input-field min-h-[38px] rounded-lg px-3 py-1.5 text-xs"
                  required
                />

                <div className="mt-2 grid grid-cols-3 gap-2 sm:contents sm:mt-0">
                  <div>
                    <span className="mb-1 block text-[10px] font-semibold text-[var(--ink-muted)] sm:hidden">
                      Tipe
                    </span>
                    <select
                      disabled={isLocked || saving}
                      aria-label={`Tipe kriteria ${code}`}
                      value={r.tipe}
                      onChange={(e) => updateRow(r.key, 'tipe', e.target.value)}
                      className="input-field min-h-[38px] rounded-lg px-2 py-1.5 text-xs"
                    >
                      <option value="benefit">Benefit</option>
                      <option value="cost">Cost</option>
                    </select>
                  </div>

                  <div>
                    <span className="mb-1 block text-[10px] font-semibold text-[var(--ink-muted)] sm:hidden">
                      Bobot (%)
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={3}
                      disabled={isLocked || saving}
                      aria-label={`Bobot persen ${code}`}
                      value={r.bobot}
                      onChange={(e) => {
                        if (/^\d{0,3}$/.test(e.target.value)) {
                          updateRow(r.key, 'bobot', e.target.value);
                        }
                      }}
                      placeholder="0"
                      className="input-field tabular min-h-[38px] rounded-lg px-2 py-1.5 text-center text-xs font-semibold"
                    />
                  </div>

                  <div>
                    <span className="mb-1 block text-[10px] font-semibold text-[var(--ink-muted)] sm:hidden">
                      Maks.
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      maxLength={8}
                      disabled={isLocked || saving}
                      aria-label={`Nilai maksimum ${code}`}
                      value={r.nilaiMaks}
                      onChange={(e) => {
                        if (/^\d{0,6}([.,]\d{0,2})?$/.test(e.target.value)) {
                          updateRow(r.key, 'nilaiMaks', e.target.value);
                        }
                      }}
                      placeholder="100"
                      className="input-field tabular min-h-[38px] rounded-lg px-2 py-1.5 text-center text-xs"
                    />
                  </div>
                </div>

                {!isLocked && (
                  <button
                    type="button"
                    disabled={saving || rows.length <= 1}
                    onClick={() => handleRemoveRow(r.key)}
                    className="btn-danger-outline hidden w-9 px-0 sm:inline-flex"
                    title={rows.length <= 1 ? 'Minimal 1 kriteria' : `Hapus ${r.nama || code}`}
                    aria-label={`Hapus kriteria ${r.nama || code}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {!isLocked && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              disabled={saving || rows.length >= MAX_CRITERIA}
              onClick={handleAddRow}
              className="btn-action border-dashed text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            >
              <Plus className="h-3.5 w-3.5" />
              Tambah Kriteria
            </button>
            <span className="tabular text-[11px] text-[var(--ink-muted)]">
              {rows.length} / {MAX_CRITERIA} kriteria · Benefit = makin tinggi makin baik
            </span>
          </div>
        )}

        <div className="modal-footer">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="btn-outline w-full sm:w-auto"
          >
            {isLocked ? 'Tutup' : 'Batal'}
          </button>
          {!isLocked && (
            <button
              type="submit"
              disabled={saving || !isWeightExact}
              className="btn-primary w-full sm:w-auto"
            >
              {saving ? 'Menyimpan…' : 'Simpan'}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
