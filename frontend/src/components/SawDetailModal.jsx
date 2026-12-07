import React, { useEffect, useState } from 'react';
import { Modal, StatusBadge } from './UI';
import { formatRawScore, formatSawScore } from '../utils/saw';

const TABS = [
  { id: 'rank', label: 'Peringkat' },
  { id: 'matrix', label: 'Matriks Nilai (X)' },
  { id: 'norm', label: 'Normalisasi (R)' },
];

export default function SawDetailModal({ open, onClose, saw, periodName = '' }) {
  const [tab, setTab] = useState('rank');

  useEffect(() => {
    if (open) setTab('rank');
  }, [open]);

  const criteria = saw?.criteria || [];
  const rankedRows = saw?.rankedRows || [];
  const extremumByCriterion = saw?.extremumByCriterion || {};
  const incompleteCount = saw?.incompleteVerifiedCount || 0;
  const hasZeroCost = Boolean(saw?.hasZeroCost);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={periodName ? `Detail SAW · ${periodName}` : 'Detail Perhitungan SAW'}
      size="xl"
    >
      <div className="space-y-4">
        {/* Segmented tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Tahapan perhitungan SAW"
            className="inline-flex rounded-xl bg-[var(--bg-subtle)] p-1"
          >
            {TABS.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(t.id)}
                  className={`focus-ring rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-white text-[var(--ink-primary)] shadow-surface'
                      : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
          <span className="tabular text-[11px] text-[var(--ink-muted)]">
            {rankedRows.length} peserta terhitung · {criteria.length} kriteria (100%)
          </span>
        </div>

        {rankedRows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-default)] px-4 py-10 text-center text-xs text-[var(--ink-secondary)]">
            Belum ada peserta terverifikasi dengan nilai kriteria lengkap untuk dihitung.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[var(--border-default)] bg-white">
            {tab === 'rank' && (
              <table className="w-full min-w-[600px] border-collapse text-left text-xs">
                <thead className="table-head">
                  <tr>
                    <th className="sticky left-0 z-10 w-14 min-w-[56px] bg-[var(--bg-canvas)] px-3 py-2.5 text-center font-semibold">
                      Rank
                    </th>
                    <th className="sticky left-14 z-10 min-w-[150px] shadow-[inset_-1px_0_0_0_var(--border-default)] bg-[var(--bg-canvas)] px-3 py-2.5 font-semibold">
                      Peserta
                    </th>
                    {criteria.map((c) => (
                      <th key={c.id} className="whitespace-nowrap px-3 py-2.5 text-center font-semibold" title={c.nama}>
                        <div>{c.kode}</div>
                        <div className="tabular mt-0.5 text-[10px] font-medium normal-case text-[var(--ink-muted)]">
                          w = {(Number(c.bobot) / 100).toFixed(2)}
                        </div>
                      </th>
                    ))}
                    <th className="whitespace-nowrap px-3.5 py-2.5 text-center font-semibold">
                      Skor (V)
                    </th>
                    <th className="whitespace-nowrap px-4 py-2.5 text-right font-semibold">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)]">
                  {rankedRows.map((row) => (
                    <tr key={row.app.id} className="group hover:bg-[var(--bg-canvas)]">
                      <td className="tabular sticky left-0 z-10 w-14 min-w-[56px] bg-white px-3 py-2.5 text-center font-bold text-[var(--ink-primary)] group-hover:bg-[var(--bg-canvas)]">
                        #{row.rank}
                      </td>
                      <td className="sticky left-14 z-10 min-w-[150px] shadow-[inset_-1px_0_0_0_var(--border-default)] bg-white px-3 py-2.5 group-hover:bg-[var(--bg-canvas)]">
                        <p className="truncate font-semibold text-[var(--ink-primary)]">
                          {row.app.nama}
                        </p>
                        <p className="tabular text-[11px] text-[var(--ink-muted)]">{row.app.nim}</p>
                      </td>
                      {criteria.map((c) => (
                        <td
                          key={c.id}
                          className="tabular px-3 py-2.5 text-center text-[var(--ink-secondary)]"
                        >
                          {formatSawScore(row.weighted[c.id], 4)}
                        </td>
                      ))}
                      <td className="px-4 py-2.5 text-center">
                        <span className="tabular inline-flex rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 font-bold text-[var(--accent-primary)]">
                          {formatSawScore(row.score, 4)}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {row.app.statusKelulusan ? (
                          <StatusBadge status={row.app.statusKelulusan} />
                        ) : (
                          <span className="text-[11px] text-[var(--ink-muted)]">Belum dipilih</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {tab === 'matrix' && (
              <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                <thead className="table-head">
                  <tr>
                    <th className="sticky left-0 z-10 min-w-[160px] shadow-[inset_-1px_0_0_0_var(--border-default)] bg-[var(--bg-canvas)] px-4 py-2.5 font-semibold">
                      Peserta
                    </th>
                    {criteria.map((c) => (
                      <th
                        key={c.id}
                        title={`${c.kode} · ${c.nama}`}
                        className="min-w-[96px] px-3 py-2.5 text-center font-semibold"
                      >
                        <div className="mx-auto max-w-[104px] truncate">
                          {c.kode} · {c.nama}
                        </div>
                        <div className="mt-0.5 whitespace-nowrap text-[10px] font-medium normal-case text-[var(--ink-muted)]">
                          {c.tipe === 'cost' ? 'Cost' : 'Benefit'} · maks {formatRawScore(c.nilaiMaks)}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)]">
                  {rankedRows.map((row) => (
                    <tr key={row.app.id} className="group hover:bg-[var(--bg-canvas)]">
                      <td className="sticky left-0 z-10 min-w-[160px] shadow-[inset_-1px_0_0_0_var(--border-default)] bg-white px-4 py-2.5 group-hover:bg-[var(--bg-canvas)]">
                        <p className="truncate font-semibold text-[var(--ink-primary)]">
                          {row.app.nama}
                        </p>
                        <p className="tabular text-[11px] text-[var(--ink-muted)]">{row.app.nim}</p>
                      </td>
                      {criteria.map((c) => (
                        <td
                          key={c.id}
                          className="tabular px-3 py-2.5 text-center font-medium text-[var(--ink-primary)]"
                        >
                          {formatRawScore(row.raw[c.id])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-[var(--border-default)] bg-[var(--bg-canvas)]">
                  <tr>
                    <td className="sticky left-0 z-10 shadow-[inset_-1px_0_0_0_var(--border-default)] bg-[var(--bg-canvas)] px-4 py-2.5 font-semibold text-[var(--ink-secondary)]">
                      Pembagi (max / min)
                    </td>
                    {criteria.map((c) => {
                      const ext = extremumByCriterion[c.id];
                      return (
                        <td
                          key={c.id}
                          className="tabular px-3 py-2.5 text-center font-semibold text-[var(--ink-primary)]"
                        >
                          {ext?.tipe === 'cost' ? 'min ' : 'max '}
                          {formatRawScore(ext?.value)}
                        </td>
                      );
                    })}
                  </tr>
                </tfoot>
              </table>
            )}

            {tab === 'norm' && (
              <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                <thead className="table-head">
                  <tr>
                    <th className="sticky left-0 z-10 min-w-[160px] shadow-[inset_-1px_0_0_0_var(--border-default)] bg-[var(--bg-canvas)] px-4 py-2.5 font-semibold">
                      Peserta
                    </th>
                    {criteria.map((c) => (
                      <th
                        key={c.id}
                        className="min-w-[96px] px-3 py-2.5 text-center font-semibold"
                        title={`${c.kode} · ${c.nama}`}
                      >
                        <div className="mx-auto max-w-[104px] truncate">
                          {c.kode} · {c.nama}
                        </div>
                        <div className="mt-0.5 whitespace-nowrap text-[10px] font-medium normal-case text-[var(--ink-muted)]">
                          {c.tipe === 'cost' ? 'min / x' : 'x / max'}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)]">
                  {rankedRows.map((row) => (
                    <tr key={row.app.id} className="group hover:bg-[var(--bg-canvas)]">
                      <td className="sticky left-0 z-10 min-w-[160px] shadow-[inset_-1px_0_0_0_var(--border-default)] bg-white px-4 py-2.5 group-hover:bg-[var(--bg-canvas)]">
                        <p className="truncate font-semibold text-[var(--ink-primary)]">
                          {row.app.nama}
                        </p>
                        <p className="tabular text-[11px] text-[var(--ink-muted)]">{row.app.nim}</p>
                      </td>
                      {criteria.map((c) => (
                        <td
                          key={c.id}
                          className="tabular px-3 py-2.5 text-center font-medium text-[var(--ink-primary)]"
                        >
                          {formatSawScore(row.normalized[c.id], 4)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-[var(--border-default)] bg-[var(--bg-canvas)]">
                  <tr>
                    <td className="sticky left-0 z-10 shadow-[inset_-1px_0_0_0_var(--border-default)] bg-[var(--bg-canvas)] px-4 py-2.5 font-semibold text-[var(--ink-secondary)]">
                      Bobot (w)
                    </td>
                    {criteria.map((c) => (
                      <td
                        key={c.id}
                        className="tabular px-3 py-2.5 text-center font-semibold text-[var(--ink-primary)]"
                      >
                        {(Number(c.bobot) / 100).toFixed(2)} ({c.bobot}%)
                      </td>
                    ))}
                  </tr>
                </tfoot>
              </table>
            )}
          </div>
        )}

        {/* Quiet 1-line legend & edge-case notes */}
        <div className="space-y-1 text-[11px] text-[var(--ink-muted)]">
          <p className="tabular">
            Rumus SAW · Benefit: r = x / max · Cost: r = min / x · V = Σ(w × r). Keputusan kelulusan tetap ditentukan Koordinator.
          </p>
          {incompleteCount > 0 && (
            <p>
              {incompleteCount} peserta terverifikasi belum masuk perhitungan karena nilai kriteria belum lengkap.
            </p>
          )}
          {hasZeroCost && (
            <p>
              Kriteria Cost dengan nilai minimum 0: nilai 0 diberi r = 1 dan nilai &gt; 0 diberi r = 0 untuk menghindari pembagian nol.
            </p>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" onClick={onClose} className="btn-outline w-full sm:w-auto">
            Tutup
          </button>
        </div>
      </div>
    </Modal>
  );
}
