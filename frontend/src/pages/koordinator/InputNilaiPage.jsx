import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  if (
    w === '' ||
    w === null ||
    w === undefined ||
    l === '' ||
    l === null ||
    l === undefined ||
    tb === '' ||
    tb === null ||
    tb === undefined
  ) {
    return null;
  }
  const n1 = Number(w);
  const n2 = Number(l);
  const n3 = Number(tb);
  if (![n1, n2, n3].every(Number.isFinite)) return null;
  if (n1 < 0 || n1 > 100 || n2 < 0 || n2 > 100 || n3 < 0 || n3 > 100) return null;
  return Math.round((n1 + n2 + n3) / 3);
}

export default function InputNilaiPage() {
  const {
    applicants,
    selectedPeriod,
    selectedPeriodId,
    loading,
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
  const [demoteTarget, setDemoteTarget] = useState(null); // { app, nextStatus }
  const [busyToolbar, setBusyToolbar] = useState(false);

  // Local draft map `${appId}:${field}` -> string so typing stays responsive & audit log isn't spammed
  const [drafts, setDrafts] = useState({});
  const draftSeqRef = useRef(new Map());
  const inFlightRef = useRef(new Set());

  useEffect(() => {
    setDrafts({});
    setQuery('');
    setStatusFilter('Semua');
    setConfirmAnnounce(false);
    setDemoteTarget(null);
    draftSeqRef.current.clear();
  }, [selectedPeriodId]);

  const isLocked = pengesahan.status === 'Disahkan';

  const getScoreValue = (a, field) => {
    const key = `${a.id}:${field}`;
    return key in drafts ? drafts[key] : a[field] ?? '';
  };

  const handleDraftChange = (appId, field, raw) => {
    const key = `${appId}:${field}`;
    draftSeqRef.current.set(key, (draftSeqRef.current.get(key) || 0) + 1);
    if (raw === '') {
      setDrafts((prev) => ({ ...prev, [key]: '' }));
      return;
    }
    if (!/^\d{0,3}$/.test(raw)) return;
    // Allow natural multi-digit editing without mid-keystroke jump to 100; clamp safely on blur/flush
    setDrafts((prev) => ({ ...prev, [key]: raw }));
  };

  const trackInFlight = (promise) => {
    inFlightRef.current.add(promise);
    promise.finally(() => {
      inFlightRef.current.delete(promise);
    });
    return promise;
  };

  const commitDraft = async (app, field) => {
    const key = `${app.id}:${field}`;
    if (!(key in drafts)) return;
    const rawVal = drafts[key];
    const seq = draftSeqRef.current.get(key) || 0;
    const parsed = parseScore(rawVal);

    if (parsed === null || parsed === (app[field] ?? '')) {
      setDrafts((prev) => {
        if ((draftSeqRef.current.get(key) || 0) !== seq) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return;
    }

    // Keep clamped value visible while PATCH is in flight so UI never flashes stale score
    setDrafts((prev) =>
      (draftSeqRef.current.get(key) || 0) === seq ? { ...prev, [key]: String(parsed) } : prev
    );
    const req = trackInFlight(updateApplicantGrade(app.id, field, parsed));
    await req;
    setDrafts((prev) => {
      if ((draftSeqRef.current.get(key) || 0) !== seq) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const flushAllDrafts = async () => {
    const entries = Object.entries(drafts);
    const grouped = new Map();
    const seqSnapshot = new Map();

    entries.forEach(([key, raw]) => {
      const [appId, field] = key.split(':');
      const parsed = parseScore(raw);
      seqSnapshot.set(key, draftSeqRef.current.get(key) || 0);
      if (parsed === null) return;
      const app = applicants.find((a) => a.id === appId);
      if (!app || parsed === (app[field] ?? '')) return;
      if (!grouped.has(appId)) grouped.set(appId, {});
      grouped.get(appId)[field] = parsed;
    });

    const tasks = [];
    for (const [appId, patch] of grouped.entries()) {
      tasks.push(trackInFlight(updateApplicantGrade(appId, patch)));
    }
    if (tasks.length > 0) await Promise.allSettled(tasks);
    if (inFlightRef.current.size > 0) {
      await Promise.allSettled(Array.from(inFlightRef.current));
    }

    setDrafts((prev) => {
      const next = { ...prev };
      seqSnapshot.forEach((seq, key) => {
        if ((draftSeqRef.current.get(key) || 0) === seq) {
          delete next[key];
        }
      });
      return next;
    });
  };

  const handleStatusChange = (app, nextStatus) => {
    if (loading || busyToolbar || isLocked) return;
    if (app.diumumkan && app.statusKelulusan === 'Lulus' && nextStatus !== 'Lulus') {
      setDemoteTarget({ app, nextStatus });
      return;
    }
    trackInFlight(updateApplicantGrade(app.id, 'statusKelulusan', nextStatus));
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
    if (filtered.length === 0 || busyToolbar || loading) return;
    setBusyToolbar(true);
    try {
      const snapshotDrafts = { ...drafts };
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
      const readScore = (a, field) => {
        const key = `${a.id}:${field}`;
        if (key in snapshotDrafts) {
          const parsed = parseScore(snapshotDrafts[key]);
          return parsed === null ? '' : parsed;
        }
        return a[field] ?? '';
      };
      const lines = [
        headers.map(escapeCsvCell).join(','),
        ...filtered.map((a) => {
          const vw = readScore(a, 'nilaiWawancara');
          const vl = readScore(a, 'nilaiLatihan');
          const vtb = readScore(a, 'nilaiTB');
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
      const periodSlug = (selectedPeriod?.nama || 'rekrutaslab')
        .replace(/[^\w-]/g, '_')
        .slice(0, 48);
      downloadCsvFile(`rekap-nilai-${periodSlug}.csv`, lines);
      showToast('CSV rekap nilai diunduh.');
    } finally {
      setBusyToolbar(false);
    }
  };

  const readyList = applicants.filter(
    (a) =>
      a.statusBerkas === 'Terverifikasi' &&
      (a.statusKelulusan === 'Lulus' || a.statusKelulusan === 'Tidak Lulus')
  );
  const pendingAnnounceList = readyList.filter(
    (a) => !a.diumumkan || (a.lastAnnouncedStatus && a.lastAnnouncedStatus !== a.statusKelulusan)
  );
  const pendingAnnounceCount = pendingAnnounceList.length;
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
            <button
              type="button"
              disabled={busyToolbar || loading}
              onClick={handleExportCsv}
              className="btn-outline"
            >
              <Download className="h-4 w-4" />
              CSV
            </button>
          )}
          <button
            type="button"
            disabled={pendingAnnounceCount === 0 || isLocked || loading || busyToolbar}
            title={
              readyList.length === 0
                ? 'Tetapkan status Lulus/Tidak Lulus terlebih dahulu'
                : pendingAnnounceCount === 0
                ? 'Seluruh status peserta yang ditetapkan sudah diumumkan'
                : `Umumkan ${pendingAnnounceCount} perubahan status baru`
            }
            onClick={async () => {
              if (busyToolbar) return;
              setBusyToolbar(true);
              try {
                await flushAllDrafts();
                setConfirmAnnounce(true);
              } finally {
                setBusyToolbar(false);
              }
            }}
            className="btn-primary"
          >
            <Save className="h-4 w-4" />
            {pendingAnnounceCount > 0 && hasilDiumumkan
              ? `Umumkan (${pendingAnnounceCount})`
              : 'Umumkan Hasil'}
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
                              className={`input-field tabular mx-auto min-h-[36px] w-16 rounded-lg px-2 py-1 text-center text-xs font-semibold ${
                                val !== '' && Number(val) > 100
                                  ? 'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)]'
                                  : ''
                              }`}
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
                            disabled={disabled || loading || busyToolbar}
                            aria-label={`Kelulusan ${a.nama}`}
                            value={a.statusKelulusan ?? ''}
                            onChange={(e) => handleStatusChange(a, e.target.value)}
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
                            aria-label={`${f.label} ${a.nama}`}
                            value={f.val}
                            placeholder="—"
                            onChange={(e) => handleDraftChange(a.id, f.key, e.target.value)}
                            onBlur={() => commitDraft(a, f.key)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') e.currentTarget.blur();
                            }}
                            className={`input-field tabular min-h-[38px] rounded-lg px-2 py-1 text-center text-xs font-semibold ${
                              f.val !== '' && Number(f.val) > 100
                                ? 'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)]'
                                : ''
                            }`}
                          />
                        </div>
                      ))}
                    </div>

                    <select
                      disabled={disabled || loading || busyToolbar}
                      aria-label={`Kelulusan ${a.nama}`}
                      value={a.statusKelulusan ?? ''}
                      onChange={(e) => handleStatusChange(a, e.target.value)}
                      className={`focus-ring min-h-[38px] w-full rounded-xl border px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
                        a.statusKelulusan === 'Lulus'
                          ? 'border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]'
                          : a.statusKelulusan === 'Tidak Lulus'
                          ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]'
                          : 'border-[var(--border-default)] bg-white text-[var(--ink-secondary)]'
                      }`}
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
            ? `Publikasikan hasil untuk ${pendingAnnounceCount} peserta baru/diperbarui (total ${readyList.length} siap)? (${incompleteCount} peserta belum memiliki 3 komponen nilai lengkap.)`
            : `Publikasikan hasil seleksi untuk ${pendingAnnounceCount} peserta baru/diperbarui (total ${readyList.length} siap)?`
        }
        confirmLabel="Umumkan"
        tone="primary"
      />

      <ConfirmModal
        open={Boolean(demoteTarget)}
        onClose={() => setDemoteTarget(null)}
        onConfirm={async () => {
          const target = demoteTarget;
          if (target) {
            await trackInFlight(
              updateApplicantGrade(target.app.id, 'statusKelulusan', target.nextStatus)
            );
          }
          setDemoteTarget(null);
        }}
        title="Ubah Status Peserta Lulus"
        message={`"${demoteTarget?.app?.nama || ''}" sudah diumumkan Lulus. Mengubah status ke "${demoteTarget?.nextStatus || 'Belum ditetapkan'}" akan mereset status pengumuman peserta ini dan menghapus seluruh jadwal mengajar yang telah dipilihnya pada periode ini.`}
        confirmLabel="Ya, Ubah Status"
      />
    </DashboardLayout>
  );
}
