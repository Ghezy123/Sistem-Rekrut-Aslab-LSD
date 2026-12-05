import React, { useEffect, useMemo, useState } from 'react';
import { Search, Save, Download, Lock } from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge, Avatar, EmptyState, ConfirmModal } from '../../components/UI';
import { useApp } from '../../context/AppContext';
import { escapeCsvCell, downloadCsvFile } from '../../utils/security';

function parseScore(raw) {
  if (raw === '' || raw === null || raw === undefined) return '';
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function calcFinalScore(w, l, tb) {
  if (w === '' || l === '' || tb === '') return null;
  const n1 = Number(w);
  const n2 = Number(l);
  const n3 = Number(tb);
  if (![n1, n2, n3].every(Number.isFinite)) return null;
  return Math.round((n1 + n2 + n3) / 3);
}

export default function InputNilaiPage() {
  const {
    applicants,
    selectedPeriod,
    selectedPeriodId,
    pengesahan,
    hasilDiumumkan,
    updateApplicantGrade,
    announceResults,
    showToast,
  } = useApp();

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('Semua');
  const [sortBy, setSortBy] = useState('nama');
  const [confirmAnnounce, setConfirmAnnounce] = useState(false);

  // Local draft map `${appId}:${field}` -> string so typing stays responsive & audit log isn't spammed per keystroke
  const [drafts, setDrafts] = useState({});

  useEffect(() => {
    setDrafts({});
  }, [selectedPeriodId]);

  const isLocked = pengesahan.status === 'Disahkan';

  const getScoreValue = (a, field) => {
    const key = `${a.id}:${field}`;
    return key in drafts ? drafts[key] : a[field] ?? '';
  };

  const handleDraftChange = (appId, field, raw) => {
    if (raw === '') {
      setDrafts((prev) => ({ ...prev, [`${appId}:${field}`]: '' }));
      return;
    }
    if (!/^\d{0,3}$/.test(raw)) return;
    const clamped = Math.min(100, Number(raw));
    setDrafts((prev) => ({ ...prev, [`${appId}:${field}`]: String(clamped) }));
  };

  const commitDraft = async (app, field) => {
    const key = `${app.id}:${field}`;
    if (!(key in drafts)) return;
    const parsed = parseScore(drafts[key]);
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    if (parsed === null || parsed === (app[field] ?? '')) return;
    await updateApplicantGrade(app.id, field, parsed);
  };

  const flushAllDrafts = async () => {
    const entries = Object.entries(drafts);
    if (entries.length === 0) return;
    const grouped = new Map();
    entries.forEach(([key, raw]) => {
      const [appId, field] = key.split(':');
      const parsed = parseScore(raw);
      if (parsed === null) return;
      const app = applicants.find((a) => a.id === appId);
      if (!app || parsed === (app[field] ?? '')) return;
      if (!grouped.has(appId)) grouped.set(appId, {});
      grouped.get(appId)[field] = parsed;
    });
    setDrafts({});
    for (const [appId, patch] of grouped.entries()) {
      await updateApplicantGrade(appId, patch);
    }
  };

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    const base = applicants.filter((a) => {
      const matchText = a.nama.toLowerCase().includes(q) || a.nim.toLowerCase().includes(q);
      const matchStatus = statusFilter === 'Semua' || a.statusBerkas === statusFilter;
      return matchText && matchStatus;
    });

    return [...base].sort((a, b) => {
      if (sortBy === 'nilai') {
        const fa = calcFinalScore(a.nilaiWawancara, a.nilaiLatihan, a.nilaiTB) ?? -1;
        const fb = calcFinalScore(b.nilaiWawancara, b.nilaiLatihan, b.nilaiTB) ?? -1;
        return fb - fa;
      }
      if (sortBy === 'nim') return a.nim.localeCompare(b.nim);
      return a.nama.localeCompare(b.nama);
    });
  }, [applicants, q, statusFilter, sortBy]);

  const handleExportCsv = async () => {
    if (filtered.length === 0) return;
    await flushAllDrafts();
    const headers = [
      'NIM',
      'Nama',
      'Status Berkas',
      'Wawancara',
      'Latihan',
      'Tugas Besar',
      'Nilai Akhir',
      'Kelulusan',
    ];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...filtered.map((a) => {
        const vw = getScoreValue(a, 'nilaiWawancara');
        const vl = getScoreValue(a, 'nilaiLatihan');
        const vtb = getScoreValue(a, 'nilaiTB');
        return [
          a.nim,
          a.nama,
          a.statusBerkas,
          vw,
          vl,
          vtb,
          calcFinalScore(vw, vl, vtb) ?? '',
          a.statusKelulusan || 'Belum ditetapkan',
        ]
          .map(escapeCsvCell)
          .join(',');
      }),
    ];
    const periodSlug = (selectedPeriod?.nama || 'rekrutaslab').replace(/[^\w-]/g, '_');
    downloadCsvFile(`rekap-nilai-${periodSlug}.csv`, lines);
    showToast('CSV rekap nilai diunduh.');
  };

  const readyList = applicants.filter(
    (a) =>
      a.statusBerkas === 'Terverifikasi' &&
      (a.statusKelulusan === 'Lulus' || a.statusKelulusan === 'Tidak Lulus')
  );
  const incompleteCount = readyList.filter(
    (a) => calcFinalScore(a.nilaiWawancara, a.nilaiLatihan, a.nilaiTB) === null
  ).length;

  return (
    <DashboardLayout
      role="koordinator"
      title="Rekap Nilai"
      subtitle={`${selectedPeriod?.nama ? `${selectedPeriod.nama} · ` : ''}Rata-rata Wawancara, Latihan & Tugas Besar (0–100).`}
      headerRight={
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={hasilDiumumkan ? 'Diumumkan' : 'Draf'} showDot />
          {filtered.length > 0 && (
            <button type="button" onClick={handleExportCsv} className="btn-outline">
              <Download className="h-4 w-4" />
              CSV
            </button>
          )}
          <button
            type="button"
            disabled={readyList.length === 0 || isLocked}
            onClick={async () => {
              await flushAllDrafts();
              setConfirmAnnounce(true);
            }}
            className="btn-primary"
          >
            <Save className="h-4 w-4" />
            Umumkan Hasil
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {isLocked && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-success-fg)]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>Penilaian terkunci karena jadwal penempatan sudah disahkan Kepala Lab.</span>
          </div>
        )}

        {/* Toolbar — strictly fits 360px mobile without horizontal overflow */}
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative w-full md:max-w-sm">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]" />
            <input
              type="search"
              aria-label="Cari mahasiswa"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari nama atau NIM..."
              className="input-field pl-10"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0">
            <select
              aria-label="Filter status berkas"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="input-field min-w-0 sm:w-40"
            >
              <option value="Semua">Semua Status</option>
              <option value="Terverifikasi">Terverifikasi</option>
              <option value="Menunggu Verifikasi">Menunggu</option>
              <option value="Tidak Lolos">Tidak Lolos</option>
            </select>
            <select
              aria-label="Urutkan"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="input-field min-w-0 sm:w-36"
            >
              <option value="nama">Urut: Nama</option>
              <option value="nim">Urut: NIM</option>
              <option value="nilai">Urut: Nilai</option>
            </select>
          </div>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            title={applicants.length === 0 ? 'Belum ada data penilaian' : 'Data tidak ditemukan'}
            description={
              applicants.length === 0
                ? 'Peserta yang lolos verifikasi berkas dapat dinilai di sini.'
                : 'Coba ubah filter atau kata kunci pencarian.'
            }
          />
        ) : (
          <>
            {/* Desktop Table */}
            <section className="card hidden overflow-x-auto lg:block">
              <table className="w-full min-w-[820px] text-left">
                <thead className="table-head">
                  <tr>
                    <th className="px-6 py-3 font-semibold">Mahasiswa</th>
                    <th className="px-3 py-3 font-semibold">Berkas</th>
                    <th className="px-2.5 py-3 text-center font-semibold">Wawancara</th>
                    <th className="px-2.5 py-3 text-center font-semibold">Latihan</th>
                    <th className="px-2.5 py-3 text-center font-semibold">Tugas Besar</th>
                    <th className="px-3 py-3 text-center font-semibold">Akhir</th>
                    <th className="px-6 py-3 text-right font-semibold">Kelulusan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)]">
                  {filtered.map((a) => {
                    const vw = getScoreValue(a, 'nilaiWawancara');
                    const vl = getScoreValue(a, 'nilaiLatihan');
                    const vtb = getScoreValue(a, 'nilaiTB');
                    const finalScore = calcFinalScore(vw, vl, vtb);
                    const disabled = isLocked || a.statusBerkas !== 'Terverifikasi';
                    return (
                      <tr key={a.id} className="transition hover:bg-[var(--bg-canvas)]">
                        <td className="px-6 py-3.5">
                          <div className="flex min-w-0 items-center gap-3">
                            <Avatar name={a.nama} tone="blue" />
                            <div className="min-w-0 leading-tight">
                              <p className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                                {a.nama}
                              </p>
                              <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                                {a.nim}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3.5">
                          <StatusBadge
                            status={
                              a.statusBerkas === 'Menunggu Verifikasi' ? 'Menunggu' : a.statusBerkas
                            }
                          />
                        </td>
                        {[
                          { field: 'nilaiWawancara', label: 'Wawancara', val: vw },
                          { field: 'nilaiLatihan', label: 'Latihan', val: vl },
                          { field: 'nilaiTB', label: 'Tugas Besar', val: vtb },
                        ].map(({ field, label, val }) => (
                          <td key={field} className="px-2.5 py-3.5 text-center">
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={3}
                              disabled={disabled}
                              aria-label={`${label} ${a.nama}`}
                              value={val}
                              placeholder="—"
                              onChange={(e) => handleDraftChange(a.id, field, e.target.value)}
                              onBlur={() => commitDraft(a, field)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') e.currentTarget.blur();
                              }}
                              className="input-field tabular mx-auto min-h-[36px] w-16 rounded-lg px-2 py-1 text-center text-xs font-semibold"
                            />
                          </td>
                        ))}
                        <td className="px-3 py-3.5 text-center">
                          <span className="tabular inline-flex min-h-[36px] min-w-[44px] items-center justify-center rounded-lg bg-[var(--accent-soft)] px-2.5 text-[13px] font-bold text-[var(--accent-primary)]">
                            {finalScore ?? '—'}
                          </span>
                        </td>
                        <td className="px-6 py-3.5 text-right">
                          <select
                            disabled={disabled}
                            aria-label={`Kelulusan ${a.nama}`}
                            value={a.statusKelulusan}
                            onChange={(e) =>
                              updateApplicantGrade(a.id, 'statusKelulusan', e.target.value)
                            }
                            className={`focus-ring min-h-[36px] w-32 rounded-lg border px-2.5 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
                              a.statusKelulusan === 'Lulus'
                                ? 'border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]'
                                : a.statusKelulusan === 'Tidak Lulus'
                                ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]'
                                : 'border-[var(--border-default)] bg-white text-[var(--ink-secondary)]'
                            }`}
                          >
                            <option value="">Pilih</option>
                            <option value="Lulus">Lulus</option>
                            <option value="Tidak Lulus">Tidak Lulus</option>
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>

            {/* Mobile & Tablet Cards */}
            <section className="space-y-3 lg:hidden">
              {filtered.map((a) => {
                const vw = getScoreValue(a, 'nilaiWawancara');
                const vl = getScoreValue(a, 'nilaiLatihan');
                const vtb = getScoreValue(a, 'nilaiTB');
                const finalScore = calcFinalScore(vw, vl, vtb);
                const disabled = isLocked || a.statusBerkas !== 'Terverifikasi';
                return (
                  <div key={a.id} className="card space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Avatar name={a.nama} tone="blue" size="sm" />
                        <div className="min-w-0 leading-tight">
                          <p className="truncate text-sm font-bold text-[var(--ink-primary)]">
                            {a.nama}
                          </p>
                          <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                            {a.nim}
                          </p>
                        </div>
                      </div>
                      <span className="tabular inline-flex min-w-[40px] shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-bold text-[var(--accent-primary)]">
                        {finalScore ?? '—'}
                      </span>
                    </div>

                    <StatusBadge
                      status={
                        a.statusBerkas === 'Menunggu Verifikasi' ? 'Menunggu' : a.statusBerkas
                      }
                    />

                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { key: 'nilaiWawancara', label: 'Wawancara', val: vw },
                        { key: 'nilaiLatihan', label: 'Latihan', val: vl },
                        { key: 'nilaiTB', label: 'Tugas Besar', val: vtb },
                      ].map((f) => (
                        <div key={f.key} className="min-w-0">
                          <label
                            htmlFor={`m-${a.id}-${f.key}`}
                            className="mb-1 block truncate text-[11px] font-semibold text-[var(--ink-secondary)]"
                          >
                            {f.label}
                          </label>
                          <input
                            id={`m-${a.id}-${f.key}`}
                            type="text"
                            inputMode="numeric"
                            maxLength={3}
                            disabled={disabled}
                            value={f.val}
                            placeholder="—"
                            onChange={(e) => handleDraftChange(a.id, f.key, e.target.value)}
                            onBlur={() => commitDraft(a, f.key)}
                            className="input-field tabular min-h-[38px] rounded-lg px-2 py-1 text-center text-xs font-semibold"
                          />
                        </div>
                      ))}
                    </div>

                    <select
                      disabled={disabled}
                      aria-label={`Kelulusan ${a.nama}`}
                      value={a.statusKelulusan}
                      onChange={(e) =>
                        updateApplicantGrade(a.id, 'statusKelulusan', e.target.value)
                      }
                      className="input-field min-h-[38px] text-xs font-semibold"
                    >
                      <option value="">Pilih status kelulusan</option>
                      <option value="Lulus">Lulus</option>
                      <option value="Tidak Lulus">Tidak Lulus</option>
                    </select>
                  </div>
                );
              })}
            </section>
          </>
        )}
      </div>

      <ConfirmModal
        open={confirmAnnounce}
        onClose={() => setConfirmAnnounce(false)}
        onConfirm={async () => {
          await announceResults();
          setConfirmAnnounce(false);
        }}
        title="Umumkan Hasil Seleksi"
        message={
          incompleteCount > 0
            ? `Publikasikan hasil untuk ${readyList.length} peserta? (${incompleteCount} peserta belum memiliki 3 komponen nilai lengkap.)`
            : `Publikasikan hasil seleksi untuk ${readyList.length} peserta yang sudah ditetapkan statusnya?`
        }
        confirmLabel="Umumkan"
        tone="primary"
      />
    </DashboardLayout>
  );
}
