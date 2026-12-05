import React, { useMemo, useState } from 'react';
import { Search, Save, Download } from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge, Avatar, EmptyState, ConfirmModal } from '../../components/UI';
import { useApp } from '../../context/AppContext';
import { escapeCsvCell } from '../../utils/security';

function calcFinalScore(w, l, tb) {
  if (w === '' || l === '' || tb === '') return null;
  const n1 = Number(w);
  const n2 = Number(l);
  const n3 = Number(tb);
  if ([n1, n2, n3].some(Number.isNaN)) return null;
  return Math.round((n1 + n2 + n3) / 3);
}

export default function InputNilaiPage() {
  const { applicants, hasilDiumumkan, updateApplicantGrade, announceResults, showToast } = useApp();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('Semua');
  const [sortBy, setSortBy] = useState('nama');
  const [confirmAnnounce, setConfirmAnnounce] = useState(false);

  const filtered = useMemo(() => {
    const base = applicants.filter((a) => {
      const matchText =
        a.nama.toLowerCase().includes(query.toLowerCase()) ||
        a.nim.toLowerCase().includes(query.toLowerCase());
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
  }, [applicants, query, statusFilter, sortBy]);

  const handleScoreInput = (id, field, raw) => {
    if (raw === '') return updateApplicantGrade(id, field, '');
    const clamped = Math.max(0, Math.min(100, Number(raw)));
    updateApplicantGrade(id, field, clamped);
  };

  const handleExportCsv = () => {
    if (filtered.length === 0) return;
    const headers = ['NIM', 'Nama', 'Status Berkas', 'Wawancara', 'Latihan', 'Tugas Besar', 'Nilai Akhir', 'Kelulusan'];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...filtered.map((a) =>
        [
          a.nim,
          a.nama,
          a.statusBerkas,
          a.nilaiWawancara ?? '',
          a.nilaiLatihan ?? '',
          a.nilaiTB ?? '',
          calcFinalScore(a.nilaiWawancara, a.nilaiLatihan, a.nilaiTB) ?? '',
          a.statusKelulusan || 'Belum ditetapkan',
        ]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'rekap-nilai-rekrutaslab.csv';
    link.click();
    URL.revokeObjectURL(url);
    showToast('CSV rekap nilai diunduh.');
  };

  const readyCount = applicants.filter(
    (a) => a.statusBerkas === 'Terverifikasi' && (a.statusKelulusan === 'Lulus' || a.statusKelulusan === 'Tidak Lulus')
  ).length;

  return (
    <DashboardLayout
      role="koordinator"
      title="Rekap Nilai"
      subtitle="Rata-rata Wawancara, Latihan & Tugas Besar (0–100)."
      headerRight={
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={hasilDiumumkan ? 'Diumumkan' : 'Draf'} showDot />
          {filtered.length > 0 && (
            <button type="button" onClick={handleExportCsv} className="btn-outline text-xs">
              <Download className="h-4 w-4" />
              CSV
            </button>
          )}
          <button
            type="button"
            disabled={readyCount === 0}
            onClick={() => setConfirmAnnounce(true)}
            className="btn-primary text-xs"
          >
            <Save className="h-4 w-4" />
            Umumkan Hasil
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-sm">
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
          <div className="flex gap-2">
            <select
              aria-label="Filter status berkas"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="input-field w-44"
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
              className="input-field w-40"
            >
              <option value="nama">Urut: Nama</option>
              <option value="nim">Urut: NIM</option>
              <option value="nilai">Urut: Nilai</option>
            </select>
          </div>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            title="Belum ada data penilaian"
            description="Peserta yang lolos verifikasi berkas dapat dinilai di sini."
          />
        ) : (
          <>
            <section className="card hidden overflow-x-auto lg:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-default)] bg-[var(--bg-canvas)] text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                  <tr>
                    <th className="px-6 py-3.5">Mahasiswa</th>
                    <th className="px-4 py-3.5">Berkas</th>
                    <th className="px-3 py-3.5 text-center">Wawancara</th>
                    <th className="px-3 py-3.5 text-center">Latihan</th>
                    <th className="px-3 py-3.5 text-center">Tugas Besar</th>
                    <th className="px-3 py-3.5 text-center">Akhir</th>
                    <th className="px-6 py-3.5 text-right">Kelulusan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)]">
                  {filtered.map((a) => {
                    const finalScore = calcFinalScore(a.nilaiWawancara, a.nilaiLatihan, a.nilaiTB);
                    const disabled = a.statusBerkas !== 'Terverifikasi';
                    return (
                      <tr key={a.id} className="transition hover:bg-[var(--bg-canvas)]">
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-3">
                            <Avatar name={a.nama} tone="blue" />
                            <div>
                              <p className="font-display font-bold text-[var(--ink-primary)]">
                                {a.nama}
                              </p>
                              <p className="font-mono tabular text-xs text-[var(--ink-secondary)]">
                                {a.nim}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-4">
                          <StatusBadge
                            status={
                              a.statusBerkas === 'Menunggu Verifikasi' ? 'Menunggu' : a.statusBerkas
                            }
                          />
                        </td>
                        {[
                          { field: 'nilaiWawancara', label: 'Wawancara' },
                          { field: 'nilaiLatihan', label: 'Latihan' },
                          { field: 'nilaiTB', label: 'Tugas Besar' },
                        ].map(({ field, label }) => (
                          <td key={field} className="px-3 py-4 text-center">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              disabled={disabled}
                              aria-label={`${label} ${a.nama}`}
                              value={a[field]}
                              placeholder="—"
                              onChange={(e) => handleScoreInput(a.id, field, e.target.value)}
                              className="input-field mx-auto min-h-[38px] w-16 px-2 py-1.5 text-center font-mono tabular text-xs font-semibold"
                            />
                          </td>
                        ))}
                        <td className="px-3 py-4 text-center">
                          <span className="inline-flex min-w-[44px] items-center justify-center rounded-lg bg-[var(--accent-soft)] px-2.5 py-1.5 font-mono tabular text-sm font-bold text-[var(--accent-primary)]">
                            {finalScore ?? '—'}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right">
                          <select
                            disabled={disabled}
                            aria-label={`Kelulusan ${a.nama}`}
                            value={a.statusKelulusan}
                            onChange={(e) =>
                              updateApplicantGrade(a.id, 'statusKelulusan', e.target.value)
                            }
                            className={`focus-ring min-h-[38px] w-32 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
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

            <section className="space-y-3 lg:hidden">
              {filtered.map((a) => {
                const finalScore = calcFinalScore(a.nilaiWawancara, a.nilaiLatihan, a.nilaiTB);
                const disabled = a.statusBerkas !== 'Terverifikasi';
                return (
                  <div key={a.id} className="card space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <Avatar name={a.nama} tone="blue" size="sm" />
                        <div>
                          <p className="font-display text-sm font-bold">{a.nama}</p>
                          <p className="font-mono tabular text-xs text-[var(--ink-secondary)]">
                            {a.nim}
                          </p>
                        </div>
                      </div>
                      <span className="rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 font-mono tabular text-xs font-bold text-[var(--accent-primary)]">
                        {finalScore ?? '—'}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { key: 'nilaiWawancara', label: 'Wawancara' },
                        { key: 'nilaiLatihan', label: 'Latihan' },
                        { key: 'nilaiTB', label: 'TB' },
                      ].map((f) => (
                        <div key={f.key}>
                          <label className="mb-1 block text-[11px] font-medium text-[var(--ink-secondary)]">
                            {f.label}
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            disabled={disabled}
                            value={a[f.key]}
                            placeholder="—"
                            onChange={(e) => handleScoreInput(a.id, f.key, e.target.value)}
                            className="input-field min-h-[40px] px-2 py-1.5 text-center font-mono tabular text-xs"
                          />
                        </div>
                      ))}
                    </div>

                    <select
                      disabled={disabled}
                      value={a.statusKelulusan}
                      onChange={(e) =>
                        updateApplicantGrade(a.id, 'statusKelulusan', e.target.value)
                      }
                      className="input-field min-h-[40px] text-xs font-semibold"
                    >
                      <option value="">Pilih status</option>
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
          setConfirmAnnounce(false);
          await announceResults();
        }}
        title="Umumkan Hasil Seleksi"
        message={`Publikasikan hasil seleksi untuk ${readyCount} peserta yang sudah ditetapkan statusnya?`}
        confirmLabel="Umumkan"
      />
    </DashboardLayout>
  );
}
