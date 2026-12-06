import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Wallet, Clock, Users, RefreshCw, Download, Printer, AlertTriangle } from 'lucide-react';
import { DashboardLayout, LabLogo } from '../../components/Layout';
import { StatusBadge, Avatar, EmptyState } from '../../components/UI';
import { useApp, timeToMinutes, formatHours } from '../../context/AppContext';
import { escapeCsvCell, downloadCsvFile } from '../../utils/security';

function formatRupiah(num) {
  return new Intl.NumberFormat('id-ID').format(Math.round(num || 0));
}

export default function RekapHonorariumPage() {
  const {
    classes,
    selectedPeriod,
    selectedPeriodId,
    loading,
    pengesahan,
    tarifPerJam,
    pertemuanPerSemester,
    updateTarifHonorarium,
    showToast,
  } = useApp();

  const [tarifInput, setTarifInput] = useState(String(tarifPerJam));
  const [pertemuanInput, setPertemuanInput] = useState(String(pertemuanPerSemester));
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    setTarifInput(String(tarifPerJam));
    setPertemuanInput(String(pertemuanPerSemester));
  }, [tarifPerJam, pertemuanPerSemester, selectedPeriodId]);

  const isApproved = pengesahan.status === 'Disahkan';
  const isDirty =
    tarifInput.trim() !== String(tarifPerJam) ||
    pertemuanInput.trim() !== String(pertemuanPerSemester);

  const rekapList = useMemo(() => {
    const map = new Map();
    classes.forEach((cls) => {
      const diffMin = timeToMinutes(cls.jamSelesai) - timeToMinutes(cls.jamMulai);
      const menitPerSesi = Number.isFinite(diffMin) && diffMin > 0 ? diffMin : 0;
      const menitSemester = menitPerSesi * pertemuanPerSemester;
      (cls.asisten || []).forEach((a) => {
        if (!map.has(a.id)) {
          map.set(a.id, {
            id: a.id,
            nim: a.nim,
            nama: a.nama,
            kelasList: [],
            totalMenitSemester: 0,
          });
        }
        const entry = map.get(a.id);
        entry.kelasList.push(`${cls.mataKuliah} · ${cls.kelas}`);
        entry.totalMenitSemester += menitSemester;
      });
    });

    // Exact integer-minute arithmetic avoids IEEE-754 floating-point drift on 50/100/150-minute blocks
    return Array.from(map.values())
      .map((row) => ({
        ...row,
        totalJamSemester: row.totalMenitSemester / 60,
        totalHonor: Math.round((row.totalMenitSemester * tarifPerJam) / 60),
      }))
      .sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || ''), 'id-ID'));
  }, [classes, pertemuanPerSemester, tarifPerJam]);

  const grandTotalMenit = rekapList.reduce((s, r) => s + r.totalMenitSemester, 0);
  const grandTotalJam = grandTotalMenit / 60;
  const grandTotalHonor = rekapList.reduce((s, r) => s + r.totalHonor, 0);

  const handleRecalc = async (e) => {
    e.preventDefault();
    if (savingRef.current || saving || loading) return;
    const rawTarif = tarifInput.trim();
    const rawPert = pertemuanInput.trim();
    if (!/^\d+$/.test(rawTarif)) {
      return showToast('Nominal tarif harus berupa angka bulat positif.', 'error');
    }
    if (!/^\d+$/.test(rawPert)) {
      return showToast('Jumlah pertemuan harus antara 1 – 32.', 'error');
    }
    const numericTarif = Number(rawTarif);
    const numericPert = Number(rawPert);
    if (numericTarif < 1 || numericTarif > 10_000_000) {
      return showToast('Nominal tarif harus antara Rp 1 – Rp 10.000.000.', 'error');
    }
    if (numericPert < 1 || numericPert > 32) {
      return showToast('Jumlah pertemuan harus antara 1 – 32.', 'error');
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const res = await updateTarifHonorarium(numericTarif, numericPert);
      if (res?.ok) {
        setTarifInput(String(numericTarif));
        setPertemuanInput(String(numericPert));
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleExportCsv = () => {
    if (rekapList.length === 0 || loading) return;
    const headers = [
      'NIM',
      'Nama Asisten',
      'Kelas',
      'Jumlah Kelas',
      'Pertemuan',
      'Tarif / Jam (Rp)',
      'Total Jam',
      'Total Honorarium (Rp)',
    ];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...rekapList.map((r) =>
        [
          r.nim,
          r.nama,
          r.kelasList.join('; '),
          r.kelasList.length,
          pertemuanPerSemester,
          tarifPerJam,
          Number(r.totalJamSemester.toFixed(2)),
          r.totalHonor,
        ]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];
    const periodSlug = (selectedPeriod?.nama || 'rekrutaslab')
      .replace(/[^\w-]/g, '_')
      .slice(0, 48);
    downloadCsvFile(`rekap-honorarium-${periodSlug}.csv`, lines);
    showToast('CSV berhasil diunduh.');
  };

  return (
    <DashboardLayout
      role="kepala"
      title="Honorarium & Sertifikat"
      subtitle={`Periode ${selectedPeriod?.nama || '—'} · ${pertemuanPerSemester} pertemuan.`}
      headerRight={
        isApproved ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={rekapList.length === 0 || loading}
              onClick={() => window.print()}
              className="btn-outline"
            >
              <Printer className="h-4 w-4" />
              Cetak PDF
            </button>
            <button
              type="button"
              disabled={rekapList.length === 0 || loading}
              onClick={handleExportCsv}
              className="btn-primary"
            >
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
          <p className="text-base font-bold text-[var(--ink-primary)]">
            Laboratory of System Development
          </p>
          <p className="tabular text-xs text-[var(--ink-secondary)]">
            Rekap Beban Mengajar &amp; Honorarium · {selectedPeriod?.nama || '—'} · Disahkan{' '}
            {pengesahan.tanggal || '—'}
          </p>
        </div>
      </div>

      {!isApproved ? (
        <div
          role="alert"
          className="card flex flex-col items-start justify-between gap-4 border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] p-5 sm:flex-row sm:items-center sm:p-6"
        >
          <div className="flex items-start gap-3 sm:items-center">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-warn-fg)] sm:mt-0" />
            <div className="min-w-0">
              <p className="text-sm font-bold text-[var(--status-warn-fg)]">
                Jadwal belum disahkan
              </p>
              <p className="mt-0.5 text-xs text-[var(--status-warn-fg)]">
                Sahkan daftar asisten terlebih dahulu untuk menghitung honorarium.
              </p>
            </div>
          </div>
          <Link to="/kepala/pengesahan" className="btn-primary w-full sm:w-auto">
            Buka Pengesahan
          </Link>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Uniform KPI Row */}
          <section className="grid gap-3.5 sm:grid-cols-3">
            <div className="kpi-card">
              <span className="kpi-icon bg-[#EEF4FF] text-[#1D63ED]">
                <Wallet className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="kpi-label">Total Honorarium</p>
                <p className="kpi-value" title={`Rp ${formatRupiah(grandTotalHonor)}`}>
                  Rp {formatRupiah(grandTotalHonor)}
                </p>
              </div>
            </div>

            <div className="kpi-card">
              <span className="kpi-icon bg-[#E9F9EF] text-[#157347]">
                <Clock className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="kpi-label">Total Jam</p>
                <p className="kpi-value">{formatHours(grandTotalJam)} jam</p>
              </div>
            </div>

            <div className="kpi-card">
              <span className="kpi-icon bg-[#FEF6E0] text-[#9A5B06]">
                <Users className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="kpi-label">Asisten Aktif</p>
                <p className="kpi-value">{rekapList.length}</p>
              </div>
            </div>
          </section>

          <form
            onSubmit={handleRecalc}
            noValidate
            className="card space-y-2.5 p-4 print:hidden"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="grid flex-1 grid-cols-1 gap-3 sm:max-w-md sm:grid-cols-2">
                <div>
                  <label htmlFor="tarif-honor" className="mb-1.5 block text-xs font-semibold">
                    Tarif / Jam (Rp)
                  </label>
                  <input
                    id="tarif-honor"
                    type="text"
                    inputMode="numeric"
                    maxLength={10}
                    disabled={saving || loading}
                    value={tarifInput}
                    onChange={(e) => setTarifInput(e.target.value.replace(/[^\d]/g, ''))}
                    className="input-field tabular font-semibold"
                  />
                </div>
                <div>
                  <label htmlFor="pert-count" className="mb-1.5 block text-xs font-semibold">
                    Pertemuan
                  </label>
                  <input
                    id="pert-count"
                    type="number"
                    step={1}
                    min={1}
                    max={32}
                    disabled={saving || loading}
                    value={pertemuanInput}
                    onChange={(e) => setPertemuanInput(e.target.value)}
                    className="input-field tabular font-semibold"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={saving || loading}
                className="btn-soft w-full sm:w-auto"
              >
                <RefreshCw className="h-4 w-4" />
                {saving ? 'Menyimpan…' : 'Simpan & Hitung'}
              </button>
            </div>
            {isDirty && (
              <p className="text-[11px] font-medium text-[var(--status-warn-fg)]">
                Perubahan tarif/pertemuan belum disimpan — klik &ldquo;Simpan &amp; Hitung&rdquo;
                sebelum mengekspor CSV atau mencetak PDF.
              </p>
            )}
          </form>

          {rekapList.length === 0 ? (
            <EmptyState
              title="Belum ada data honorarium"
              description="Tidak ada asisten yang tercatat pada jadwal kelas."
            />
          ) : (
            <>
              {/* Desktop & Print Table */}
              <section className="card hidden overflow-x-auto lg:block print:block">
                <div className="min-w-[780px] print:min-w-0">
                  <div className="table-head grid grid-cols-[1.45fr_1.4fr_104px_148px_132px] items-center gap-3 px-6 py-3">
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
                        className="grid grid-cols-[1.45fr_1.4fr_104px_148px_132px] items-center gap-3 px-6 py-3.5 print:break-inside-avoid print:px-3"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="print:hidden">
                            <Avatar name={row.nama} tone="blue" />
                          </span>
                          <div className="min-w-0 leading-tight">
                            <p className="truncate text-[13px] font-semibold text-[var(--ink-primary)] print:whitespace-normal print:overflow-visible">
                              {row.nama}
                            </p>
                            <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                              {row.nim}
                            </p>
                          </div>
                        </div>
                        <div className="min-w-0 space-y-0.5 text-xs text-[var(--ink-secondary)]">
                          {row.kelasList.map((k) => (
                            <p key={k} className="truncate print:whitespace-normal print:overflow-visible">
                              {k}
                            </p>
                          ))}
                        </div>
                        <span className="tabular text-xs font-semibold text-[var(--ink-primary)]">
                          {formatHours(row.totalJamSemester)} jam
                        </span>
                        <span className="tabular text-right text-[13px] font-bold text-[var(--ink-primary)]">
                          Rp {formatRupiah(row.totalHonor)}
                        </span>
                        <div className="flex justify-end">
                          <StatusBadge status="Siap Sertifikat" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              {/* Mobile & Tablet Cards */}
              <section className="space-y-3 lg:hidden print:hidden">
                {rekapList.map((row) => (
                  <div key={row.id} className="card space-y-3 p-4 text-xs">
                    <div className="flex items-center gap-2.5">
                      <Avatar name={row.nama} tone="blue" size="sm" />
                      <div className="min-w-0 flex-1 leading-tight">
                        <p className="truncate text-sm font-bold text-[var(--ink-primary)]">
                          {row.nama}
                        </p>
                        <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                          {row.nim}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="min-w-0 break-words text-xs text-[var(--ink-secondary)]">
                        {row.kelasList.join(', ')}
                      </p>
                      <StatusBadge status="Siap Sertifikat" />
                    </div>
                    <div className="flex items-center justify-between border-t border-[var(--border-default)] pt-2.5">
                      <span className="tabular font-semibold text-[var(--ink-primary)]">
                        {formatHours(row.totalJamSemester)} jam
                      </span>
                      <span className="tabular text-sm font-bold text-[var(--accent-primary)]">
                        Rp {formatRupiah(row.totalHonor)}
                      </span>
                    </div>
                  </div>
                ))}
              </section>
            </>
          )}
        </div>
      )}
    </DashboardLayout>
  );
}
