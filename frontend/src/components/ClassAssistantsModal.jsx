import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  UserMinus,
} from 'lucide-react';
import { Avatar, ConfirmModal, Modal, QuotaProgressBar, StatusBadge } from './UI';
import { formatHours, formatTimeDisplay, useApp } from '../context/AppContext';
import { formatIsoDateId } from '../utils/security';

export default function ClassAssistantsModal({ open, onClose, cls, isLocked = false }) {
  const {
    currentUser,
    getClassCandidates,
    assignClassAssistant,
    removeClassAssistant,
    updateClassAssistantSks,
    setClassCompleted,
  } = useApp();

  const [loadingList, setLoadingList] = useState(false);
  const [loadErr, setLoadErr] = useState('');
  const [actionErr, setActionErr] = useState('');
  const [data, setData] = useState(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [busyUserId, setBusyUserId] = useState('');
  const [togglingComplete, setTogglingComplete] = useState(false);
  const [confirmConflict, setConfirmConflict] = useState(null); // { user, detail }
  const [confirmRemove, setConfirmRemove] = useState(null); // { user }

  const reqSeqRef = useRef(0);
  const busyRef = useRef(false);

  const classId = cls?.id || '';

  const loadCandidates = useCallback(
    async (targetClassId, { silent = false } = {}) => {
      if (!targetClassId) return;
      const seq = reqSeqRef.current + 1;
      reqSeqRef.current = seq;
      if (!silent) setLoadingList(true);
      setLoadErr('');
      try {
        const res = await getClassCandidates(targetClassId);
        if (reqSeqRef.current !== seq) return;
        setData(
          res && typeof res === 'object'
            ? {
                isApproved: Boolean(res.isApproved),
                isCompleted: Boolean(res.isCompleted),
                isFull: Boolean(res.isFull),
                sks: res.sks != null ? Number(res.sks) : undefined,
                minAsisten: res.minAsisten != null ? Number(res.minAsisten) : undefined,
                maxAsisten: res.maxAsisten !== undefined ? res.maxAsisten : null,
                semesterMatkul: res.semesterMatkul !== undefined ? res.semesterMatkul : null,
                semesterNama: res.semesterNama || '',
                assigned: Array.isArray(res.assigned) ? res.assigned : [],
                candidates: Array.isArray(res.candidates) ? res.candidates : [],
              }
            : { isApproved: false, isCompleted: false, isFull: false, assigned: [], candidates: [] }
        );
      } catch (err) {
        if (reqSeqRef.current !== seq) return;
        setLoadErr(err?.message || 'Gagal memuat daftar asisten.');
      } finally {
        if (reqSeqRef.current === seq) setLoadingList(false);
      }
    },
    [getClassCandidates]
  );

  useEffect(() => {
    if (!open || !classId) {
      reqSeqRef.current += 1;
      busyRef.current = false;
      setBusyUserId('');
      setTogglingComplete(false);
      setLoadErr('');
      setActionErr('');
      setQuery('');
      setStatusFilter('all');
      setConfirmConflict(null);
      setConfirmRemove(null);
      setData(null);
      return;
    }
    setActionErr('');
    setQuery('');
    setStatusFilter('all');
    setConfirmConflict(null);
    setConfirmRemove(null);
    loadCandidates(classId);
  }, [open, classId, loadCandidates]);

  const isApprovedLocked = Boolean(isLocked || data?.isApproved);
  const isSessionCompleted = data ? Boolean(data.isCompleted) : Boolean(cls?.isCompleted);
  const effectiveLocked = isApprovedLocked || isSessionCompleted;
  const clsSks = Math.max(1, Number(data?.sks ?? cls?.sks) || 2);
  const clsMin = Math.max(1, Number(data?.minAsisten ?? cls?.minAsisten) || 1);
  const clsMax = data && data.maxAsisten !== undefined ? data.maxAsisten : cls?.maxAsisten ?? null;
  const clsSmt =
    data && data.semesterMatkul !== undefined ? data.semesterMatkul : cls?.semesterMatkul ?? null;
  const assigned = useMemo(() => (Array.isArray(data?.assigned) ? data.assigned : []), [data]);
  const candidates = useMemo(() => (Array.isArray(data?.candidates) ? data.candidates : []), [data]);

  const statusCounts = useMemo(() => {
    let available = 0;
    let kuliah = 0;
    let praktikum = 0;
    let cohort = 0;
    for (const c of candidates) {
      if (c.status === 'available') available += 1;
      else if (c.status === 'kuliah_conflict') kuliah += 1;
      else if (c.status === 'praktikum_conflict') praktikum += 1;
      else if (c.status === 'cohort_blocked') cohort += 1;
    }
    return { all: candidates.length, available, kuliah, praktikum, cohort };
  }, [candidates]);

  const filteredCandidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    return candidates.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        String(c.nama || '').toLowerCase().includes(q) ||
        String(c.nim || '').toLowerCase().includes(q)
      );
    });
  }, [candidates, query, statusFilter]);

  const formatCohort = (row) => {
    if (!row?.angkatan) return '';
    const shortYr = String(row.angkatan).slice(-2);
    return row.studentSemester != null
      ? `Akt. ${shortYr} (Smt ${row.studentSemester})`
      : `Akt. ${shortYr}`;
  };

  const formatLoad = (row) => {
    const cnt = Number(row.classCount) || 0;
    if (cnt === 0) return '0 pertemuan';
    if (row.totalSks !== undefined && row.totalSks !== null) {
      return `${cnt} pertemuan · ${row.totalSks} SKS`;
    }
    const mins = Number(row.totalMinutes) || 0;
    return `${cnt} pertemuan · ${formatHours(mins / 60)} jam`;
  };

  const executeAssign = async (candidate, confirmed = false) => {
    if (!classId || !candidate?.id || busyRef.current || effectiveLocked) return;
    busyRef.current = true;
    setBusyUserId(candidate.id);
    setActionErr('');
    try {
      const res = await assignClassAssistant(classId, candidate.id, confirmed);
      if (res?.ok) {
        setConfirmConflict(null);
        await loadCandidates(classId, { silent: true });
      } else if (res?.code === 'OVERRIDE_REASON_REQUIRED' && !confirmed) {
        setConfirmConflict({
          user: candidate,
          detail: res.error || candidate.conflictDetail || 'Jadwal kuliah asisten bentrok dengan kelas ini.',
        });
      } else {
        setConfirmConflict(null);
        setActionErr(res?.error || 'Gagal menambahkan asisten.');
        await loadCandidates(classId, { silent: true });
      }
    } finally {
      busyRef.current = false;
      setBusyUserId('');
    }
  };

  const handleAddClick = (candidate) => {
    if (
      effectiveLocked ||
      busyRef.current ||
      togglingComplete ||
      isFull ||
      candidate.status === 'praktikum_conflict' ||
      candidate.status === 'cohort_blocked'
    ) {
      return;
    }
    setActionErr('');
    if (candidate.status === 'kuliah_conflict') {
      setConfirmConflict({
        user: candidate,
        detail: candidate.conflictDetail,
      });
      return;
    }
    executeAssign(candidate, false);
  };

  const handleChangeSks = async (assistant, nextSks) => {
    if (!classId || !assistant?.id || busyRef.current || effectiveLocked || togglingComplete) return;
    const currentEff = assistant.sksAktual ?? clsSks;
    if (nextSks === currentEff) return;
    busyRef.current = true;
    setBusyUserId(assistant.id);
    setActionErr('');
    try {
      const res = await updateClassAssistantSks(classId, assistant.id, nextSks);
      if (!res?.ok && res?.error) {
        setActionErr(res.error);
      }
      await loadCandidates(classId, { silent: true });
    } finally {
      busyRef.current = false;
      setBusyUserId('');
    }
  };

  const handleToggleComplete = async (completed) => {
    if (!classId || busyRef.current || isApprovedLocked || togglingComplete) return;
    busyRef.current = true;
    setTogglingComplete(true);
    setActionErr('');
    try {
      const res = await setClassCompleted(classId, completed);
      if (!res?.ok && res?.error) {
        setActionErr(res.error);
      }
      await loadCandidates(classId, { silent: true });
    } finally {
      busyRef.current = false;
      setTogglingComplete(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (!classId || !confirmRemove?.user?.id || busyRef.current || effectiveLocked) return;
    const target = confirmRemove.user;
    busyRef.current = true;
    setBusyUserId(target.id);
    setActionErr('');
    try {
      const res = await removeClassAssistant(classId, target.id);
      setConfirmRemove(null);
      if (!res?.ok && res?.error) {
        setActionErr(res.error);
      }
      await loadCandidates(classId, { silent: true });
    } finally {
      busyRef.current = false;
      setBusyUserId('');
    }
  };

  const classLabel = cls
    ? `${cls.kodeMk ? `${cls.kodeMk} · ` : ''}${cls.mataKuliah} · Kelas ${cls.kelas}`
    : 'Kelola Asisten';

  const displayCount = data ? assigned.length : (cls?.asisten || []).length;
  const isFull = clsMax !== null && displayCount >= clsMax;
  const anyBusy = Boolean(busyUserId) || togglingComplete;

  return (
    <>
      <Modal
        open={open && Boolean(cls)}
        onClose={anyBusy ? () => {} : onClose}
        title={effectiveLocked ? 'Daftar Asisten' : 'Kelola Asisten'}
        size="lg"
      >
        {cls && (
          <div className="space-y-5">
            {/* Class summary strip */}
            <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="truncate text-[13px] font-bold text-[var(--ink-primary)]">
                  {classLabel}
                </p>
                <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                  {cls.tanggal ? formatIsoDateId(cls.tanggal) : cls.hari},{' '}
                  {formatTimeDisplay(cls.jamMulai, cls.jamSelesai)} · {clsSks} SKS
                  {clsSmt ? ` · Smt ${clsSmt}` : ''}
                  {cls.lokasi ? ` · ${cls.lokasi}` : ''}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <div className="w-32">
                  <QuotaProgressBar count={displayCount} min={clsMin} max={clsMax} />
                </div>
                {isApprovedLocked ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--status-success-fg)]">
                    <Lock className="h-3 w-3" />
                    Terkunci
                  </span>
                ) : isSessionCompleted ? (
                  <StatusBadge status="Selesai" />
                ) : null}
              </div>
            </div>

            {!isApprovedLocked && isSessionCompleted && (
              <div className="flex flex-col gap-2.5 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-[var(--ink-secondary)]">
                  Pertemuan sudah ditandai selesai. Buka kembali jika perlu koreksi backup atau SKS.
                </p>
                <button
                  type="button"
                  disabled={anyBusy}
                  onClick={() => handleToggleComplete(false)}
                  className="btn-warn-sm shrink-0 self-end sm:self-center"
                >
                  {togglingComplete ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3.5 w-3.5" />
                  )}
                  <span>Buka Kembali</span>
                </button>
              </div>
            )}

            {actionErr && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-medium text-[var(--status-danger-fg)]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="min-w-0 break-words">{actionErr}</span>
              </div>
            )}

            {loadingList && !data ? (
              <div className="flex min-h-[180px] items-center justify-center gap-2 text-xs font-medium text-[var(--ink-secondary)]">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-primary)]" />
                <span>Memuat daftar asisten &amp; jadwal KRS…</span>
              </div>
            ) : loadErr && !data ? (
              <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] px-4 py-8 text-center">
                <p className="text-xs font-medium text-[var(--status-danger-fg)]">{loadErr}</p>
                <button
                  type="button"
                  onClick={() => loadCandidates(classId)}
                  className="btn-outline"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Coba Lagi
                </button>
              </div>
            ) : (
              <>
                {/* Assigned assistants */}
                <section className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-[var(--ink-secondary)]">
                      Terdaftar ({assigned.length})
                    </h4>
                    {!effectiveLocked && (
                      <span className="text-[11px] text-[var(--ink-muted)]">
                        Atur backup hari H atau SKS aktual sebelum menandai selesai.
                      </span>
                    )}
                  </div>

                  {assigned.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[var(--border-default)] px-4 py-5 text-center text-xs text-[var(--ink-secondary)]">
                      Belum ada asisten terdaftar di kelas ini.
                    </div>
                  ) : (
                    <div className="divide-y divide-[var(--border-default)] overflow-hidden rounded-xl border border-[var(--border-default)] bg-white">
                      {assigned.map((a) => {
                        const isSelf = a.id === currentUser?.id;
                        const isRowBusy = busyUserId === a.id;
                        return (
                          <div
                            key={a.id}
                            className="flex flex-col gap-2.5 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
                              <Avatar name={a.nama} tone="blue" />
                              <div className="min-w-0 leading-tight">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                                    {a.nama}
                                  </p>
                                  {isSelf && (
                                    <span className="text-[11px] font-medium text-[var(--ink-muted)]">
                                      (Anda)
                                    </span>
                                  )}
                                  {a.role === 'koordinator' && (
                                    <span className="rounded-full bg-[var(--status-warn-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--status-warn-fg)]">
                                      Koor
                                    </span>
                                  )}
                                  {a.status === 'Nonaktif' && (
                                    <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ink-secondary)]">
                                      Nonaktif
                                    </span>
                                  )}
                                </div>
                                <p className="tabular mt-0.5 text-[11px] text-[var(--ink-secondary)]">
                                  {a.nim}
                                  {formatCohort(a) ? ` · ${formatCohort(a)}` : ''} · {formatLoad(a)}
                                </p>
                                {a.hasKuliahConflict && (
                                  <p className="mt-1 flex items-start gap-1 text-[11px] font-medium text-[var(--status-warn-fg)]">
                                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                                    <span className="min-w-0 break-words">{a.conflictDetail}</span>
                                  </p>
                                )}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                              {!effectiveLocked && clsSks > 1 ? (
                                <select
                                  aria-label={`SKS aktual ${a.nama}`}
                                  title="Sesuaikan SKS aktual jika hadir sebagian (mis. datang terlambat)"
                                  disabled={anyBusy}
                                  value={a.sksAktual ?? clsSks}
                                  onChange={(e) => handleChangeSks(a, Number(e.target.value))}
                                  className={`input-field tabular h-9 w-auto min-w-[92px] py-0 pl-2.5 pr-7 text-xs font-semibold ${
                                    a.isCustomSks
                                      ? 'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]'
                                      : ''
                                  }`}
                                >
                                  {Array.from({ length: clsSks }, (_, i) => i + 1).map((n) => (
                                    <option key={n} value={n}>
                                      {n} SKS
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span
                                  className={`tabular inline-flex h-7 items-center rounded-full px-2.5 text-[11px] font-semibold ${
                                    a.isCustomSks
                                      ? 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]'
                                      : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
                                  }`}
                                >
                                  {a.isCustomSks
                                    ? `${a.sksAktual ?? clsSks}/${clsSks} SKS`
                                    : `${a.sksAktual ?? clsSks} SKS`}
                                </span>
                              )}
                              {!effectiveLocked && (
                                <button
                                  type="button"
                                  disabled={anyBusy}
                                  onClick={() => setConfirmRemove({ user: a })}
                                  className="btn-danger-outline shrink-0"
                                  aria-label={`Keluarkan ${a.nama}`}
                                >
                                  {isRowBusy ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <UserMinus className="h-3.5 w-3.5" />
                                  )}
                                  <span>{isSelf ? 'Batal' : 'Keluarkan'}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Eligible candidates (hidden when period is approved/locked) */}
                {!effectiveLocked && (
                  <section className="space-y-2.5 border-t border-[var(--border-default)] pt-4">
                    <div className="flex flex-col gap-0.5">
                      <h4 className="text-xs font-bold uppercase tracking-wide text-[var(--ink-secondary)]">
                        Tambah Asisten ({candidates.length})
                      </h4>
                      <p className="text-[11px] text-[var(--ink-muted)]">
                        Diurutkan dari bebas bentrok &amp; total SKS paling sedikit.
                      </p>
                    </div>

                    {isFull && (
                      <div className="flex items-start gap-2 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3.5 py-2.5 text-xs font-medium text-[var(--status-warn-fg)]">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          Kuota maksimal ({clsMax} orang) sudah penuh. Keluarkan asisten yang diganti atau naikkan Max di Edit Jadwal.
                        </span>
                      </div>
                    )}

                    {candidates.length > 0 && (
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <div className="relative min-w-0 flex-1">
                          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]" />
                          <input
                            type="search"
                            aria-label="Cari asisten"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Cari nama atau NIM..."
                            className="input-field pl-9 text-xs"
                          />
                        </div>
                        <select
                          aria-label="Filter status jadwal asisten"
                          value={statusFilter}
                          onChange={(e) => setStatusFilter(e.target.value)}
                          className="input-field w-full pr-8 text-xs sm:w-auto sm:min-w-[216px] sm:max-w-[260px]"
                        >
                          <option value="all">Semua ({statusCounts.all})</option>
                          <option value="available">Bebas Bentrok ({statusCounts.available})</option>
                          <option value="kuliah_conflict">
                            Bentrok Kuliah ({statusCounts.kuliah})
                          </option>
                          <option value="praktikum_conflict">
                            Bentrok Praktikum ({statusCounts.praktikum})
                          </option>
                          {statusCounts.cohort > 0 && (
                            <option value="cohort_blocked">
                              Smt Belum Memenuhi ({statusCounts.cohort})
                            </option>
                          )}
                        </select>
                      </div>
                    )}

                    {candidates.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[var(--border-default)] px-4 py-5 text-center text-xs text-[var(--ink-secondary)]">
                        Semua asisten lab aktif sudah terdaftar di kelas ini, atau belum ada asisten yang dinyatakan Lulus.
                      </div>
                    ) : filteredCandidates.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[var(--border-default)] px-4 py-5 text-center text-xs text-[var(--ink-secondary)]">
                        Tidak ada asisten yang cocok dengan filter.
                      </div>
                    ) : (
                      <div className="max-h-72 divide-y divide-[var(--border-default)] overflow-y-auto rounded-xl border border-[var(--border-default)] bg-white">
                        {filteredCandidates.map((c) => {
                          const isSelf = c.id === currentUser?.id;
                          const isRowBusy = busyUserId === c.id;
                          const isCohortBlocked = c.status === 'cohort_blocked';
                          const isHardBlocked =
                            c.status === 'praktikum_conflict' || isCohortBlocked;
                          const isKuliahConflict = c.status === 'kuliah_conflict';
                          const cohortText = formatCohort(c);

                          return (
                            <div
                              key={c.id}
                              className="flex flex-col gap-2.5 px-3.5 py-2.5 transition hover:bg-[var(--bg-canvas)] sm:flex-row sm:items-center sm:justify-between"
                            >
                              <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
                                <Avatar name={c.nama} tone="blue" />
                                <div className="min-w-0 leading-tight">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <p className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                                      {c.nama}
                                    </p>
                                    {isSelf && (
                                      <span className="text-[11px] font-medium text-[var(--ink-muted)]">
                                        (Anda)
                                      </span>
                                    )}
                                    {c.role === 'koordinator' && (
                                      <span className="rounded-full bg-[var(--status-warn-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--status-warn-fg)]">
                                        Koor
                                      </span>
                                    )}
                                  </div>
                                  <p className="tabular mt-0.5 text-[11px] text-[var(--ink-secondary)]">
                                    {c.nim}
                                    {cohortText ? ` · ${cohortText}` : ''} · {formatLoad(c)}
                                    {c.scheduleCount === 0 && (
                                      <span className="text-[var(--ink-muted)]"> · KRS belum diisi</span>
                                    )}
                                  </p>
                                  {c.status === 'available' && (
                                    <p className="mt-1 flex items-center gap-1 text-[11px] font-medium text-[var(--status-success-fg)]">
                                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                                      <span>
                                        {c.scheduleCount === 0
                                          ? 'Bebas bentrok praktikum'
                                          : 'Aman (sesuai KRS)'}
                                      </span>
                                    </p>
                                  )}
                                  {isKuliahConflict && (
                                    <p className="mt-1 flex items-start gap-1 text-[11px] font-medium text-[var(--status-warn-fg)]">
                                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                                      <span className="min-w-0 break-words">{c.conflictDetail}</span>
                                    </p>
                                  )}
                                  {isHardBlocked && (
                                    <p className="mt-1 flex items-start gap-1 text-[11px] font-medium text-[var(--status-danger-fg)]">
                                      <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                                      <span className="min-w-0 break-words">{c.conflictDetail}</span>
                                    </p>
                                  )}
                                </div>
                              </div>

                              <button
                                type="button"
                                disabled={isHardBlocked || isFull || anyBusy}
                                onClick={() => handleAddClick(c)}
                                title={
                                  isHardBlocked
                                    ? c.conflictDetail
                                    : isFull
                                    ? `Kuota maksimal (${clsMax} orang) penuh`
                                    : undefined
                                }
                                className={`${
                                  isHardBlocked || isFull
                                    ? 'btn-action'
                                    : isKuliahConflict
                                    ? 'btn-warn-sm'
                                    : 'btn-ghost-blue'
                                } shrink-0 self-end sm:self-center`}
                                aria-label={`Tambahkan ${c.nama}`}
                              >
                                {isRowBusy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : isCohortBlocked ? (
                                  'Smt <'
                                ) : isHardBlocked ? (
                                  'Bentrok'
                                ) : isFull ? (
                                  'Penuh'
                                ) : (
                                  <>
                                    <Plus className="h-3.5 w-3.5" />
                                    <span>Tambah</span>
                                  </>
                                )}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}
              </>
            )}

            <div className="modal-footer">
              <button
                type="button"
                disabled={anyBusy}
                onClick={onClose}
                className="btn-outline w-full sm:w-auto"
              >
                Tutup
              </button>
              {!isApprovedLocked && !isSessionCompleted && (
                <button
                  type="button"
                  disabled={anyBusy || displayCount < clsMin}
                  onClick={() => handleToggleComplete(true)}
                  title={
                    displayCount < clsMin
                      ? `Minimal ${clsMin} asisten harus tercatat sebelum menandai selesai`
                      : 'Konfirmasi kehadiran & SKS pertemuan selesai'
                  }
                  className="btn-primary w-full sm:w-auto"
                >
                  {togglingComplete ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  <span>Tandai Selesai</span>
                </button>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* 1-click confirmation for KRS conflict */}
      <ConfirmModal
        open={Boolean(confirmConflict)}
        onClose={() => setConfirmConflict(null)}
        onConfirm={() => executeAssign(confirmConflict?.user, true)}
        title="Konfirmasi Bentrok Kuliah"
        message={
          confirmConflict
            ? `${confirmConflict.user.nama} memiliki jadwal kuliah bentrok pada slot ini (${confirmConflict.detail}). Tetap tambahkan ke ${cls?.mataKuliah || ''} Kelas ${cls?.kelas || ''}?`
            : ''
        }
        confirmLabel="Tetap Tambahkan"
        tone="primary"
      />

      {/* Remove assistant confirmation */}
      <ConfirmModal
        open={Boolean(confirmRemove)}
        onClose={() => setConfirmRemove(null)}
        onConfirm={handleConfirmRemove}
        title={
          confirmRemove?.user?.id === currentUser?.id
            ? 'Batalkan Jadwal Mengajar'
            : 'Keluarkan Asisten'
        }
        message={
          confirmRemove
            ? confirmRemove.user.id === currentUser?.id
              ? `Batalkan jadwal mengajar Anda di ${cls?.mataKuliah || ''} Kelas ${cls?.kelas || ''}?`
              : `Keluarkan ${confirmRemove.user.nama} dari ${cls?.mataKuliah || ''} Kelas ${cls?.kelas || ''}? Asisten akan menerima notifikasi perubahan jadwal.`
            : ''
        }
        confirmLabel={confirmRemove?.user?.id === currentUser?.id ? 'Batalkan' : 'Keluarkan'}
        tone="danger"
      />
    </>
  );
}
