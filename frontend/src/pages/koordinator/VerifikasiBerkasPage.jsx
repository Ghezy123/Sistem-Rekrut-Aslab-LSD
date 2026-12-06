import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Check,
  X as XIcon,
  Calendar,
  Eye,
  AlertCircle,
  AlertTriangle,
  Lock,
  Plus,
  Pencil,
  Trash2,
  BookOpen,
  CheckCircle2,
  Loader2,
  Users,
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge, Modal, ConfirmModal, Avatar, EmptyState } from '../../components/UI';
import PdfViewerModal from '../../components/PdfViewerModal';
import { useApp, formatTimeDisplay, timeToMinutes } from '../../context/AppContext';
import { formatIsoDateId, getTodayIsoWib, isValidIsoDate, isValidTime24 } from '../../utils/security';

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

export default function VerifikasiBerkasPage() {
  const {
    applicants,
    upgradingSchedules,
    interviewers,
    selectedPeriod,
    selectedPeriodId,
    loading,
    pengesahan,
    verifyBerkas,
    setInterviewSchedule,
    setInterviewStatus,
    previewUpgradingConflicts,
    saveUpgradingSchedule,
    deleteUpgradingSchedule,
  } = useApp();

  const [previewDoc, setPreviewDoc] = useState(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('Semua');
  const [busyId, setBusyId] = useState('');
  const busyRef = useRef(false);

  // Interview schedule modal (multi-interviewer + structured time + conflict override)
  const [ivModal, setIvModal] = useState(null); // applicant object
  const [ivForm, setIvForm] = useState({
    tanggal: '',
    jamMulai: '09:00',
    jamSelesai: '10:00',
    ruang: 'Lab System Development',
    pewawancaraIds: [],
    overrideReason: '',
  });
  const [ivConflicts, setIvConflicts] = useState([]);
  const [ivErr, setIvErr] = useState('');
  const [savingIv, setSavingIv] = useState(false);
  const savingIvRef = useRef(false);

  // Mass upgrading session modal (supports Senin–Minggu + live conflict preview + override)
  const [upgModal, setUpgModal] = useState(null); // null | { mode: 'add'|'edit', id?: string, prevTanggal?: string }
  const [upgForm, setUpgForm] = useState({
    judul: 'Upgrading & Magang',
    tanggal: '',
    jamMulai: '09:00',
    jamSelesai: '12:00',
    ruang: 'Lab System Development',
    catatan: '',
    overrideReason: '',
  });
  const [upgPreview, setUpgPreview] = useState(null);
  const [upgPreviewLoading, setUpgPreviewLoading] = useState(false);
  const [upgErr, setUpgErr] = useState('');
  const [savingUpg, setSavingUpg] = useState(false);
  const savingUpgRef = useRef(false);
  const previewSeqRef = useRef(0);
  const [deleteUpgTarget, setDeleteUpgTarget] = useState(null);

  // Schedule comparison modal (anti-cheat layer 2: jadwalAwal vs live jadwalKuliah)
  const [compareModal, setCompareModal] = useState(null);

  // Reject note modal
  const [rejectModal, setRejectModal] = useState(null);
  const [rejectNote, setRejectNote] = useState('');
  const [rejectErr, setRejectErr] = useState('');
  const [savingReject, setSavingReject] = useState(false);
  const savingRejectRef = useRef(false);

  const todayWib = getTodayIsoWib();

  useEffect(() => {
    setQuery('');
    setFilter('Semua');
    setIvModal(null);
    setIvConflicts([]);
    setIvErr('');
    setUpgModal(null);
    setUpgPreview(null);
    setUpgErr('');
    setCompareModal(null);
    setRejectModal(null);
    setRejectNote('');
    setRejectErr('');
    setDeleteUpgTarget(null);
  }, [selectedPeriodId]);

  // Earliest upgrading publish timestamp for anti-cheat "Diubah setelah terbit" flag
  const earliestUpgradingPublishedMs = useMemo(() => {
    const stamps = upgradingSchedules
      .map((u) => (u.createdAt ? Date.parse(u.createdAt) : NaN))
      .filter(Number.isFinite);
    return stamps.length > 0 ? Math.min(...stamps) : NaN;
  }, [upgradingSchedules]);

  const wasModifiedAfterUpgrading = (app) => {
    if (!Number.isFinite(earliestUpgradingPublishedMs) || !app?.jadwalUpdatedAt) return false;
    const ms = Date.parse(app.jadwalUpdatedAt);
    return Number.isFinite(ms) && ms > earliestUpgradingPublishedMs;
  };

  // Automatic debounced conflict preview inside mass upgrading modal
  useEffect(() => {
    if (!upgModal) return undefined;
    const { tanggal, jamMulai, jamSelesai, ruang } = upgForm;
    if (
      !isValidIsoDate(tanggal) ||
      !isValidTime24(jamMulai) ||
      !isValidTime24(jamSelesai) ||
      timeToMinutes(jamMulai) >= timeToMinutes(jamSelesai)
    ) {
      setUpgPreview(null);
      setUpgPreviewLoading(false);
      return undefined;
    }

    const seq = ++previewSeqRef.current;
    setUpgPreviewLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await previewUpgradingConflicts({
          periodeId: selectedPeriod?.id,
          tanggal,
          jamMulai,
          jamSelesai,
          ruang: ruang.trim() || 'Lab System Development',
          excludeId: upgModal.id || undefined,
        });
        if (previewSeqRef.current === seq) {
          setUpgPreview(res);
        }
      } catch {
        if (previewSeqRef.current === seq) {
          setUpgPreview(null);
        }
      } finally {
        if (previewSeqRef.current === seq) {
          setUpgPreviewLoading(false);
        }
      }
    }, 300);

    return () => window.clearTimeout(timer);
  }, [
    upgModal,
    upgForm.tanggal,
    upgForm.jamMulai,
    upgForm.jamSelesai,
    upgForm.ruang,
    selectedPeriod?.id,
    previewUpgradingConflicts,
  ]);

  const isPeriodLocked = pengesahan.status === 'Disahkan';
  const verifiedCount = applicants.filter((a) => a.statusBerkas === 'Terverifikasi').length;
  const pendingCount = applicants.filter((a) => a.statusBerkas === 'Menunggu Verifikasi').length;

  const q = query.trim().toLowerCase();
  const filtered = applicants.filter((a) => {
    const matchText = a.nama.toLowerCase().includes(q) || a.nim.toLowerCase().includes(q);
    const matchStatus = filter === 'Semua' || a.statusBerkas === filter;
    return matchText && matchStatus;
  });

  const openInterviewModal = (app) => {
    if (isPeriodLocked || loading || app.diumumkan) return;
    const existing = app.wawancara;
    const { jamMulai, jamSelesai } = parseLegacyRange(existing);
    const existingIds = Array.isArray(existing?.pewawancaraIds)
      ? existing.pewawancaraIds.filter((id) => id !== app.userId)
      : [];
    setIvErr('');
    setIvConflicts([]);
    setIvForm({
      tanggal: isValidIsoDate(existing?.tanggal) ? existing.tanggal : todayWib,
      jamMulai,
      jamSelesai,
      ruang: existing?.ruang || 'Lab System Development',
      pewawancaraIds: existingIds,
      overrideReason: existing?.overrideReason || '',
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
    if (ivConflicts.length > 0 && ivForm.overrideReason.trim().length < 5) {
      return setIvErr('Masukkan alasan override minimal 5 karakter untuk menyimpan jadwal bentrok.');
    }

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
        overrideReason: ivForm.overrideReason.trim() || undefined,
      });
      if (!res.ok) {
        if (res.code === 'OVERRIDE_REASON_REQUIRED' && Array.isArray(res.details)) {
          setIvConflicts(res.details);
        }
        return setIvErr(res.error);
      }
      setIvModal(null);
      setIvConflicts([]);
    } finally {
      savingIvRef.current = false;
      setSavingIv(false);
    }
  };

  const handleToggleInterviewPassed = async (app) => {
    if (busyRef.current || busyId || loading || isPeriodLocked || app.diumumkan || !app.wawancara) {
      return;
    }
    const nextStatus = app.wawancara.status === 'Lolos' ? 'Dijadwalkan' : 'Lolos';
    busyRef.current = true;
    setBusyId(`iv-${app.id}`);
    try {
      await setInterviewStatus(app.id, nextStatus);
    } finally {
      busyRef.current = false;
      setBusyId('');
    }
  };

  const openUpgradingModal = (session = null) => {
    if (isPeriodLocked || loading) return;
    setUpgErr('');
    setUpgPreview(null);
    if (session) {
      setUpgForm({
        judul: session.judul || 'Upgrading & Magang',
        tanggal: session.tanggal || todayWib,
        jamMulai: session.jamMulai || '09:00',
        jamSelesai: session.jamSelesai || '12:00',
        ruang: session.ruang || 'Lab System Development',
        catatan: session.catatan || '',
        overrideReason: session.overrideReason || '',
      });
      setUpgModal({ mode: 'edit', id: session.id, prevTanggal: session.tanggal });
    } else {
      const nextNum = upgradingSchedules.length + 1;
      setUpgForm({
        judul: nextNum === 1 ? 'Upgrading & Magang' : `Upgrading Sesi ${nextNum}`,
        tanggal: todayWib,
        jamMulai: '09:00',
        jamSelesai: '12:00',
        ruang: 'Lab System Development',
        catatan: '',
        overrideReason: '',
      });
      setUpgModal({ mode: 'add' });
    }
  };

  const handleSaveUpgrading = async (e) => {
    e.preventDefault();
    if (!upgModal || savingUpgRef.current || savingUpg) return;
    if (!upgForm.judul.trim()) return setUpgErr('Judul sesi upgrading wajib diisi.');
    if (!isValidIsoDate(upgForm.tanggal)) return setUpgErr('Pilih tanggal yang valid.');
    if (upgForm.tanggal !== upgModal.prevTanggal && upgForm.tanggal < todayWib) {
      return setUpgErr(`Tanggal upgrading tidak boleh sebelum hari ini (${todayWib}).`);
    }
    if (!isValidTime24(upgForm.jamMulai) || !isValidTime24(upgForm.jamSelesai)) {
      return setUpgErr('Jam mulai dan selesai wajib diisi.');
    }
    if (timeToMinutes(upgForm.jamMulai) >= timeToMinutes(upgForm.jamSelesai)) {
      return setUpgErr('Jam selesai harus setelah jam mulai.');
    }
    if (!upgForm.ruang.trim()) return setUpgErr('Ruangan wajib diisi.');
    const hasConflicts = (upgPreview?.conflicts?.length || 0) > 0;
    if (hasConflicts && upgForm.overrideReason.trim().length < 5) {
      return setUpgErr('Terdeteksi bentrok. Masukkan alasan override minimal 5 karakter.');
    }

    savingUpgRef.current = true;
    setSavingUpg(true);
    setUpgErr('');
    try {
      const res = await saveUpgradingSchedule({
        id: upgModal.id,
        judul: upgForm.judul.trim(),
        tanggal: upgForm.tanggal,
        jamMulai: upgForm.jamMulai,
        jamSelesai: upgForm.jamSelesai,
        ruang: upgForm.ruang.trim(),
        catatan: upgForm.catatan.trim(),
        overrideReason: upgForm.overrideReason.trim() || undefined,
      });
      if (!res.ok) {
        if (res.code === 'OVERRIDE_REASON_REQUIRED' && Array.isArray(res.details)) {
          setUpgPreview((prev) => ({
            hari: prev?.hari || '',
            totalVerifiedApplicants: prev?.totalVerifiedApplicants ?? verifiedCount,
            modifiedAfterPublishedCount: prev?.modifiedAfterPublishedCount ?? 0,
            conflicts: res.details,
          }));
        }
        return setUpgErr(res.error);
      }
      setUpgModal(null);
      setUpgPreview(null);
    } finally {
      savingUpgRef.current = false;
      setSavingUpg(false);
    }
  };

  const handleApproveBerkas = async (item) => {
    if (busyRef.current || busyId || loading || item.statusBerkas === 'Terverifikasi') return;
    busyRef.current = true;
    setBusyId(item.id);
    try {
      await verifyBerkas(item.id, 'Terverifikasi');
    } finally {
      busyRef.current = false;
      setBusyId('');
    }
  };

  const handleConfirmReject = async (e) => {
    e.preventDefault();
    if (!rejectModal || savingRejectRef.current || savingReject) return;
    savingRejectRef.current = true;
    setSavingReject(true);
    setRejectErr('');
    try {
      const res = await verifyBerkas(rejectModal.id, 'Tidak Lolos', rejectNote);
      if (res.ok) {
        setRejectModal(null);
        setRejectNote('');
        setRejectErr('');
      } else {
        setRejectErr(res.error || 'Gagal menolak berkas.');
      }
    } finally {
      savingRejectRef.current = false;
      setSavingReject(false);
    }
  };

  const eligibleInterviewersForModal = ivModal
    ? interviewers.filter((iv) => iv.id !== ivModal.userId)
    : interviewers;

  return (
    <DashboardLayout
      role="koordinator"
      title="Verifikasi Berkas"
      subtitle={`${selectedPeriod?.nama ? `${selectedPeriod.nama} · ` : ''}${verifiedCount} terverifikasi · ${pendingCount} menunggu`}
    >
      <div className="space-y-5">
        {isPeriodLocked && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-success-fg)]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>
              Verifikasi berkas &amp; penjadwalan seleksi terkunci karena jadwal periode ini sudah
              disahkan Kepala Lab.
            </span>
          </div>
        )}

        {/* PANEL JADWAL UPGRADING MASSAL PERIODE */}
        <section className="card p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-[var(--ink-primary)]">
                  Jadwal Upgrading &amp; Magang (Semua Pendaftar)
                </h2>
                <span className="tabular rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--accent-primary)]">
                  {upgradingSchedules.length} sesi
                </span>
              </div>
              <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
                Berlaku serentak untuk seluruh pendaftar terverifikasi ({verifiedCount} orang). Mendukung akhir pekan (Sabtu/Minggu) maupun hari kerja dengan pengecekan bentrok otomatis.
              </p>
            </div>
            <button
              type="button"
              disabled={isPeriodLocked || !selectedPeriod || loading}
              onClick={() => openUpgradingModal(null)}
              className="btn-primary shrink-0 self-start sm:self-auto"
            >
              <Plus className="h-4 w-4" />
              Tambah Sesi
            </button>
          </div>

          {upgradingSchedules.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)] px-4 py-4 text-center text-xs text-[var(--ink-secondary)]">
              Belum ada jadwal upgrading diterbitkan untuk periode ini.
            </p>
          ) : (
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {upgradingSchedules.map((sesi) => (
                <div
                  key={sesi.id}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3.5 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-bold text-[var(--ink-primary)]">{sesi.judul}</p>
                      {sesi.overrideReason && (
                        <span
                          title={`Override: ${sesi.overrideReason}`}
                          className="shrink-0 rounded-full bg-[var(--status-warn-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--status-warn-fg)]"
                        >
                          Override
                        </span>
                      )}
                    </div>
                    <p className="tabular font-medium text-[var(--ink-secondary)]">
                      {formatIsoDateId(sesi.tanggal)} · {sesi.jam}
                    </p>
                    <p className="text-[11px] text-[var(--ink-muted)]">{sesi.ruang}</p>
                    {sesi.catatan && (
                      <p className="text-[11px] text-[var(--ink-secondary)]">{sesi.catatan}</p>
                    )}
                    {sesi.overrideReason && (
                      <p className="text-[10px] font-medium text-[var(--status-warn-fg)]">
                        Catatan override: {sesi.overrideReason}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-[var(--border-default)] pt-2.5">
                    <button
                      type="button"
                      disabled={isPeriodLocked || loading}
                      onClick={() => openUpgradingModal(sesi)}
                      className="btn-ghost-blue min-h-[30px] px-2.5 py-1 text-[11px]"
                    >
                      <Pencil className="h-3 w-3" />
                      Edit / Cek Bentrok
                    </button>
                    <button
                      type="button"
                      disabled={isPeriodLocked || loading}
                      onClick={() => setDeleteUpgTarget(sesi)}
                      className="btn-danger-outline min-h-[30px] px-2.5 py-1 text-[11px]"
                    >
                      <Trash2 className="h-3 w-3" />
                      Hapus
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <p className="mt-2.5 text-[11px] text-[var(--ink-muted)]">
            Penanda bentrok jadwal kuliah bersifat informasi (bukan izin otomatis tidak hadir upgrading).
          </p>
        </section>

        {/* Search & Filter */}
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative w-full md:max-w-sm">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]" />
            <input
              type="search"
              aria-label="Cari pendaftar"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari nama atau NIM..."
              className="input-field pl-10"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {['Semua', 'Terverifikasi', 'Menunggu Verifikasi', 'Tidak Lolos'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setFilter(st)}
                className={`filter-pill ${
                  filter === st
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                    : 'border-[var(--border-default)] bg-white text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {st === 'Menunggu Verifikasi' ? 'Menunggu' : st}
              </button>
            ))}
          </div>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            title={applicants.length === 0 ? 'Belum ada pendaftar' : 'Pendaftar tidak ditemukan'}
            description={
              applicants.length === 0
                ? 'Data pendaftar dan berkas PDF asli akan tampil otomatis di sini.'
                : 'Coba ubah filter atau kata kunci pencarian.'
            }
          />
        ) : (
          <>
            {/* Desktop Table */}
            <section className="card hidden overflow-x-auto lg:block">
              <div className="min-w-[940px]">
                <div className="table-head grid grid-cols-[1.35fr_124px_198px_228px_148px] items-center gap-3 px-6 py-3">
                  <span>Pendaftar</span>
                  <span>Status</span>
                  <span>Berkas &amp; Jadwal</span>
                  <span>Wawancara</span>
                  <span className="text-right">Keputusan</span>
                </div>

                <div className="divide-y divide-[var(--border-default)]">
                  {filtered.map((item) => {
                    const isVerified = item.statusBerkas === 'Terverifikasi';
                    const schedDisabled = isPeriodLocked || loading || Boolean(item.diumumkan);
                    const ivPassed = item.wawancara?.status === 'Lolos';
                    const modifiedLate = wasModifiedAfterUpgrading(item);
                    return (
                      <div
                        key={item.id}
                        className="grid grid-cols-[1.35fr_124px_198px_228px_148px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar name={item.nama} tone="blue" />
                          <div className="min-w-0 leading-tight">
                            <p className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                              {item.nama}
                            </p>
                            <p className="tabular mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                              {item.nim}
                            </p>
                            {modifiedLate && (
                              <span
                                title="Jadwal kuliah diubah setelah jadwal upgrading terbit"
                                className="mt-1 inline-flex items-center gap-1 rounded-full bg-[var(--status-warn-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--status-warn-fg)]"
                              >
                                <AlertTriangle className="h-2.5 w-2.5" />
                                Jadwal diubah
                              </span>
                            )}
                            {item.statusBerkas === 'Tidak Lolos' && item.catatanBerkas && (
                              <p className="mt-0.5 truncate text-[11px] text-[var(--status-danger-fg)]">
                                {item.catatanBerkas}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge
                            status={
                              item.statusBerkas === 'Menunggu Verifikasi'
                                ? 'Menunggu'
                                : item.statusBerkas
                            }
                          />
                          {isVerified && ivPassed && <StatusBadge status="Lolos" />}
                          {isVerified && !ivPassed && item.wawancara?.konfirmasi === 'Reschedule' && (
                            <StatusBadge status="Reschedule" />
                          )}
                          {isVerified && !ivPassed && item.wawancara?.konfirmasi === 'Hadir' && (
                            <StatusBadge status="Hadir" />
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewDoc({
                                label: 'CV',
                                owner: item.nama,
                                applicationId: item.id,
                                docType: 'cv',
                                fileMeta: item.cvFile,
                              })
                            }
                            className="btn-ghost-blue px-2 text-xs"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            CV
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewDoc({
                                label: 'Transkrip',
                                owner: item.nama,
                                applicationId: item.id,
                                docType: 'transkrip',
                                fileMeta: item.transkripFile,
                              })
                            }
                            className="btn-ghost-blue px-2 text-xs"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Trk
                          </button>
                          <button
                            type="button"
                            onClick={() => setCompareModal(item)}
                            className="btn-action min-h-[32px] px-2 text-xs"
                            title="Lihat jadwal kuliah (awal vs aktif)"
                          >
                            <BookOpen className="h-3.5 w-3.5" />
                            Jadwal
                          </button>
                        </div>

                        <div className="min-w-0 space-y-1">
                          {isVerified ? (
                            <>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={schedDisabled}
                                  onClick={() => openInterviewModal(item)}
                                  className="btn-action"
                                  title={
                                    item.diumumkan
                                      ? 'Terkunci karena hasil sudah diumumkan'
                                      : 'Atur / reschedule wawancara'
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
                                    className={
                                      ivPassed
                                        ? 'btn-action text-xs'
                                        : 'btn-ghost-blue text-xs'
                                    }
                                    title={
                                      ivPassed
                                        ? 'Batalkan status lolos wawancara'
                                        : 'Tandai lolos wawancara'
                                    }
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    {busyId === `iv-${item.id}`
                                      ? '…'
                                      : ivPassed
                                      ? 'Batal Lolos'
                                      : 'Tandai Lolos'}
                                  </button>
                                )}
                              </div>
                              {item.wawancara && (
                                <p className="tabular truncate text-[10px] text-[var(--ink-muted)]" title={`${item.wawancara.tanggal} · ${item.wawancara.jam} · ${item.wawancara.pewawancara || ''}`}>
                                  {item.wawancara.tanggal} · {item.wawancara.jam}
                                </p>
                              )}
                            </>
                          ) : (
                            <span className="text-xs text-[var(--ink-muted)]">—</span>
                          )}
                        </div>

                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={isPeriodLocked || loading || Boolean(busyId) || isVerified}
                            onClick={() => handleApproveBerkas(item)}
                            title={isVerified ? 'Berkas sudah terverifikasi' : 'Loloskan berkas'}
                            className="btn-ghost-blue"
                          >
                            <Check className="h-3.5 w-3.5" />
                            {busyId === item.id ? '…' : 'Lolos'}
                          </button>
                          <button
                            type="button"
                            disabled={isPeriodLocked || loading || Boolean(busyId)}
                            onClick={() => {
                              setRejectErr('');
                              setRejectNote(item.catatanBerkas || '');
                              setRejectModal(item);
                            }}
                            title={isPeriodLocked ? 'Jadwal asisten sudah disahkan' : 'Tolak berkas'}
                            className="btn-danger-outline"
                          >
                            <XIcon className="h-3.5 w-3.5" />
                            Tolak
                          </button>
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
                const isVerified = item.statusBerkas === 'Terverifikasi';
                const schedDisabled = isPeriodLocked || loading || Boolean(item.diumumkan);
                const ivPassed = item.wawancara?.status === 'Lolos';
                const modifiedLate = wasModifiedAfterUpgrading(item);
                return (
                  <div key={item.id} className="card space-y-3 p-4">
                    <div className="flex items-center gap-3">
                      <Avatar name={item.nama} tone="blue" size="sm" />
                      <div className="min-w-0 flex-1 leading-tight">
                        <p className="truncate text-sm font-bold text-[var(--ink-primary)]">
                          {item.nama}
                        </p>
                        <p className="tabular mt-0.5 text-xs text-[var(--ink-secondary)]">
                          {item.nim}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge
                        status={
                          item.statusBerkas === 'Menunggu Verifikasi'
                            ? 'Menunggu'
                            : item.statusBerkas
                        }
                      />
                      {isVerified && ivPassed && <StatusBadge status="Lolos" />}
                      {isVerified && !ivPassed && item.wawancara?.konfirmasi === 'Reschedule' && (
                        <StatusBadge status="Reschedule" />
                      )}
                      {isVerified && !ivPassed && item.wawancara?.konfirmasi === 'Hadir' && (
                        <StatusBadge status="Hadir" />
                      )}
                      {modifiedLate && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-warn-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--status-warn-fg)]">
                          <AlertTriangle className="h-3 w-3" />
                          Jadwal diubah
                        </span>
                      )}
                    </div>

                    {item.statusBerkas === 'Tidak Lolos' && item.catatanBerkas && (
                      <p className="rounded-lg bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-fg)]">
                        Catatan: {item.catatanBerkas}
                      </p>
                    )}

                    {item.wawancara && (
                      <div className="tabular space-y-0.5 rounded-xl bg-[var(--bg-canvas)] px-3 py-2 text-[11px] text-[var(--ink-secondary)]">
                        <p>
                          Wawancara: <strong>{formatIsoDateId(item.wawancara.tanggal)}</strong> ·{' '}
                          {item.wawancara.jam}
                        </p>
                        {item.wawancara.pewawancara && (
                          <p>Pewawancara: {item.wawancara.pewawancara}</p>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewDoc({
                            label: 'CV',
                            owner: item.nama,
                            applicationId: item.id,
                            docType: 'cv',
                            fileMeta: item.cvFile,
                          })
                        }
                        className="btn-ghost-blue w-full"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        CV
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewDoc({
                            label: 'Transkrip',
                            owner: item.nama,
                            applicationId: item.id,
                            docType: 'transkrip',
                            fileMeta: item.transkripFile,
                          })
                        }
                        className="btn-ghost-blue w-full"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Transkrip
                      </button>
                      <button
                        type="button"
                        onClick={() => setCompareModal(item)}
                        className="btn-action w-full"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        Jadwal
                      </button>
                    </div>

                    {isVerified && (
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={schedDisabled}
                          onClick={() => openInterviewModal(item)}
                          className="btn-action w-full"
                        >
                          {item.wawancara ? 'Ubah Wawancara' : 'Atur Wawancara'}
                        </button>
                        <button
                          type="button"
                          disabled={schedDisabled || !item.wawancara || Boolean(busyId)}
                          onClick={() => handleToggleInterviewPassed(item)}
                          className={ivPassed ? 'btn-action w-full' : 'btn-ghost-blue w-full'}
                        >
                          {busyId === `iv-${item.id}`
                            ? '…'
                            : ivPassed
                            ? 'Batal Lolos'
                            : 'Tandai Lolos'}
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2 border-t border-[var(--border-default)] pt-3">
                      <button
                        type="button"
                        disabled={isPeriodLocked || loading || Boolean(busyId) || isVerified}
                        onClick={() => handleApproveBerkas(item)}
                        className="btn-primary min-h-[36px] rounded-lg px-3 py-1.5 text-xs"
                      >
                        <Check className="h-3.5 w-3.5" />
                        {busyId === item.id ? '…' : 'Lolos'}
                      </button>
                      <button
                        type="button"
                        disabled={isPeriodLocked || loading || Boolean(busyId)}
                        onClick={() => {
                          setRejectErr('');
                          setRejectNote(item.catatanBerkas || '');
                          setRejectModal(item);
                        }}
                        className="btn-danger-outline w-full"
                      >
                        <XIcon className="h-3.5 w-3.5" />
                        Tolak
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
          </>
        )}
      </div>

      {/* Real PDF Viewer */}
      <PdfViewerModal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        doc={previewDoc}
      />

      {/* Modal Jadwal Wawancara (Terstruktur + Multi-Pewawancara + Override) */}
      <Modal
        open={Boolean(ivModal)}
        onClose={savingIv ? () => {} : () => setIvModal(null)}
        title={`Jadwal Wawancara · ${ivModal?.nama || ''}`}
      >
        <form onSubmit={handleSaveInterview} className="space-y-4" noValidate>
          {ivErr && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{ivErr}</span>
            </div>
          )}

          <div>
            <label htmlFor="iv-tgl" className="mb-1.5 block text-xs font-semibold">
              Tanggal (Senin–Minggu) *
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
                Jam Mulai *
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
                Jam Selesai *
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
              Ruangan / Platform *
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
                Pewawancara * ({ivForm.pewawancaraIds.length} dipilih)
              </span>
              <span className="text-[10px] text-[var(--ink-muted)]">Koordinator &amp; Asisten Lab aktif</span>
            </div>
            {eligibleInterviewersForModal.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-3 text-xs text-[var(--ink-secondary)]">
                Belum ada akun Koordinator / Asisten Lab aktif yang tersedia.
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
                          className="h-4 w-4 rounded border-[var(--border-strong)] text-[var(--accent-primary)]"
                        />
                        <span className="truncate font-semibold text-[var(--ink-primary)]">
                          {iv.nama}
                        </span>
                      </span>
                      <span className="shrink-0 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--ink-secondary)]">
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
              <p className="flex items-center gap-1.5 font-bold">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Terdeteksi {ivConflicts.length} Bentrok Jadwal
              </p>
              <ul className="list-disc space-y-1 pl-4 text-[11px] leading-relaxed">
                {ivConflicts.map((c, i) => (
                  <li key={`${c.type}-${i}`}>{c.detail}</li>
                ))}
              </ul>
              <div className="pt-1">
                <label htmlFor="iv-ovr" className="mb-1 block text-[11px] font-bold">
                  Alasan Tetap Menyimpan (Wajib, min. 5 karakter) *
                </label>
                <textarea
                  id="iv-ovr"
                  rows={2}
                  maxLength={200}
                  disabled={savingIv}
                  value={ivForm.overrideReason}
                  onChange={(e) => {
                    setIvForm({ ...ivForm, overrideReason: e.target.value });
                    if (ivErr) setIvErr('');
                  }}
                  placeholder="Contoh: Kelas kuliah ditunda / peserta & pewawancara sudah sepakat…"
                  className="input-field resize-none bg-white text-xs text-[var(--ink-primary)]"
                />
              </div>
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={savingIv}
              onClick={() => setIvModal(null)}
              className="btn-outline w-full sm:w-auto"
            >
              Batal
            </button>
            <button type="submit" disabled={savingIv} className="btn-primary w-full sm:w-auto">
              {savingIv
                ? 'Menyimpan…'
                : ivConflicts.length > 0
                ? 'Tetap Simpan (Override)'
                : 'Simpan Jadwal'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Tambah / Edit Sesi Upgrading Massal */}
      <Modal
        open={Boolean(upgModal)}
        onClose={savingUpg ? () => {} : () => setUpgModal(null)}
        title={upgModal?.mode === 'edit' ? 'Edit Sesi Upgrading' : 'Tambah Sesi Upgrading Massal'}
      >
        <form onSubmit={handleSaveUpgrading} className="space-y-4" noValidate>
          {upgErr && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{upgErr}</span>
            </div>
          )}

          <div>
            <label htmlFor="upg-judul" className="mb-1.5 block text-xs font-semibold">
              Judul Sesi *
            </label>
            <input
              id="upg-judul"
              type="text"
              maxLength={80}
              disabled={savingUpg}
              value={upgForm.judul}
              onChange={(e) => {
                setUpgForm({ ...upgForm, judul: e.target.value });
                if (upgErr) setUpgErr('');
              }}
              placeholder="Contoh: Upgrading Hari 1 / Materi Web"
              className="input-field"
              required
            />
          </div>

          <div>
            <label htmlFor="upg-tgl" className="mb-1.5 block text-xs font-semibold">
              Tanggal (Akhir pekan &amp; hari kerja didukung) *
            </label>
            <input
              id="upg-tgl"
              type="date"
              min={
                upgModal?.prevTanggal && upgModal.prevTanggal < todayWib
                  ? upgModal.prevTanggal
                  : todayWib
              }
              disabled={savingUpg}
              value={upgForm.tanggal}
              onChange={(e) => {
                setUpgForm({ ...upgForm, tanggal: e.target.value });
                if (upgErr) setUpgErr('');
              }}
              className="input-field tabular"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="upg-start" className="mb-1.5 block text-xs font-semibold">
                Jam Mulai *
              </label>
              <input
                id="upg-start"
                type="time"
                disabled={savingUpg}
                value={upgForm.jamMulai}
                onChange={(e) => {
                  setUpgForm({ ...upgForm, jamMulai: e.target.value });
                  if (upgErr) setUpgErr('');
                }}
                className="input-field tabular"
                required
              />
            </div>
            <div>
              <label htmlFor="upg-end" className="mb-1.5 block text-xs font-semibold">
                Jam Selesai *
              </label>
              <input
                id="upg-end"
                type="time"
                disabled={savingUpg}
                value={upgForm.jamSelesai}
                onChange={(e) => {
                  setUpgForm({ ...upgForm, jamSelesai: e.target.value });
                  if (upgErr) setUpgErr('');
                }}
                className="input-field tabular"
                required
              />
            </div>
          </div>

          <div>
            <label htmlFor="upg-ruang" className="mb-1.5 block text-xs font-semibold">
              Ruangan / Platform *
            </label>
            <input
              id="upg-ruang"
              type="text"
              maxLength={50}
              disabled={savingUpg}
              value={upgForm.ruang}
              onChange={(e) => {
                setUpgForm({ ...upgForm, ruang: e.target.value });
                if (upgErr) setUpgErr('');
              }}
              placeholder="Lab System Development / Zoom"
              className="input-field"
              required
            />
          </div>

          <div>
            <label htmlFor="upg-note" className="mb-1.5 block text-xs font-semibold">
              Catatan (Opsional)
            </label>
            <input
              id="upg-note"
              type="text"
              maxLength={200}
              disabled={savingUpg}
              value={upgForm.catatan}
              onChange={(e) => setUpgForm({ ...upgForm, catatan: e.target.value })}
              placeholder="Contoh: Bawa laptop & instal VS Code"
              className="input-field"
            />
          </div>

          {/* Live conflict preview box */}
          <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3 text-xs">
            {upgPreviewLoading ? (
              <p className="inline-flex items-center gap-2 text-[var(--ink-secondary)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-primary)]" />
                Mengecek bentrok dengan jadwal pendaftar &amp; ruangan…
              </p>
            ) : upgPreview ? (
              upgPreview.conflicts.length === 0 ? (
                <p className="inline-flex items-center gap-1.5 font-semibold text-[var(--status-success-fg)]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  Aman! Tidak ada bentrok ({upgPreview.totalVerifiedApplicants} pendaftar terverifikasi).
                </p>
              ) : (
                <div className="space-y-2 text-[var(--status-warn-fg)]">
                  <p className="flex items-center gap-1.5 font-bold">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    Terdeteksi {upgPreview.conflicts.length} potensi bentrok
                    {upgPreview.modifiedAfterPublishedCount > 0
                      ? ` (${upgPreview.modifiedAfterPublishedCount} diubah setelah terbit)`
                      : ''}
                  </p>
                  <ul className="max-h-36 list-disc space-y-1 overflow-y-auto pl-4 text-[11px] leading-relaxed">
                    {upgPreview.conflicts.map((c, i) => (
                      <li key={`${c.type}-${i}`}>
                        <span>{c.detail}</span>
                        {c.diubahSetelahTerbit && (
                          <span className="ml-1.5 inline-flex rounded bg-[var(--status-danger-bg)] px-1.5 py-0.5 text-[9px] font-bold text-[var(--status-danger-fg)]">
                            Diubah setelah terbit
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                  <div className="pt-1">
                    <label htmlFor="upg-ovr" className="mb-1 block text-[11px] font-bold">
                      Alasan Tetap Menerbitkan (Wajib, min. 5 karakter) *
                    </label>
                    <textarea
                      id="upg-ovr"
                      rows={2}
                      maxLength={200}
                      disabled={savingUpg}
                      value={upgForm.overrideReason}
                      onChange={(e) => {
                        setUpgForm({ ...upgForm, overrideReason: e.target.value });
                        if (upgErr) setUpgErr('');
                      }}
                      placeholder="Contoh: Mayoritas pendaftar kosong di jam ini; yang bentrok bisa menyusul…"
                      className="input-field resize-none bg-white text-xs text-[var(--ink-primary)]"
                    />
                  </div>
                </div>
              )
            ) : (
              <p className="text-[11px] text-[var(--ink-muted)]">
                Lengkapi tanggal dan jam untuk mengecek bentrok otomatis.
              </p>
            )}
          </div>

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={savingUpg}
              onClick={() => setUpgModal(null)}
              className="btn-outline w-full sm:w-auto"
            >
              Batal
            </button>
            <button type="submit" disabled={savingUpg} className="btn-primary w-full sm:w-auto">
              {savingUpg
                ? 'Menyimpan…'
                : (upgPreview?.conflicts?.length || 0) > 0
                ? 'Terbitkan (Override)'
                : upgModal?.mode === 'edit'
                ? 'Simpan Perubahan'
                : 'Terbitkan Sesi'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Perbandingan Jadwal Kuliah Awal vs Aktif (Anti-Cheat Layer 2) */}
      <Modal
        open={Boolean(compareModal)}
        onClose={() => setCompareModal(null)}
        title={`Jadwal Kuliah · ${compareModal?.nama || ''}`}
        size="xl"
      >
        {compareModal && (
          <div className="space-y-4 text-xs">
            {wasModifiedAfterUpgrading(compareModal) && (
              <div className="flex items-start gap-2 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3.5 py-2.5 font-semibold text-[var(--status-warn-fg)]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p>Jadwal kuliah diubah setelah jadwal upgrading diterbitkan.</p>
                  {compareModal.jadwalChangeReason && (
                    <p className="mt-0.5 font-normal">
                      Alasan pendaftar: {compareModal.jadwalChangeReason}
                    </p>
                  )}
                </div>
              </div>
            )}
            {compareModal.jadwalUpdatedAt && !wasModifiedAfterUpgrading(compareModal) && (
              <p className="text-[11px] text-[var(--ink-secondary)]">
                Terakhir diubah:{' '}
                {new Date(compareModal.jadwalUpdatedAt).toLocaleString('id-ID', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                {compareModal.jadwalChangeReason ? ` — "${compareModal.jadwalChangeReason}"` : ''}
              </p>
            )}
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3.5">
                <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                  Jadwal Saat Mendaftar (Awal)
                </p>
                <ul className="mt-2.5 space-y-1.5">
                  {(compareModal.jadwalAwal || []).length === 0 ? (
                    <li className="text-[var(--ink-muted)]">Tidak ada data snapshot awal.</li>
                  ) : (
                    compareModal.jadwalAwal.map((j, i) => (
                      <li
                        key={i}
                        className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2"
                      >
                        <span className="truncate font-semibold text-[var(--ink-primary)]">
                          {j.mataKuliah}
                        </span>
                        <span className="tabular shrink-0 text-[11px] text-[var(--ink-secondary)]">
                          {j.hari}, {formatTimeDisplay(j.jamMulai, j.jamSelesai)}
                        </span>
                      </li>
                    ))
                  )}
                </ul>
              </div>
              <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3.5">
                <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                  Jadwal Kuliah Aktif Saat Ini
                </p>
                <ul className="mt-2.5 space-y-1.5">
                  {(compareModal.jadwalKuliah || []).length === 0 ? (
                    <li className="text-[var(--ink-muted)]">Belum ada jadwal aktif.</li>
                  ) : (
                    compareModal.jadwalKuliah.map((j, i) => (
                      <li
                        key={j.id || i}
                        className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2"
                      >
                        <span className="truncate font-semibold text-[var(--ink-primary)]">
                          {j.mataKuliah}
                        </span>
                        <span className="tabular shrink-0 text-[11px] text-[var(--ink-secondary)]">
                          {j.hari}, {formatTimeDisplay(j.jamMulai, j.jamSelesai)}
                        </span>
                      </li>
                    ))
                  )}
                </ul>
              </div>
            </div>
            <div className="flex justify-end border-t border-[var(--border-default)] pt-3">
              <button type="button" onClick={() => setCompareModal(null)} className="btn-action">
                Tutup
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Konfirmasi Hapus Sesi Upgrading */}
      <ConfirmModal
        open={Boolean(deleteUpgTarget)}
        onClose={() => setDeleteUpgTarget(null)}
        onConfirm={async () => {
          const target = deleteUpgTarget;
          if (target) await deleteUpgradingSchedule(target.id);
          setDeleteUpgTarget(null);
        }}
        title="Hapus Sesi Upgrading"
        message={`Hapus sesi "${deleteUpgTarget?.judul || ''}" (${deleteUpgTarget?.tanggal ? formatIsoDateId(deleteUpgTarget.tanggal) : ''})?`}
      />

      {/* Modal Tolak Berkas */}
      <Modal
        open={Boolean(rejectModal)}
        onClose={
          savingReject
            ? () => {}
            : () => {
                setRejectModal(null);
                setRejectErr('');
              }
        }
        title={`Tolak Berkas · ${rejectModal?.nama || ''}`}
      >
        <form onSubmit={handleConfirmReject} className="space-y-4">
          {rejectModal?.statusKelulusan === 'Lulus' && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-warn-fg)]"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Peserta berstatus Lulus. Menolak berkas akan membatalkan kelulusan dan menghapus
                seluruh pilihan jadwal mengajarnya di periode ini.
              </span>
            </div>
          )}
          {rejectErr && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{rejectErr}</span>
            </div>
          )}
          <div>
            <label htmlFor="rej-note" className="mb-1.5 block text-xs font-semibold">
              Alasan Penolakan (Opsional)
            </label>
            <textarea
              id="rej-note"
              rows={3}
              maxLength={200}
              disabled={savingReject}
              value={rejectNote}
              onChange={(e) => setRejectNote(e.target.value)}
              placeholder="Contoh: Transkrip belum terbaru."
              className="input-field"
            />
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={savingReject}
              onClick={() => {
                setRejectModal(null);
                setRejectErr('');
              }}
              className="btn-outline w-full sm:w-auto"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={savingReject}
              className="btn-danger-solid w-full sm:w-auto"
            >
              {savingReject ? 'Menyimpan…' : 'Tolak Berkas'}
            </button>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  );
}
