import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, Download, Printer, AlertTriangle } from 'lucide-react';
import { DashboardLayout, LabLogo } from '../../components/Layout';
import { StatusBadge, Avatar, EmptyState, StatTile } from '../../components/UI';
import { useApp, timeToMinutes, formatHours } from '../../context/AppContext';
import { escapeCsvCell, downloadCsvFile, formatShortDateId } from '../../utils/security';

function formatRupiah(num) {
  return new Intl.NumberFormat('id-ID').format(Math.round(num || 0));
}

export default function RekapHonorariumPage() {
  const {
    classes,
    selectedSemester,
    selectedSemesterId,
    loading,
    pengesahan,
    tarifPerSks,
    updateTarifHonorarium,
    showToast,
  } = useApp();

  const [tarifInput, setTarifInput] = useState(String(tarifPerSks));
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    setTarifInput(String(tarifPerSks));
  }, [tarifPerSks, selectedSemesterId]);

  const isApproved = pengesahan.status === 'Disahkan';
  const isDirty = tarifInput.trim() !== String(tarifPerSks);

  const rekapList = useMemo(() => {
    const map = new Map();
    classes.forEach((cls) => {
      const diffMin = timeToMinutes(cls.jamSelesai) - timeToMinutes(cls.jamMulai);
      const menitPerSesi = Number.isFinite(diffMin) && diffMin > 0 ? diffMin : 0;
      const clsSks = Math.max(1, Number(cls.sks) || 2);
      const groupKey = `${String(cls.mataKuliah || '').trim().toLowerCase()}||${String(
        cls.kelas || ''
      )
        .trim()
        .toLowerCase()}`;
      const groupLabel = `${cls.mataKuliah} · ${cls.kelas}`;
      const dateLabel = cls.tanggal ? formatShortDateId(cls.tanggal) : cls.hari;

      (cls.asisten || []).forEach((a) => {
        const effSks = a.sksAktual != null ? Math.max(1, Number(a.sksAktual) || clsSks) : clsSks;
        if (!map.has(a.id)) {
          map.set(a.id, {
            id: a.id,
            nim: a.nim,
            nama: a.nama,
            groupsMap: new Map(),
            totalPertemuan: 0,
            totalSks: 0,
            totalMenit: 0,
          });
        }
        const entry = map.get(a.id);
        const grp = entry.groupsMap.get(groupKey) || {
          key: groupKey,
          label: groupLabel,
          count: 0,
          sks: 0,
          dates: [],
        };
        grp.count += 1;
        grp.sks += effSks;
        if (dateLabel) grp.dates.push(`${dateLabel} (${effSks} SKS)`);
        entry.groupsMap.set(groupKey, grp);
        entry.totalPertemuan += 1;
        entry.totalSks += effSks;
        entry.totalMenit += menitPerSesi;
      });
    });

    return Array.from(map.values())
      .map((row) => {
        const matkulGroups = Array.from(row.groupsMap.values());
        const summaryList = matkulGroups.map((g) =>
          g.count > 1 ? `${g.label} (${g.count}× · ${g.sks} SKS)` : `${g.label} (${g.sks} SKS)`
        );
        return {
          id: row.id,
          nim: row.nim,
          nama: row.nama,
          matkulGroups,
          summaryList,
          totalPertemuan: row.totalPertemuan,
          totalSks: row.totalSks,
          totalJam: row.totalMenit / 60,
          totalHonor: Math.round(row.totalSks * tarifPerSks),
        };
      })
      .sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || ''), 'id-ID'));
  }, [classes, tarifPerSks]);

  const grandTotalPertemuan = rekapList.reduce((s, r) => s + r.totalPertemuan, 0);
  const grandTotalSks = rekapList.reduce((s, r) => s + r.totalSks, 0);
  const grandTotalJam = rekapList.reduce((s, r) => s + r.totalJam, 0);
  const grandTotalHonor = rekapList.reduce((s, r) => s + r.totalHonor, 0);

  const handleRecalc = async (e) => {
    e.preventDefault();
    if (savingRef.current || saving || loading) return;
    const rawTarif = tarifInput.trim();
    if (!/^\d+$/.test(rawTarif)) {
      return showToast('Nominal tarif harus berupa angka bulat positif.', 'error');
    }
    const numericTarif = Number(rawTarif);
    if (numericTarif < 1 || numericTarif > 10_000_000) {
      return showToast('Nominal tarif harus antara Rp 1 – Rp 10.000.000.', 'error');
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const res = await updateTarifHonorarium(numericTarif);
      if (res?.ok) {
        setTarifInput(String(numericTarif));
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
      'Praktikum Diajar',
      'Pertemuan',
      'Total SKS',
      'Tarif / SKS (Rp)',
      'Total Honorarium (Rp)',
    ];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...rekapList.map((r) =>
        [
          r.nim,
          r.nama,
          r.summaryList.join('; '),
          r.totalPertemuan,
          r.totalSks,
          tarifPerSks,
          r.totalHonor,
        ]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];
    const semesterSlug = (selectedSemester?.nama || 'rekrutaslab')
      .replace(/[^\w-]/g, '_')
      .slice(0, 48);
    downloadCsvFile(`rekap-honorarium-${semesterSlug}.csv`, lines);
    showToast('CSV berhasil diunduh.');
  };

  return (
    <DashboardLayout
      role="kepala"
      title="Honorarium & Sertifikat"
      subtitle={selectedSemester?.nama ? `Semester ${selectedSemester.nama}` : undefined}
      switcherMode="semester"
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
            Rekap Honorarium Praktikum · Semester {selectedSemester?.nama || '—'} · Tarif Rp{' '}
            {formatRupiah(tarifPerSks)}/SKS · Disahkan {pengesahan.tanggal || '—'}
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
                Sahkan jadwal semester ini terlebih dahulu sebelum menghitung honorarium.
              </p>
            </div>
          </div>
          <Link to="/kepala/pengesahan" className="btn-primary w-full sm:w-auto">
            Buka Pengesahan
          </Link>
        </div>
      ) : (
        <div className="space-y-5">
          {/* KPI Row */}
          <section className="grid gap-3.5 sm:grid-cols-3">
            <StatTile
              label={'Total\nHonorarium'}
              value={`Rp ${formatRupiah(grandTotalHonor)}`}
              title={`Rp ${formatRupiah(grandTotalHonor)}`}
              icon="wallet"
              tone="blue"
              compactValue
            />
            <StatTile
              label={'Total\nSKS'}
              value={`${grandTotalSks} SKS`}
              title={`${grandTotalSks} SKS · ${grandTotalPertemuan} kehadiran · ${classes.length} sesi · ${formatHours(
                grandTotalJam
              )} jam`}
              icon="layers"
              tone="green"
              compactValue
            />
            <StatTile
              label={'Asisten\nAktif'}
              value={rekapList.length}
              icon="users"
              tone="amber"
            />
          </section>

          <form
            onSubmit={handleRecalc}
            noValidate
            className="card space-y-2.5 p-4 sm:p-5 print:hidden"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="w-full sm:max-w-xs">
                <label htmlFor="tarif-honor" className="mb-1.5 block text-xs font-semibold">
                  Tarif / SKS (Rp)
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
              <button
                type="submit"
                disabled={saving || loading}
                className="btn-soft w-full sm:w-auto"
              >
                <RefreshCw className="h-4 w-4" />
                {saving ? 'Menyimpan…' : 'Simpan & Hitung'}
              </button>
            </div>
            {isDirty ? (
              <p className="text-[11px] font-medium text-[var(--status-warn-fg)]">
                Belum disimpan — klik &ldquo;Simpan &amp; Hitung&rdquo; dulu.
              </p>
            ) : (
              <p className="text-[11px] text-[var(--ink-muted)]">
                Dihitung otomatis dari total SKS aktual praktikum yang dijaga setiap asisten (kegiatan OR tidak termasuk).
              </p>
            )}
          </form>

          {rekapList.length === 0 ? (
            <EmptyState
              title="Belum ada data honorarium"
              description="Tidak ada asisten yang tercatat pada jadwal praktikum."
            />
          ) : (
            <>
              {/* Desktop & Print Table */}
              <section className="card hidden overflow-x-auto lg:block print:block">
                <div className="min-w-[780px] print:min-w-0">
                  <div className="table-head grid grid-cols-[1.45fr_1.45fr_116px_144px_130px] items-center gap-3 px-6 py-3">
                    <span>Asisten</span>
                    <span>Praktikum Diajar</span>
                    <span>Beban</span>
                    <span className="text-right">Honorarium</span>
                    <span className="text-right">Sertifikat</span>
                  </div>
                  <div className="divide-y divide-[var(--border-default)]">
                    {rekapList.map((row) => (
                      <div
                        key={row.id}
                        className="grid grid-cols-[1.45fr_1.45fr_116px_144px_130px] items-center gap-3 px-6 py-3.5 print:break-inside-avoid print:px-3"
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
                          {row.matkulGroups.map((grp) => (
                            <p
                              key={`${row.id}-${grp.key}`}
                              title={grp.dates.length > 0 ? grp.dates.join(', ') : undefined}
                              className="truncate print:whitespace-normal print:overflow-visible"
                            >
                              {grp.label}{' '}
                              <span className="tabular text-[var(--ink-muted)]">
                                ({grp.count > 1 ? `${grp.count}× · ${grp.sks} SKS` : `${grp.sks} SKS`})
                              </span>
                            </p>
                          ))}
                        </div>
                        <div className="leading-tight">
                          <p className="tabular text-xs font-semibold text-[var(--ink-primary)]">
                            {row.totalSks} SKS
                          </p>
                          <p className="tabular mt-0.5 text-[11px] text-[var(--ink-muted)]">
                            {row.totalPertemuan} pertemuan
                          </p>
                        </div>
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
                        {row.summaryList.join(', ')}
                      </p>
                      <StatusBadge status="Siap Sertifikat" />
                    </div>
                    <div className="flex items-center justify-between border-t border-[var(--border-default)] pt-2.5">
                      <span className="tabular font-semibold text-[var(--ink-primary)]">
                        {row.totalSks} SKS · {row.totalPertemuan} pertemuan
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
