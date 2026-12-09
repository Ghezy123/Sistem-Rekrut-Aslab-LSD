import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Search,
  Calendar,
  AlertCircle,
  AlertTriangle,
  Lock,
  BookOpen,
  CheckCircle2,
  Users,
  MessageSquare,
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import {
  StatusBadge,
  Modal,
  ConfirmModal,
  AlertPopupModal,
  Avatar,
  EmptyState,
} from '../../components/UI';
import ScheduleCompareModal, {
  getEarliestUpgradingMs,
  isModifiedAfterUpgrading,
} from '../../components/ScheduleCompareModal';
import { useApp, timeToMinutes } from '../../context/AppContext';
import {
  formatIsoDateId,
  formatShortDateId,
  getTodayIsoWib,
  isValidIsoDate,
  isValidTime24,
} from '../../utils/security';

function parseLegacyRange(wawancara) {
  if (isValidTime24(wawancara?.jamMulai) && isValidTime24(wawancara?.jamSelesai)) {
    return { jamMulai: wawancara.jamMulai, jamSelesai: wawancara.jamSelesai };
  }
  const m = String(wawancara?.jam || '').match(/(\d{1,2})[.:](\d{2})\s*[–-]\s*(\d{1,2})[.:](\d{2})/);
  if (m) {
    return {
      jamMulai: `${m[1].padStart(2, '0')}:${m[2]}`,
      jamSelesai: `${m[3].padStart(2, '0')}:${m[4]}`,
    };
  }
  return { jamMulai: '09:00', jamSelesai: '10:00' };
}

function getInterviewBucket(app) {
  const w = app?.wawancara;
  if (!w) return 'belum';
  if (w.status === 'Lolos') return 'lolos';
  if (w.konfirmasi === 'Reschedule') return 'reschedule';
  return 'dijadwalkan';
}

export default function WawancaraPage() {
  const {
    applicants,
    upgradingSchedules,
    interviewers,
    selectedPeriod,
    selectedPeriodId,
    loading,
    setInterviewSchedule,
    setInterviewStatus,
    saveApplicationFeedback,
  } = useApp();

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('Semua');
  const [busyId, setBusyId] = useState('');
  const busyRef = useRef(false);

  const [ivModal, setIvModal] = useState(null);
  const [ivForm, setIvForm] = useState({
    tanggal: '',
    jamMulai: '09:00',
    jamSelesai: '10:00',
    ruang: 'Lab System Development',
    pewawancaraIds: [],
    feedbackWawancara: '',
  });
  const [ivConflicts, setIvConflicts] = useState([]);
  const [confirmConflictOpen, setConfirmConflictOpen] = useState(false);
  const [ivErr, setIvErr] = useState('');
  const [savingIv, setSavingIv] = useState(false);
  const savingIvRef = useRef(false);

  const [feedbackModal, setFeedbackModal] = useState(null);
  const [feedbackText, setFeedbackText] = useState('');
  const [savingFeedback, setSavingFeedback] = useState(false);
  const savingFeedbackRef = useRef(false);

  const [compareModal, setCompareModal] = useState(null);

  const todayWib = getTodayIsoWib();
  const isPeriodLocked = Boolean(selectedPeriod?.isFinalized);

  useEffect(() => {
    setQuery('');
    setFilter('Semua');
    setIvModal(null);
    setIvConflicts([]);
    setConfirmConflictOpen(false);
    setIvErr('');
    setFeedbackModal(null);
    setFeedbackText('');
    setCompareModal(null);
  }, [selectedPeriodId]);

  const earliestUpgradingMs = useMemo(
    () => getEarliestUpgradingMs(upgradingSchedules),
    [upgradingSchedules]
  );

  const verifiedApplicants = useMemo(
    () => applicants.filter((a) => a.statusBerkas === 'Terverifikasi'),
    [applicants]
  );

  const counts = useMemo(() => {
    const out = { belum: 0, dijadwalkan: 0, reschedule: 0, lolos: 0 };
    verifiedApplicants.forEach((a) => {
      out[getInterviewBucket(a)] += 1;
    });
    return out;
  }, [verifiedApplicants]);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      verifiedApplicants.filter((a) => {
        const matchText =
          a.nama.toLowerCase().includes(q) ||
          a.nim.toLowerCase().includes(q) ||
          String(a.wawancara?.pewawancara || '').toLowerCase().includes(q);
        const matchStatus = filter === 'Semua' || getInterviewBucket(a) === filter;
        return matchText && matchStatus;
      }),
    [verifiedApplicants, q, filter]
  );

  const openInterviewModal = (app) => {
    if (isPeriodLocked || loading || app.diumumkan) return;
    const existing = app.wawancara;
    const { jamMulai, jamSelesai } = parseLegacyRange(existing);
    const existingIds = Array.isArray(existing?.pewawancaraIds)
      ? existing.pewawancaraIds.filter((id) => id !== app.userId)
      : [];
    setIvErr('');
    setIvConflicts([]);
    setConfirmConflictOpen(false);
    setIvForm({
      tanggal: isValidIsoDate(existing?.tanggal) ? existing.tanggal : todayWib,
      jamMulai,
      jamSelesai,
      ruang: existing?.ruang || 'Lab System Development',
      pewawancaraIds: existingIds,
      feedbackWawancara: app.feedbackWawancara || '',
    });
    setIvModal(app);
  };

  const toggleInterviewer = (id) => {
    setIvForm((prev) => {
      const exists = prev.pewawancaraIds.includes(id);
      return {
        ...prev,
        pewawancaraIds: exists
          ? prev.pewawancaraIds.filter((x) => x !== id)
          : [...prev.pewawancaraIds, id],
      };
    });
    setIvConflicts([]);
    if (ivErr) setIvErr('');
  };

  const submitInterviewPayload = async (forceConfirm = false) => {
    if (!ivModal || savingIvRef.current || savingIv) return;
    savingIvRef.current = true;
    setSavingIv(true);
    setIvErr('');
    try {
      const res = await setInterviewSchedule(ivModal.id, {
        tanggal: ivForm.tanggal,
        jamMulai: ivForm.jamMulai,
        jamSelesai: ivForm.jamSelesai,
        ruang: ivForm.ruang.trim(),
        pewawancaraIds: ivForm.pewawancaraIds,
        feedbackWawancara: ivForm.feedbackWawancara.trim(),
        confirmConflict: forceConfirm,
      });
      if (!res.ok) {
        if (res.code === 'OVERRIDE_REASON_REQUIRED' && Array.isArray(res.details)) {
          setIvConflicts(res.details);
          setConfirmConflictOpen(true);
          return;
        }
        setIvErr(res.error);
        return;
      }
      setConfirmConflictOpen(false);
      setIvModal(null);
      setIvConflicts([]);
    } finally {
      savingIvRef.current = false;
      setSavingIv(false);
    }
  };

  const handleSaveInterview = async (e) => {
    e.preventDefault();
    if (!ivModal || savingIvRef.current || savingIv) return;
    if (!isValidIsoDate(ivForm.tanggal)) return setIvErr('Pilih tanggal wawancara yang valid.');
    const prevTgl = isValidIsoDate(ivModal.wawancara?.tanggal) ? ivModal.wawancara.tanggal : '';
    if (ivForm.tanggal !== prevTgl && ivForm.tanggal < todayWib) {
      return setIvErr(`Tanggal wawancara tidak boleh sebelum hari ini (${todayWib}).`);
    }
    if (!isValidTime24(ivForm.jamMulai) || !isValidTime24(ivForm.jamSelesai)) {
      return setIvErr('Jam mulai dan selesai wajib diisi.');
    }
    if (timeToMinutes(ivForm.jamMulai) >= timeToMinutes(ivForm.jamSelesai)) {
      return setIvErr('Jam selesai harus setelah jam mulai.');
    }
    if (!ivForm.ruang.trim()) return setIvErr('Ruangan wawancara wajib diisi.');
    if (ivForm.pewawancaraIds.length === 0) {
      return setIvErr('Pilih minimal 1 pewawancara dari daftar Koordinator/Asisten Lab.');
    }
    await submitInterviewPayload(false);
  };

  const handleSaveFeedback = async (e) => {
    e.preventDefault();
    if (!feedbackModal || savingFeedbackRef.current || savingFeedback) return;
    savingFeedbackRef.current = true;
    setSavingFeedback(true);
    try {
      const res = await saveApplicationFeedback(feedbackModal.id, {
        feedbackWawancara: feedbackText.trim(),
      });
      if (res?.ok) {
        setFeedbackModal(null);
        setFeedbackText('');
      }
    } finally {
      savingFeedbackRef.current = false;
      setSavingFeedback(false);
    }
  };

  const handleToggleInterviewPassed = async (app) => {
    if (busyRef.current || busyId || loading || isPeriodLocked || app.diumumkan || !app.wawancara) {
      return;
    }
    const nextStatus = app.wawancara.status === 'Lolos' ? 'Dijadwalkan' : 'Lolos';
    busyRef.current = true;
    setBusyId(app.id);
    try {
      await setInterviewStatus(app.id, nextStatus);
    } finally {
      busyRef.current = false;
      setBusyId('');
    }
  };

  const eligibleInterviewersForModal = ivModal
    ? interviewers.filter((iv) => iv.id !== ivModal.userId)
    : interviewers;

  const renderStatusBadge = (item) => {
    if (!item.wawancara) {
      return <span className="text-xs text-[var(--ink-muted)]">Belum diatur</span>;
    }
    if (item.wawancara.status === 'Lolos') return <StatusBadge status="Lolos" />;
    if (item.wawancara.konfirmasi === 'Reschedule') {
      return (
        <StatusBadge
          status="Reschedule"
          title={
            item.wawancara.rescheduleReason
              ? `Alasan: ${item.wawancara.rescheduleReason}`
              : undefined
          }
        />
      );
    }
    if (item.wawancara.konfirmasi === 'Hadir') return <StatusBadge status="Hadir" />;
    return <StatusBadge status="Dijadwalkan" />;
  };

  return (
    <DashboardLayout
      role="koordinator"
      title="Wawancara"
      subtitle={selectedPeriod?.nama ? `Periode ${selectedPeriod.nama}` : undefined}
    >
      <div className="space-y-5">
        {isPeriodLocked && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-success-fg)]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>Periode OR ini sudah selesai dan terkunci.</span>
          </div>
        )}

        {verifiedApplicants.length === 0 ? (
          <EmptyState
            title="Belum ada peserta terverifikasi"
            description="Verifikasi berkas pendaftar terlebih dahulu untuk menjadwalkan wawancara."
            action={
              <Link to="/koordinator/verifikasi" className="btn-primary">
                Buka Verifikasi Berkas
              </Link>
            }
          />
        ) : (
          <>
            {/* Search & Filter */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative w-full sm:max-w-sm">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]" />
                <input
                  type="search"
                  aria-label="Cari peserta atau pewawancara"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Cari nama, NIM, atau pewawancara..."
                  className="input-field pl-10"
                />
              </div>
              <select
                aria-label="Filter status wawancara"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                className="input-field w-full pr-8 sm:w-auto sm:min-w-[196px]"
              >
                <option value="Semua">Semua Status ({verifiedApplicants.length})</option>
                <option value="belum">Belum Diatur ({counts.belum})</option>
                <option value="dijadwalkan">Dijadwalkan ({counts.dijadwalkan})</option>
                <option value="reschedule">Reschedule ({counts.reschedule})</option>
                <option value="lolos">Lolos ({counts.lolos})</option>
              </select>
            </div>

            {filtered.length === 0 ? (
              <EmptyState
                title="Peserta tidak ditemukan"
                description="Ubah filter status atau kata kunci pencarian."
              />
            ) : (
              <>
                {/* Desktop Table */}
                <section className="card hidden overflow-x-auto lg:block">
                  <div className="min-w-[860px]">
                    <div className="table-head grid grid-cols-[1.2fr_1.35fr_120px_256px] items-center gap-3 px-6 py-3">
                      <span>Peserta</span>
                      <span>Jadwal &amp; Pewawancara</span>
                      <span>Status</span>
                      <span className="text-right">Aksi</span>
                    </div>
                    <div className="divide-y divide-[var(--border-default)]">
                      {filtered.map((item) => {
                        const schedDisabled = isPeriodLocked || loading || Boolean(item.diumumkan);
                        const ivPassed = item.wawancara?.status === 'Lolos';
                        const modifiedLate = isModifiedAfterUpgrading(item, earliestUpgradingMs);
                        return (
                          <div
                            key={item.id}
                            className="grid grid-cols-[1.2fr_1.35fr_120px_256px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <Avatar name={item.nama} src={item.avatarUrl} tone="blue" />
                              <div className="min-w-0 leading-tight">
                                <div className="flex items-center gap-1.5">
                                  <p
                                    title={item.nama}
                                    className="truncate text-[13px] font-semibold text-[var(--ink-primary)]"
                                  >
                                    {item.nama}
                                  </p>
                                  {modifiedLate && (
                                    <span
                                      title="Jadwal kuliah diubah setelah jadwal upgrading terbit"
                                      className="inline-flex shrink-0 text-[var(--status-warn-fg)]"
                                      aria-label="Jadwal kuliah diubah setelah jadwal upgrading terbit"
                                    >
                                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                                    </span>
                                  )}
                                </div>
                                <p className="tabular mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                                  {item.nim}
                                </p>
                              </div>
                            </div>

                            <div className="min-w-0 leading-snug">
                              {item.wawancara ? (
                                <>
                                  <p className="tabular truncate text-xs font-semibold text-[var(--ink-primary)]">
                                    {formatShortDateId(item.wawancara.tanggal)} ·{' '}
                                    {item.wawancara.jam}
                                  </p>
                                  <p
                                    className="mt-0.5 truncate text-[11px] text-[var(--ink-secondary)]"
                                    title={[item.wawancara.ruang, item.wawancara.pewawancara]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  >
                                    {item.wawancara.ruang}
                                    {item.wawancara.pewawancara
                                      ? ` · ${item.wawancara.pewawancara}`
                                      : ''}
                                  </p>
                                </>
                              ) : (
                                <span className="text-xs text-[var(--ink-muted)]">—</span>
                              )}
                            </div>

                            <div className="flex items-center">{renderStatusBadge(item)}</div>

                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setCompareModal(item)}
                                className="btn-action w-9 px-0"
                                title="Lihat jadwal kuliah peserta"
                                aria-label={`Lihat jadwal kuliah ${item.nama}`}
                              >
                                <BookOpen className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isPeriodLocked || loading}
                                onClick={() => {
                                  setFeedbackText(item.feedbackWawancara || '');
                                  setFeedbackModal(item);
                                }}
                                title={
                                  item.feedbackWawancara
                                    ? `Catatan internal: ${item.feedbackWawancara}`
                                    : 'Tambah catatan internal wawancara'
                                }
                                className={`btn-outline w-9 px-0 ${
                                  item.feedbackWawancara
                                    ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                                    : ''
                                }`}
                                aria-label={`Catatan wawancara ${item.nama}`}
                              >
                                <MessageSquare className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={schedDisabled}
                                onClick={() => openInterviewModal(item)}
                                className="btn-action"
                                title={
                                  item.diumumkan
                                    ? 'Terkunci karena hasil sudah diumumkan'
                                    : 'Atur / ubah jadwal wawancara'
                                }
                              >
                                <Calendar className="h-3.5 w-3.5" />
                                {item.wawancara ? 'Ubah' : 'Atur'}
                              </button>
                              {item.wawancara && (
                                <button
                                  type="button"
                                  disabled={schedDisabled || Boolean(busyId)}
                                  onClick={() => handleToggleInterviewPassed(item)}
                                  className={ivPassed ? 'btn-action' : 'btn-ghost-blue'}
                                  title={
                                    ivPassed
                                      ? 'Batalkan status lolos wawancara'
                                      : 'Tandai lolos wawancara'
                                  }
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  {busyId === item.id ? '…' : ivPassed ? 'Batal' : 'Lolos'}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </section>

                {/* Mobile & Tablet Cards */}
                <section className="space-y-3 lg:hidden">
                  {filtered.map((item) => {
                    const schedDisabled = isPeriodLocked || loading || Boolean(item.diumumkan);
                    const ivPassed = item.wawancara?.status === 'Lolos';
                    const isReschedule =
                      !ivPassed && item.wawancara?.konfirmasi === 'Reschedule';
                    const modifiedLate = isModifiedAfterUpgrading(item, earliestUpgradingMs);
                    return (
                      <div key={item.id} className="card space-y-3 p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-3">
                            <Avatar name={item.nama} src={item.avatarUrl} tone="blue" size="sm" />
                            <div className="min-w-0 leading-tight">
                              <p className="truncate text-sm font-semibold text-[var(--ink-primary)]">
                                {item.nama}
                              </p>
                              <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                                {item.nim}
                              </p>
                            </div>
                          </div>
                          {renderStatusBadge(item)}
                        </div>

                        {modifiedLate && (
                          <span className="chip-warn">
                            <AlertTriangle className="h-3 w-3" />
                            Jadwal diubah
                          </span>
                        )}

                        {item.wawancara && (
                          <div className="tabular space-y-0.5 rounded-xl bg-[var(--bg-canvas)] px-3 py-2.5 text-[11px] text-[var(--ink-secondary)]">
                            <p className="font-semibold text-[var(--ink-primary)]">
                              {formatIsoDateId(item.wawancara.tanggal)} · {item.wawancara.jam}
                            </p>
                            <p>{item.wawancara.ruang}</p>
                            {item.wawancara.pewawancara && (
                              <p>Pewawancara: {item.wawancara.pewawancara}</p>
                            )}
                            {isReschedule && item.wawancara.rescheduleReason && (
                              <p className="pt-1 font-medium text-[var(--status-warn-fg)]">
                                Alasan reschedule: {item.wawancara.rescheduleReason}
                              </p>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap gap-2 border-t border-[var(--border-default)] pt-3">
                          <button
                            type="button"
                            onClick={() => setCompareModal(item)}
                            className="btn-action"
                          >
                            <BookOpen className="h-3.5 w-3.5" />
                            Kuliah
                          </button>
                          <button
                            type="button"
                            disabled={schedDisabled}
                            onClick={() => openInterviewModal(item)}
                            className="btn-action flex-1"
                          >
                            <Calendar className="h-3.5 w-3.5" />
                            {item.wawancara ? 'Ubah' : 'Atur Jadwal'}
                          </button>
                          {item.wawancara && (
                            <button
                              type="button"
                              disabled={schedDisabled || Boolean(busyId)}
                              onClick={() => handleToggleInterviewPassed(item)}
                              className={ivPassed ? 'btn-action flex-1' : 'btn-ghost-blue flex-1'}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              {busyId === item.id
                                ? '…'
                                : ivPassed
                                ? 'Batal Lolos'
                                : 'Tandai Lolos'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </section>
              </>
            )}
          </>
        )}
      </div>

      {/* Modal Jadwal Wawancara */}
      <Modal
        open={Boolean(ivModal)}
        onClose={savingIv ? () => {} : () => setIvModal(null)}
        title={`Jadwal Wawancara · ${ivModal?.nama || ''}`}
      >
        <form onSubmit={handleSaveInterview} className="space-y-4" noValidate>
          <div>
            <label htmlFor="iv-tgl" className="mb-1.5 block text-xs font-semibold">
              Tanggal
            </label>
            <input
              id="iv-tgl"
              type="date"
              min={
                isValidIsoDate(ivModal?.wawancara?.tanggal) && ivModal.wawancara.tanggal < todayWib
                  ? ivModal.wawancara.tanggal
                  : todayWib
              }
              disabled={savingIv}
              value={ivForm.tanggal}
              onChange={(e) => {
                setIvForm({ ...ivForm, tanggal: e.target.value });
                setIvConflicts([]);
                if (ivErr) setIvErr('');
              }}
              className="input-field tabular"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="iv-start" className="mb-1.5 block text-xs font-semibold">
                Jam Mulai
              </label>
              <input
                id="iv-start"
                type="time"
                disabled={savingIv}
                value={ivForm.jamMulai}
                onChange={(e) => {
                  setIvForm({ ...ivForm, jamMulai: e.target.value });
                  setIvConflicts([]);
                  if (ivErr) setIvErr('');
                }}
                className="input-field tabular"
                required
              />
            </div>
            <div>
              <label htmlFor="iv-end" className="mb-1.5 block text-xs font-semibold">
                Jam Selesai
              </label>
              <input
                id="iv-end"
                type="time"
                disabled={savingIv}
                value={ivForm.jamSelesai}
                onChange={(e) => {
                  setIvForm({ ...ivForm, jamSelesai: e.target.value });
                  setIvConflicts([]);
                  if (ivErr) setIvErr('');
                }}
                className="input-field tabular"
                required
              />
            </div>
          </div>

          <div>
            <label htmlFor="iv-ruang" className="mb-1.5 block text-xs font-semibold">
              Ruangan / Platform
            </label>
            <input
              id="iv-ruang"
              type="text"
              maxLength={50}
              disabled={savingIv}
              value={ivForm.ruang}
              onChange={(e) => {
                setIvForm({ ...ivForm, ruang: e.target.value });
                setIvConflicts([]);
                if (ivErr) setIvErr('');
              }}
              placeholder="Lab System Development / Zoom / Google Meet"
              className="input-field"
              required
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                <Users className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                Pewawancara ({ivForm.pewawancaraIds.length} dipilih)
              </span>
            </div>
            {eligibleInterviewersForModal.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-3 text-xs text-[var(--ink-secondary)]">
                Belum ada pewawancara aktif.
              </p>
            ) : (
              <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-2.5">
                {eligibleInterviewersForModal.map((iv) => {
                  const checked = ivForm.pewawancaraIds.includes(iv.id);
                  return (
                    <label
                      key={iv.id}
                      className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs transition ${
                        checked ? 'bg-white shadow-surface' : 'hover:bg-white/70'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          disabled={savingIv}
                          checked={checked}
                          onChange={() => toggleInterviewer(iv.id)}
                          className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent-primary)]"
                        />
                        <span className="truncate font-semibold text-[var(--ink-primary)]">
                          {iv.nama}
                        </span>
                      </span>
                      <span className="shrink-0 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                        {iv.roleLabel}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {ivConflicts.length > 0 && (
            <div className="space-y-2 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] p-3 text-xs text-[var(--status-warn-fg)]">
              <p className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Terdeteksi {ivConflicts.length} Bentrok Jadwal
              </p>
              <ul className="list-disc space-y-1 pl-4 text-[11px] leading-relaxed">
                {ivConflicts.map((c, i) => (
                  <li key={`${c.type}-${i}`}>{c.detail}</li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <label htmlFor="iv-fb" className="mb-1.5 block text-xs font-semibold">
              Catatan / Feedback Internal Koordinator (Opsional)
            </label>
            <textarea
              id="iv-fb"
              rows={2}
              maxLength={500}
              disabled={savingIv}
              value={ivForm.feedbackWawancara}
              onChange={(e) => setIvForm({ ...ivForm, feedbackWawancara: e.target.value })}
              placeholder="Catatan internal hasil wawancara (tidak tampil ke mahasiswa)."
              className="input-field"
            />
          </div>

          <div className="modal-footer">
            <button
              type="button"
              disabled={savingIv}
              onClick={() => setIvModal(null)}
              className="btn-outline w-full sm:w-auto"
            >
              Batal
            </button>
            <button type="submit" disabled={savingIv} className="btn-primary w-full sm:w-auto">
              {savingIv ? 'Menyimpan…' : 'Simpan Jadwal'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={confirmConflictOpen}
        onClose={() => setConfirmConflictOpen(false)}
        onConfirm={() => submitInterviewPayload(true)}
        tone="warning"
        title="Jadwal Wawancara Bentrok"
        message={
          <div className="space-y-2.5">
            <p className="text-xs leading-relaxed text-[var(--ink-secondary)]">
              Ditemukan {ivConflicts.length} bentrok jadwal pada slot yang dipilih. Tetap jadwalkan wawancara ini?
            </p>
            <ul className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] p-3 text-[11px] text-[var(--status-warn-fg)]">
              {ivConflicts.map((c, idx) => (
                <li key={idx}>• {c.detail || c.label}</li>
              ))}
            </ul>
          </div>
        }
        confirmLabel="Tetap Jadwalkan"
      />

      <AlertPopupModal
        open={Boolean(ivErr)}
        onClose={() => setIvErr('')}
        title="Perhatian"
        message={ivErr}
        tone="danger"
      />

      <Modal
        open={Boolean(feedbackModal)}
        onClose={() => {
          if (savingFeedback) return;
          setFeedbackModal(null);
        }}
        title={`Feedback Wawancara · ${feedbackModal?.nama || ''}`}
      >
        <form onSubmit={handleSaveFeedback} className="space-y-4">
          <p className="text-xs text-[var(--ink-secondary)]">
            Catatan internal hasil wawancara sebagai pertimbangan kelulusan (tidak tampil ke mahasiswa).
          </p>
          <div>
            <label htmlFor="fb-iv-text" className="mb-1.5 block text-xs font-semibold">
              Catatan / Feedback Internal
            </label>
            <textarea
              id="fb-iv-text"
              rows={3}
              maxLength={500}
              disabled={savingFeedback}
              value={feedbackText}
              onChange={(e) => setFeedbackText(e.target.value)}
              placeholder="Contoh: Komunikasi baik, penguasaan materi kuat."
              className="input-field"
            />
          </div>
          <div className="modal-footer">
            <button
              type="button"
              disabled={savingFeedback}
              onClick={() => setFeedbackModal(null)}
              className="btn-outline w-full sm:w-auto"
            >
              Batal
            </button>
            <button type="submit" disabled={savingFeedback} className="btn-primary w-full sm:w-auto">
              {savingFeedback ? 'Menyimpan…' : 'Simpan Catatan'}
            </button>
          </div>
        </form>
      </Modal>

      <ScheduleCompareModal
        applicant={compareModal}
        onClose={() => setCompareModal(null)}
        modifiedAfterUpgrading={isModifiedAfterUpgrading(compareModal, earliestUpgradingMs)}
      />
    </DashboardLayout>
  );
}
