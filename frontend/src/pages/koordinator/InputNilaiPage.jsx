import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Save,
  Download,
  Lock,
  SlidersHorizontal,
  Calculator,
  ChevronDown,
  MessageSquare,
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge, Avatar, EmptyState, ConfirmModal, Modal } from '../../components/UI';
import CriteriaModal from '../../components/CriteriaModal';
import SawDetailModal from '../../components/SawDetailModal';
import { useApp } from '../../context/AppContext';
import { escapeCsvCell, downloadCsvFile } from '../../utils/security';
import {
  computeSaw,
  formatRawScore,
  formatSawScore,
  parseCriterionScore,
} from '../../utils/saw';

const DECIMAL_INPUT_RE = /^\d{0,6}([.,]\d{0,2})?$/;

function readCommittedScore(app, criterion) {
  const v = app?.scores?.[criterion.id];
  if (v === '' || v === null || v === undefined) return '';
  const num = Number(v);
  return Number.isFinite(num) ? num : '';
}

export default function InputNilaiPage() {
  const {
    applicants,
    criteria,
    periods,
    selectedPeriod,
    selectedPeriodId,
    loading,
    hasilDiumumkan,
    saveCriteria,
    updateApplicantGrade,
    announceResults,
    showToast,
  } = useApp();

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('Semua');
  const [sortBy, setSortBy] = useState('nama');
  const [criteriaModalOpen, setCriteriaModalOpen] = useState(false);
  const [sawDetailOpen, setSawDetailOpen] = useState(false);
  const [confirmAnnounce, setConfirmAnnounce] = useState(false);
  const [demoteTarget, setDemoteTarget] = useState(null); // { app, nextStatus }
  const [feedbackView, setFeedbackView] = useState(null);
  const [busyToolbar, setBusyToolbar] = useState(false);

  // Local draft map `${appId}:${criterionId}` -> string for lag-free decimal editing
  const [drafts, setDrafts] = useState({});
  const draftSeqRef = useRef(new Map());
  const inFlightRef = useRef(new Set());

  const criteriaKey = useMemo(
    () => (criteria || []).map((c) => `${c.id}:${c.nilaiMaks}`).join('|'),
    [criteria]
  );

  useEffect(() => {
    setDrafts({});
    setQuery('');
    setStatusFilter('Semua');
    setCriteriaModalOpen(false);
    setSawDetailOpen(false);
    setConfirmAnnounce(false);
    setDemoteTarget(null);
    draftSeqRef.current.clear();
  }, [selectedPeriodId]);

  useEffect(() => {
    // Drop drafts pointing to deleted criteria without discarding unrelated typing
    const validIds = new Set((criteria || []).map((c) => c.id));
    setDrafts((prev) => {
      let changed = false;
      const next = {};
      for (const [k, v] of Object.entries(prev)) {
        const cid = k.slice(k.indexOf(':') + 1);
        if (validIds.has(cid)) next[k] = v;
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [criteriaKey, criteria]);

  const isLocked = Boolean(selectedPeriod?.isFinalized);
  const criterionById = useMemo(
    () => new Map((criteria || []).map((c) => [c.id, c])),
    [criteria]
  );

  const getScoreDisplay = (app, criterion) => {
    const key = `${app.id}:${criterion.id}`;
    if (key in drafts) return drafts[key];
    const committed = readCommittedScore(app, criterion);
    return committed === '' ? '' : formatRawScore(committed);
  };

  const handleDraftChange = (appId, criterionId, raw) => {
    const key = `${appId}:${criterionId}`;
    draftSeqRef.current.set(key, (draftSeqRef.current.get(key) || 0) + 1);
    if (raw === '') {
      setDrafts((prev) => ({ ...prev, [key]: '' }));
      return;
    }
    if (!DECIMAL_INPUT_RE.test(raw)) return;
    setDrafts((prev) => ({ ...prev, [key]: raw }));
  };

  const trackInFlight = (promise) => {
    inFlightRef.current.add(promise);
    promise.finally(() => {
      inFlightRef.current.delete(promise);
    });
    return promise;
  };

  const commitDraft = async (app, criterion) => {
    const key = `${app.id}:${criterion.id}`;
    if (!(key in drafts)) return;
    const rawVal = drafts[key];
    const seq = draftSeqRef.current.get(key) || 0;
    const parsed = parseCriterionScore(rawVal, criterion.nilaiMaks);
    const committed = readCommittedScore(app, criterion);

    if (parsed === null || parsed === committed) {
      setDrafts((prev) => {
        if ((draftSeqRef.current.get(key) || 0) !== seq) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return;
    }

    setDrafts((prev) =>
      (draftSeqRef.current.get(key) || 0) === seq
        ? { ...prev, [key]: parsed === '' ? '' : formatRawScore(parsed) }
        : prev
    );
    await trackInFlight(updateApplicantGrade(app.id, { scores: { [criterion.id]: parsed } }));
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
      const sep = key.indexOf(':');
      if (sep <= 0) return;
      const appId = key.slice(0, sep);
      const cid = key.slice(sep + 1);
      const criterion = criterionById.get(cid);
      seqSnapshot.set(key, draftSeqRef.current.get(key) || 0);
      if (!criterion) return;
      const parsed = parseCriterionScore(raw, criterion.nilaiMaks);
      if (parsed === null) return;
      const app = applicants.find((a) => a.id === appId);
      if (!app || parsed === readCommittedScore(app, criterion)) return;
      if (!grouped.has(appId)) grouped.set(appId, {});
      grouped.get(appId)[cid] = parsed;
    });

    const tasks = [];
    for (const [appId, scoresPatch] of grouped.entries()) {
      tasks.push(trackInFlight(updateApplicantGrade(appId, { scores: scoresPatch })));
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

  // Live SAW reflects in-progress typing immediately; committed SAW stabilizes sort order mid-typing
  const sawLive = useMemo(
    () =>
      computeSaw(applicants, criteria, (app, c) => {
        const key = `${app.id}:${c.id}`;
        if (key in drafts) {
          const parsed = parseCriterionScore(drafts[key], c.nilaiMaks);
          return parsed === null ? '' : parsed;
        }
        return readCommittedScore(app, c);
      }),
    [applicants, criteria, drafts]
  );

  const sawCommitted = useMemo(
    () => computeSaw(applicants, criteria, readCommittedScore),
    [applicants, criteria]
  );

  const statusCounts = useMemo(() => {
    let verified = 0;
    let waiting = 0;
    let rejected = 0;
    for (const a of applicants) {
      if (a.statusBerkas === 'Terverifikasi') verified += 1;
      else if (a.statusBerkas === 'Menunggu Verifikasi') waiting += 1;
      else if (a.statusBerkas === 'Tidak Lolos') rejected += 1;
    }
    return { all: applicants.length, verified, waiting, rejected };
  }, [applicants]);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    const base = applicants.filter((a) => {
      const matchText = a.nama.toLowerCase().includes(q) || a.nim.toLowerCase().includes(q);
      const matchStatus = statusFilter === 'Semua' || a.statusBerkas === statusFilter;
      return matchText && matchStatus;
    });

    return [...base].sort((a, b) => {
      if (sortBy === 'peringkat') {
        const sa = sawCommitted.byAppId.get(a.id)?.score ?? -1;
        const sb = sawCommitted.byAppId.get(b.id)?.score ?? -1;
        if (Math.round(sb * 1_000_000) !== Math.round(sa * 1_000_000)) return sb - sa;
        return a.nama.localeCompare(b.nama, 'id');
      }
      if (sortBy === 'nim') return a.nim.localeCompare(b.nim);
      return a.nama.localeCompare(b.nama, 'id');
    });
  }, [applicants, q, statusFilter, sortBy, sawCommitted]);

  const handleOpenCriteria = async () => {
    if (busyToolbar || loading) return;
    if (Object.keys(drafts).length > 0) {
      setBusyToolbar(true);
      try {
        await flushAllDrafts();
      } finally {
        setBusyToolbar(false);
      }
    }
    setCriteriaModalOpen(true);
  };

  const handleOpenSawDetail = async () => {
    if (busyToolbar || loading) return;
    if (Object.keys(drafts).length > 0) {
      setBusyToolbar(true);
      try {
        await flushAllDrafts();
      } finally {
        setBusyToolbar(false);
      }
    }
    setSawDetailOpen(true);
  };

  const handleExportCsv = async () => {
    if (filtered.length === 0 || busyToolbar || loading) return;
    setBusyToolbar(true);
    try {
      const snapshotDrafts = { ...drafts };
      await flushAllDrafts();

      const readSnapshot = (app, c) => {
        const key = `${app.id}:${c.id}`;
        if (key in snapshotDrafts) {
          const parsed = parseCriterionScore(snapshotDrafts[key], c.nilaiMaks);
          return parsed === null ? '' : parsed;
        }
        return readCommittedScore(app, c);
      };
      const sawExport = computeSaw(applicants, criteria, readSnapshot);

      const headers = [
        'Peringkat',
        'NIM',
        'Nama',
        'Status Berkas',
        ...criteria.map(
          (c) => `${c.kode} ${c.nama} (${c.bobot}% ${c.tipe === 'cost' ? 'Cost' : 'Benefit'})`
        ),
        'Skor SAW',
        'Kelulusan',
      ];

      const lines = [
        headers.map(escapeCsvCell).join(','),
        ...filtered.map((a) => {
          const res = sawExport.byAppId.get(a.id);
          return [
            res?.rank ?? '',
            a.nim,
            a.nama,
            a.statusBerkas,
            ...criteria.map((c) => {
              const v = readSnapshot(a, c);
              return v === '' ? '' : v;
            }),
            res?.score !== null && res?.score !== undefined ? Number(res.score.toFixed(4)) : '',
            a.statusKelulusan || 'Belum ditetapkan',
          ]
            .map(escapeCsvCell)
            .join(',');
        }),
      ];

      const periodSlug = (selectedPeriod?.nama || 'rekrutaslab')
        .replace(/[^\w-]/g, '_')
        .slice(0, 48);
      downloadCsvFile(`rekap-nilai-saw-${periodSlug}.csv`, lines);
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
    (a) => !sawLive.byAppId.get(a.id)?.complete
  ).length;

  const isExceedingMax = (valStr, maxScore) => {
    if (valStr === '' || valStr === null || valStr === undefined) return false;
    const n = Number(String(valStr).replace(',', '.'));
    return Number.isFinite(n) && n > (Number(maxScore) || 100);
  };

  return (
    <DashboardLayout
      role="koordinator"
      title="Rekap Nilai"
      subtitle={
        periods.length > 1
          ? 'SPK SAW'
          : selectedPeriod?.nama
          ? `Periode ${selectedPeriod.nama} · SPK SAW`
          : undefined
      }
      headerRight={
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
            : hasilDiumumkan && pendingAnnounceCount === 0
            ? 'Diumumkan'
            : 'Umumkan Hasil'}
        </button>
      }
    >
      <div className="space-y-5">
        {isLocked && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-success-fg)]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>Penilaian terkunci — periode OR ini sudah selesai.</span>
          </div>
        )}

        {/* Toolbar — compact & calm */}
        <div className="flex flex-col gap-2.5 xl:flex-row xl:items-center xl:justify-between">
          <div className="relative w-full xl:max-w-xs">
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

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter status berkas"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="input-field min-w-[180px] flex-1 pr-8 sm:w-auto sm:flex-none"
            >
              <option value="Semua">Semua Status ({statusCounts.all})</option>
              <option value="Terverifikasi">Terverifikasi ({statusCounts.verified})</option>
              <option value="Menunggu Verifikasi">Menunggu ({statusCounts.waiting})</option>
              <option value="Tidak Lolos">Tidak Lolos ({statusCounts.rejected})</option>
            </select>

            <select
              aria-label="Urutkan"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="input-field min-w-[158px] flex-1 pr-8 sm:w-auto sm:flex-none"
            >
              <option value="nama">Urut: Nama</option>
              <option value="peringkat">Urut: Peringkat</option>
              <option value="nim">Urut: NIM</option>
            </select>

            <button
              type="button"
              disabled={!selectedPeriod || loading || busyToolbar}
              onClick={handleOpenCriteria}
              className="btn-outline"
              title={isLocked ? 'Lihat kriteria penilaian' : 'Atur kriteria & bobot SAW'}
            >
              <SlidersHorizontal className="h-4 w-4" />
              Kriteria
            </button>

            <button
              type="button"
              disabled={!selectedPeriod || criteria.length === 0 || loading || busyToolbar}
              onClick={handleOpenSawDetail}
              className="btn-outline"
              title="Lihat detail matriks & normalisasi SAW"
            >
              <Calculator className="h-4 w-4" />
              SAW
            </button>

            {filtered.length > 0 && (
              <button
                type="button"
                disabled={busyToolbar || loading}
                onClick={handleExportCsv}
                className="btn-outline w-10 px-0"
                title="Unduh CSV rekap nilai"
                aria-label="Unduh CSV rekap nilai"
              >
                <Download className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            title={applicants.length === 0 ? 'Belum ada data penilaian' : 'Data tidak ditemukan'}
            description={
              applicants.length === 0
                ? 'Belum ada peserta untuk dinilai.'
                : 'Coba ubah filter atau kata kunci pencarian.'
            }
          />
        ) : (
          <>
            {/* Desktop Table — sticky left column supports up to 10 dynamic SAW criteria */}
            <section className="card hidden overflow-hidden lg:block">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead className="table-head">
                    <tr>
                      <th
                        className={`sticky left-0 z-10 min-w-[184px] max-w-[220px] bg-[var(--bg-canvas)] py-3 pl-5 pr-3 font-semibold ${
                          criteria.length > 5 ? 'shadow-[inset_-1px_0_0_0_var(--border-default)]' : ''
                        }`}
                      >
                        Mahasiswa
                      </th>
                      <th className="whitespace-nowrap px-2.5 py-3 font-semibold">Berkas</th>
                      {criteria.map((c) => (
                        <th
                          key={c.id}
                          className="min-w-[76px] px-1.5 py-2.5 text-center font-semibold"
                          title={`${c.kode} · ${c.nama} (${c.tipe === 'cost' ? 'Cost' : 'Benefit'}, bobot ${c.bobot}%, maks. ${formatRawScore(c.nilaiMaks)})`}
                        >
                          <div className="mx-auto max-w-[84px] truncate">{c.nama}</div>
                          <div className="tabular mt-0.5 text-[10px] font-medium normal-case text-[var(--ink-muted)]">
                            {c.bobot}%
                          </div>
                        </th>
                      ))}
                      <th className="whitespace-nowrap px-2 py-3 text-center font-semibold">Skor</th>
                      <th className="w-12 whitespace-nowrap px-1.5 py-3 text-center font-semibold">
                        Rank
                      </th>
                      <th className="whitespace-nowrap py-3 pl-2.5 pr-5 text-right font-semibold">
                        Kelulusan
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-default)]">
                    {filtered.map((a) => {
                      const sawRow = sawLive.byAppId.get(a.id);
                      const disabled = isLocked || a.statusBerkas !== 'Terverifikasi';
                      const hasScore = sawRow?.score !== null && sawRow?.score !== undefined;
                      return (
                        <tr key={a.id} className="group transition hover:bg-[var(--bg-canvas)]">
                          <td
                            className={`sticky left-0 z-10 min-w-[184px] max-w-[220px] bg-white py-3 pl-5 pr-3 transition group-hover:bg-[var(--bg-canvas)] ${
                              criteria.length > 5 ? 'shadow-[inset_-1px_0_0_0_var(--border-default)]' : ''
                            }`}
                          >
                            <div className="flex min-w-0 items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2.5">
                                <Avatar name={a.nama} src={a.avatarUrl} tone="blue" size="sm" />
                                <div className="min-w-0 leading-tight">
                                  <p
                                    title={a.nama}
                                    className="truncate text-[13px] font-semibold text-[var(--ink-primary)]"
                                  >
                                    {a.nama}
                                  </p>
                                  <p className="tabular mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                                    {a.nim}
                                  </p>
                                </div>
                              </div>
                              {(a.feedbackBerkas || a.feedbackWawancara) && (
                                <button
                                  type="button"
                                  onClick={() => setFeedbackView(a)}
                                  title="Lihat catatan internal berkas & wawancara"
                                  className="focus-ring inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-primary)] hover:bg-[#DCEAFE]"
                                  aria-label={`Catatan internal ${a.nama}`}
                                >
                                  <MessageSquare className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-3">
                            <StatusBadge
                              status={
                                a.statusBerkas === 'Menunggu Verifikasi' ? 'Menunggu' : a.statusBerkas
                              }
                            />
                          </td>
                          {criteria.map((c) => {
                            const val = getScoreDisplay(a, c);
                            const over = isExceedingMax(val, c.nilaiMaks);
                            return (
                              <td key={c.id} className="px-1.5 py-3 text-center">
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  maxLength={8}
                                  disabled={disabled}
                                  aria-label={`${c.nama} ${a.nama}`}
                                  value={val}
                                  placeholder="—"
                                  onChange={(e) => handleDraftChange(a.id, c.id, e.target.value)}
                                  onBlur={() => commitDraft(a, c)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') e.currentTarget.blur();
                                  }}
                                  className={`input-field tabular mx-auto min-h-[36px] w-[58px] rounded-lg px-1.5 py-1 text-center text-xs font-semibold ${
                                    over
                                      ? 'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)]'
                                      : ''
                                  }`}
                                />
                              </td>
                            );
                          })}
                          <td className="whitespace-nowrap px-2 py-3 text-center">
                            <span
                              title={
                                hasScore
                                  ? `Skor SAW: ${formatSawScore(sawRow.score, 4)}`
                                  : 'Lengkapi semua nilai kriteria'
                              }
                              className={`tabular inline-flex min-h-[36px] min-w-[54px] items-center justify-center rounded-lg px-2 text-xs font-bold ${
                                hasScore
                                  ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                                  : 'bg-[var(--bg-subtle)] text-[var(--ink-muted)]'
                              }`}
                            >
                              {hasScore ? formatSawScore(sawRow.score, 3) : '—'}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-1.5 py-3 text-center">
                            {sawRow?.rank ? (
                              <span
                                className={`tabular text-xs ${
                                  sawRow.rank === 1
                                    ? 'font-bold text-[var(--accent-primary)]'
                                    : 'font-semibold text-[var(--ink-secondary)]'
                                }`}
                              >
                                #{sawRow.rank}
                              </span>
                            ) : (
                              <span className="text-xs text-[var(--ink-muted)]">—</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap py-3 pl-2.5 pr-5 text-right">
                            <div className="relative inline-flex">
                              <select
                                disabled={disabled || loading || busyToolbar}
                                aria-label={`Kelulusan ${a.nama}`}
                                value={a.statusKelulusan ?? ''}
                                onChange={(e) => handleStatusChange(a, e.target.value)}
                                className={`focus-ring min-h-[36px] min-w-[116px] cursor-pointer appearance-none rounded-lg border py-1 pl-2.5 pr-7 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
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
                              <ChevronDown
                                className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 opacity-65"
                                aria-hidden="true"
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {criteria.length > 5 && (
                <div className="border-t border-[var(--border-default)] bg-[var(--bg-canvas)] px-5 py-2 text-[11px] text-[var(--ink-muted)]">
                  Geser tabel ke samping untuk mengisi seluruh {criteria.length} kriteria.
                </div>
              )}
            </section>

            {/* Mobile & Tablet Cards */}
            <section className="space-y-3 lg:hidden">
              {filtered.map((a) => {
                const sawRow = sawLive.byAppId.get(a.id);
                const disabled = isLocked || a.statusBerkas !== 'Terverifikasi';
                const hasScore = sawRow?.score !== null && sawRow?.score !== undefined;
                return (
                  <div key={a.id} className="card space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Avatar name={a.nama} src={a.avatarUrl} tone="blue" size="sm" />
                        <div className="min-w-0 leading-tight">
                          <p className="truncate text-sm font-bold text-[var(--ink-primary)]">
                            {a.nama}
                          </p>
                          <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                            {a.nim}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {sawRow?.rank && (
                          <span className="tabular text-xs font-bold text-[var(--ink-secondary)]">
                            #{sawRow.rank}
                          </span>
                        )}
                        <span
                          className={`tabular inline-flex min-w-[48px] items-center justify-center rounded-lg px-2 py-1 text-xs font-bold ${
                            hasScore
                              ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                              : 'bg-[var(--bg-subtle)] text-[var(--ink-muted)]'
                          }`}
                        >
                          {hasScore ? formatSawScore(sawRow.score, 3) : '—'}
                        </span>
                      </div>
                    </div>

                    <StatusBadge
                      status={
                        a.statusBerkas === 'Menunggu Verifikasi' ? 'Menunggu' : a.statusBerkas
                      }
                    />

                    {criteria.length > 0 && (
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {criteria.map((c) => {
                          const val = getScoreDisplay(a, c);
                          const over = isExceedingMax(val, c.nilaiMaks);
                          return (
                            <div key={c.id} className="min-w-0">
                              <label
                                htmlFor={`m-${a.id}-${c.id}`}
                                className="mb-1 flex items-center justify-between gap-1 text-[11px] font-semibold text-[var(--ink-secondary)]"
                              >
                                <span className="truncate">{c.nama}</span>
                                <span className="tabular shrink-0 text-[10px] font-medium text-[var(--ink-muted)]">
                                  {c.bobot}%
                                </span>
                              </label>
                              <input
                                id={`m-${a.id}-${c.id}`}
                                type="text"
                                inputMode="decimal"
                                maxLength={8}
                                disabled={disabled}
                                aria-label={`${c.nama} ${a.nama}`}
                                value={val}
                                placeholder="—"
                                onChange={(e) => handleDraftChange(a.id, c.id, e.target.value)}
                                onBlur={() => commitDraft(a, c)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') e.currentTarget.blur();
                                }}
                                className={`input-field tabular min-h-[38px] rounded-lg px-2 py-1 text-center text-xs font-semibold ${
                                  over
                                    ? 'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)]'
                                    : ''
                                }`}
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}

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

      <CriteriaModal
        open={criteriaModalOpen}
        onClose={() => setCriteriaModalOpen(false)}
        criteria={criteria}
        applicants={applicants}
        isLocked={isLocked}
        onSave={saveCriteria}
      />

      <SawDetailModal
        open={sawDetailOpen}
        onClose={() => setSawDetailOpen(false)}
        saw={sawLive}
        periodName={selectedPeriod?.nama || ''}
      />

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
            ? `Umumkan hasil untuk ${pendingAnnounceCount} peserta? (${incompleteCount} nilai kriteria belum lengkap.)`
            : `Umumkan hasil untuk ${pendingAnnounceCount} peserta?`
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
        message={`Ubah status "${demoteTarget?.app?.nama || ''}" ke "${demoteTarget?.nextStatus || 'Belum ditetapkan'}"? Pengumuman dan jadwal mengajar pada semester yang belum disahkan akan direset.`}
        confirmLabel="Ya, Ubah Status"
      />

      <Modal
        open={Boolean(feedbackView)}
        onClose={() => setFeedbackView(null)}
        title={`Catatan Internal · ${feedbackView?.nama || ''}`}
      >
        {feedbackView && (
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                Catatan Berkas
              </p>
              <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-[var(--ink-primary)]">
                {feedbackView.feedbackBerkas || 'Tidak ada catatan berkas.'}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                Catatan Wawancara
              </p>
              <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-[var(--ink-primary)]">
                {feedbackView.feedbackWawancara || 'Tidak ada catatan wawancara.'}
              </p>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                onClick={() => setFeedbackView(null)}
                className="btn-outline w-full sm:w-auto"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </Modal>
    </DashboardLayout>
  );
}
