import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Wallet, Clock, Users, RefreshCw, Download, Printer, AlertTriangle } from 'lucide-react';
import { DashboardLayout, LabLogo } from '../../components/Layout';
import { StatusBadge, Avatar } from '../../components/UI';
import { useApp, durationHours } from '../../context/AppContext';
import { escapeCsvCell } from '../../utils/security';

function formatRupiah(num) {
  return new Intl.NumberFormat('id-ID').format(Math.round(num || 0));
}

export default function RekapHonorariumPage() {
  const {
    classes,
    activePeriod,
    pengesahan,
    tarifPerJam,
    pertemuanPerSemester,
    updateTarifHonorarium,
    showToast,
  } = useApp();

  const [tarifInput, setTarifInput] = useState(String(tarifPerJam));
  const [pertemuanInput, setPertemuanInput] = useState(String(pertemuanPerSemester));

  useEffect(() => {
    setTarifInput(String(tarifPerJam));
    setPertemuanInput(String(pertemuanPerSemester));
  }, [tarifPerJam, pertemuanPerSemester]);

  const isApproved = pengesahan.status === 'Disahkan';

  const rekapList = useMemo(() => {
    const map = new Map();
    classes.forEach((cls) => {
      const jamSemester = durationHours(cls.jamMulai, cls.jamSelesai) * pertemuanPerSemester;
      cls.asisten.forEach((a) => {
        if (!map.has(a.id)) {
          map.set(a.id, {
            id: a.id,
            nim: a.nim,
            nama: a.nama,
            kelasList: [],
            totalJamSemester: 0,
          });
        }
        const entry = map.get(a.id);
        entry.kelasList.push(`${cls.mataKuliah} · ${cls.kelas}`);
        entry.totalJamSemester += jamSemester;
      });
    });

    return Array.from(map.values()).map((row) => ({
      ...row,
      totalHonor: row.totalJamSemester * tarifPerJam,
    }));
  }, [classes, pertemuanPerSemester, tarifPerJam]);

  const grandTotalJam = rekapList.reduce((s, r) => s + r.totalJamSemester, 0);
  const grandTotalHonor = rekapList.reduce((s, r) => s + r.totalHonor, 0);

  const handleRecalc = async (e) => {
    e.preventDefault();
    const numericTarif = Number(tarifInput.replace(/\D/g, ''));
    const numericPert = Number(pertemuanInput.replace(/\D/g, ''));
    if (!numericTarif || numericTarif <= 0 || numericTarif > 10_000_000) {
      return showToast('Nominal tarif tidak valid.', 'error');
    }
    if (!numericPert || numericPert < 1 || numericPert > 32) {
      return showToast('Jumlah pertemuan 1–32.', 'error');
    }
    await updateTarifHonorarium(numericTarif, numericPert);
  };

  const handleExportCsv = () => {
    const headers = ['NIM', 'Nama Asisten', 'Kelas', 'Jumlah Kelas', 'Total Jam', 'Total Honorarium (Rp)'];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...rekapList.map((r) =>
        [r.nim, r.nama, r.kelasList.join('; '), r.kelasList.length, r.totalJamSemester, r.totalHonor]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rekap-honorarium-${(activePeriod?.nama || 'rekrutaslab').replace(/[^\w-]/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('CSV berhasil diunduh.');
  };

  return (
    <DashboardLayout
      role="kepala"
      title="Honorarium & Sertifikat"
      subtitle={`Periode ${activePeriod?.nama || '—'} · ${pertemuanPerSemester} pertemuan.`}
      headerRight={
        isApproved ? (
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => window.print()} className="btn-outline text-xs">
              <Printer className="h-4 w-4" />
              Cetak PDF
            </button>
            <button type="button" onClick={handleExportCsv} className="btn-primary text-xs">
              <Download className="h-4 w-4" />
              CSV
            </button>
          </div>
        ) : null
      }
    >
      {/* Print-only Letterhead with Official Lab Logo */}
      <div className="mb-6 hidden items-center gap-3 border-b border-[var(--border-default)] pb-4 print:flex">
        <LabLogo className="h-10 w-10" />
        <div>
          <p className="font-display text-base font-bold">Laboratory of System Development</p>
          <p className="text-xs text-[var(--ink-secondary)]">
            Rekap Beban Mengajar &amp; Honorarium · {activePeriod?.nama} · Disahkan {pengesahan.tanggal}
          </p>
        </div>
      </div>

      {!isApproved ? (
        <div
          role="alert"
          className="card flex flex-col items-start justify-between gap-4 border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] p-6 sm:flex-row sm:items-center"
        >
          <div className="flex items-center gap-3">
            <AlertTriangle className="h-5 w-5 shrink-0 text-[var(--status-warn-fg)]" />
            <div>
              <p className="font-display text-sm font-bold text-[var(--status-warn-fg)]">
                Jadwal belum disahkan
              </p>
              <p className="text-xs text-[var(--status-warn-fg)]">
                Sahkan daftar asisten terlebih dahulu untuk menghitung honorarium.
              </p>
            </div>
          </div>
          <Link to="/kepala/pengesahan" className="btn-primary text-xs">
            Buka Pengesahan
          </Link>
        </div>
      ) : (
        <div className="space-y-5">
          <section className="grid gap-4 sm:grid-cols-3">
            <div className="card flex items-center gap-4 p-5">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EEF4FF] text-[#1D63ED]">
                <Wallet className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-medium text-[var(--ink-secondary)]">Total Honorarium</p>
                <p className="truncate font-display tabular text-xl font-extrabold sm:text-2xl">
                  Rp {formatRupiah(grandTotalHonor)}
                </p>
              </div>
            </div>

            <div className="card flex items-center gap-4 p-5">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#E9F9EF] text-[#157347]">
                <Clock className="h-5 w-5" />
              </span>
              <div>
                <p className="text-xs font-medium text-[var(--ink-secondary)]">Total Jam</p>
                <p className="font-display tabular text-2xl font-extrabold">{grandTotalJam} jam</p>
              </div>
            </div>

            <div className="card flex items-center gap-4 p-5">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#FEF6E0] text-[#9A5B06]">
                <Users className="h-5 w-5" />
              </span>
              <div>
                <p className="text-xs font-medium text-[var(--ink-secondary)]">Asisten Aktif</p>
                <p className="font-display tabular text-2xl font-extrabold">{rekapList.length}</p>
              </div>
            </div>
          </section>

          <form
            onSubmit={handleRecalc}
            className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-end sm:justify-between print:hidden"
          >
            <div className="grid flex-1 gap-3 sm:max-w-md sm:grid-cols-2">
              <div>
                <label htmlFor="tarif-honor" className="mb-1 block text-xs font-semibold">
                  Tarif / Jam (Rp)
                </label>
                <input
                  id="tarif-honor"
                  type="text"
                  inputMode="numeric"
                  value={tarifInput}
                  onChange={(e) => setTarifInput(e.target.value)}
                  className="input-field min-h-[40px] font-mono tabular font-bold"
                />
              </div>
              <div>
                <label htmlFor="pert-count" className="mb-1 block text-xs font-semibold">
                  Pertemuan
                </label>
                <input
                  id="pert-count"
                  type="number"
                  min={1}
                  max={32}
                  value={pertemuanInput}
                  onChange={(e) => setPertemuanInput(e.target.value)}
                  className="input-field min-h-[40px] font-mono tabular font-bold"
                />
              </div>
            </div>
            <button type="submit" className="btn-soft min-h-[40px] py-2 text-xs">
              <RefreshCw className="h-3.5 w-3.5" />
              Simpan &amp; Hitung
            </button>
          </form>

          <section className="card hidden overflow-hidden lg:block print:block">
            <div className="grid grid-cols-[1.4fr_1.4fr_110px_150px_140px] border-b border-[var(--border-default)] bg-[var(--bg-canvas)] px-6 py-3.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              <span>Asisten</span>
              <span>Kelas Diajar</span>
              <span>Beban</span>
              <span className="text-right">Honorarium</span>
              <span className="text-right">Sertifikat</span>
            </div>
            <div className="divide-y divide-[var(--border-default)]">
              {rekapList.map((row) => (
                <div
                  key={row.id}
                  className="grid grid-cols-[1.4fr_1.4fr_110px_150px_140px] items-center gap-3 px-6 py-4 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar name={row.nama} tone="blue" />
                    <div className="min-w-0">
                      <p className="truncate font-display font-bold">{row.nama}</p>
                      <p className="font-mono tabular text-xs text-[var(--ink-secondary)]">
                        {row.nim}
                      </p>
                    </div>
                  </div>
                  <div className="space-y-0.5 text-xs text-[var(--ink-secondary)]">
                    {row.kelasList.map((k) => (
                      <p key={k}>{k}</p>
                    ))}
                  </div>
                  <span className="font-mono tabular text-xs font-bold">
                    {row.totalJamSemester} jam
                  </span>
                  <span className="text-right font-mono tabular font-bold">
                    Rp {formatRupiah(row.totalHonor)}
                  </span>
                  <div className="text-right">
                    <StatusBadge status="Siap Sertifikat" />
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-3 lg:hidden print:hidden">
            {rekapList.map((row) => (
              <div key={row.id} className="card space-y-2.5 p-4 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <Avatar name={row.nama} tone="blue" size="sm" />
                    <div>
                      <p className="font-display text-sm font-bold">{row.nama}</p>
                      <p className="font-mono tabular text-[var(--ink-secondary)]">{row.nim}</p>
                    </div>
                  </div>
                  <StatusBadge status="Siap Sertifikat" />
                </div>
                <p className="text-[var(--ink-secondary)]">{row.kelasList.join(', ')}</p>
                <div className="flex items-center justify-between border-t border-[var(--border-default)] pt-2.5">
                  <span className="font-mono tabular font-semibold">{row.totalJamSemester} jam</span>
                  <span className="font-mono tabular text-sm font-bold text-[var(--accent-primary)]">
                    Rp {formatRupiah(row.totalHonor)}
                  </span>
                </div>
              </div>
            ))}
          </section>
        </div>
      )}
    </DashboardLayout>
  );
}
