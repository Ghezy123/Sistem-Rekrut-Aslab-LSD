import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Pencil,
  Trash2,
  Calendar,
  MapPin,
  Lock,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  BookOpen,
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { Modal, ConfirmModal, EmptyState } from '../../components/UI';
import ScheduleCompareModal, {
  getEarliestUpgradingMs,
  isModifiedAfterUpgrading,
} from '../../components/ScheduleCompareModal';
import { useApp, timeToMinutes } from '../../context/AppContext';
import {
  formatIsoDateId,
  getTodayIsoWib,
  isValidIsoDate,
  isValidTime24,
} from '../../utils/security';

export default function UpgradingPage() {
  const {
    applicants,
    upgradingSchedules,
    selectedPeriod,
    selectedPeriodId,
    loading,
    pengesahan,
    previewUpgradingConflicts,
    saveUpgradingSchedule,
    deleteUpgradingSchedule,
  } = useApp();

  const [upgModal, setUpgModal] = useState(null);
  const [upgForm, setUpgForm] = useState({
    judul: 'Upgrading & Magang',
    tanggal: '',
    jamMulai: '09:00',
    jamSelesai: '12:00',
    ruang: 'Lab System Development',
    catatan: '',
  });
  const [upgPreview, setUpgPreview] = useState(null);
  const [upgPreviewLoading, setUpgPreviewLoading] = useState(false);
  const [upgErr, setUpgErr] = useState('');
  const [savingUpg, setSavingUpg] = useState(false);
  const savingUpgRef = useRef(false);
  const previewSeqRef = useRef(0);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [compareModal, setCompareModal] = useState(null);

  const todayWib = getTodayIsoWib();
  const isPeriodLocked = pengesahan.status === 'Disahkan';

  useEffect(() => {
    setUpgModal(null);
    setUpgPreview(null);
    setUpgErr('');
    setDeleteTarget(null);
    setCompareModal(null);
  }, [selectedPeriodId]);

  const verifiedApplicants = useMemo(
    () => applicants.filter((a) => a.statusBerkas === 'Terverifikasi'),
    [applicants]
  );

  const earliestUpgradingMs = useMemo(
    () => getEarliestUpgradingMs(upgradingSchedules),
    [upgradingSchedules]
  );

  const lateModifiedApplicants = useMemo(
    () => verifiedApplicants.filter((a) => isModifiedAfterUpgrading(a, earliestUpgradingMs)),
    [verifiedApplicants, earliestUpgradingMs]
  );

  // Automatic debounced conflict preview inside upgrading modal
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
        confirmConflict: hasConflicts,
      });
      if (!res.ok) {
        if (res.code === 'OVERRIDE_REASON_REQUIRED' && Array.isArray(res.details)) {
          setUpgPreview((prev) => ({
            hari: prev?.hari || '',
            totalVerifiedApplicants: prev?.totalVerifiedApplicants ?? verifiedApplicants.length,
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

  return (
    <DashboardLayout
      role="koordinator"
      title="Upgrading & Magang"
      subtitle={selectedPeriod?.nama ? `Periode ${selectedPeriod.nama}` : undefined}
      headerRight={
        <button
          type="button"
          disabled={isPeriodLocked || !selectedPeriod || loading}
          onClick={() => openUpgradingModal(null)}
          className="btn-primary"
        >
          <Plus className="h-4 w-4" />
          Tambah Sesi
        </button>
      }
    >
      <div className="space-y-5">
        {isPeriodLocked && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-success-fg)]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>Terkunci — jadwal periode ini sudah disahkan.</span>
          </div>
        )}

        {upgradingSchedules.length === 0 ? (
          <EmptyState
            title="Belum ada sesi upgrading"
            description={`Jadwal yang diterbitkan berlaku untuk semua pendaftar terverifikasi (${verifiedApplicants.length} orang).`}
            action={
              !isPeriodLocked && selectedPeriod ? (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => openUpgradingModal(null)}
                  className="btn-primary"
                >
                  <Plus className="h-4 w-4" />
                  Tambah Sesi
                </button>
              ) : null
            }
          />
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-secondary)]">
              <span className="tabular">
                {upgradingSchedules.length} sesi · berlaku untuk {verifiedApplicants.length} peserta
                terverifikasi
              </span>
              <span className="text-[11px] text-[var(--ink-muted)]">
                Info bentrok bukan izin otomatis tidak hadir.
              </span>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {upgradingSchedules.map((sesi) => (
                <article
                  key={sesi.id}
                  className="card flex flex-col justify-between gap-4 p-5 text-xs"
                >
                  <div className="space-y-2">
                    <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                      {sesi.judul}
                    </h2>
                    <div className="space-y-1 text-[var(--ink-secondary)]">
                      <p className="tabular flex items-center gap-2 font-medium">
                        <Calendar className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
                        <span>
                          {formatIsoDateId(sesi.tanggal)} · {sesi.jam}
                        </span>
                      </p>
                      <p className="flex items-center gap-2">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
                        <span>{sesi.ruang}</span>
                      </p>
                    </div>
                    {sesi.catatan && (
                      <p className="rounded-lg bg-[var(--bg-canvas)] px-3 py-2 text-[11px] text-[var(--ink-secondary)]">
                        {sesi.catatan}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-1.5 border-t border-[var(--border-default)] pt-3">
                    <button
                      type="button"
                      disabled={isPeriodLocked || loading}
                      onClick={() => openUpgradingModal(sesi)}
                      className="btn-ghost-blue"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={isPeriodLocked || loading}
                      onClick={() => setDeleteTarget(sesi)}
                      className="btn-danger-outline"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Hapus
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </div>
        )}

        {/* Anti-cheat summary: only appears when a participant edits class schedule after publish */}
        {lateModifiedApplicants.length > 0 && (
          <section className="card space-y-3 p-5">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--status-warn-fg)]" />
              <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                Jadwal Kuliah Diubah Setelah Terbit ({lateModifiedApplicants.length})
              </h2>
            </div>
            <div className="divide-y divide-[var(--border-default)]">
              {lateModifiedApplicants.map((app) => (
                <div
                  key={app.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-[var(--ink-primary)]">
                      {app.nama}{' '}
                      <span className="tabular font-normal text-[var(--ink-muted)]">
                        · {app.nim}
                      </span>
                    </p>
                    {app.jadwalChangeReason && (
                      <p className="mt-0.5 truncate text-[11px] text-[var(--ink-secondary)]">
                        Alasan: {app.jadwalChangeReason}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setCompareModal(app)}
                    className="btn-action"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    Bandingkan
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* Modal Tambah / Edit Sesi Upgrading */}
      <Modal
        open={Boolean(upgModal)}
        onClose={savingUpg ? () => {} : () => setUpgModal(null)}
        title={upgModal?.mode === 'edit' ? 'Edit Sesi Upgrading' : 'Tambah Sesi Upgrading'}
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
              Judul Sesi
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
              Tanggal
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
                Jam Mulai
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
                Jam Selesai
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
              Ruangan / Platform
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
                Mengecek bentrok…
              </p>
            ) : upgPreview ? (
              upgPreview.conflicts.length === 0 ? (
                <p className="inline-flex items-center gap-1.5 font-semibold text-[var(--status-success-fg)]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  Tidak ada bentrok ({upgPreview.totalVerifiedApplicants} peserta).
                </p>
              ) : (
                <div className="space-y-2 text-[var(--status-warn-fg)]">
                  <p className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    {upgPreview.conflicts.length} bentrok terdeteksi
                    {upgPreview.modifiedAfterPublishedCount > 0
                      ? ` (${upgPreview.modifiedAfterPublishedCount} diubah setelah terbit)`
                      : ''}
                  </p>
                  <ul className="max-h-36 list-disc space-y-1 overflow-y-auto pl-4 text-[11px] leading-relaxed">
                    {upgPreview.conflicts.map((c, i) => (
                      <li key={`${c.type}-${i}`}>
                        <span>{c.detail}</span>
                        {c.diubahSetelahTerbit && (
                          <span className="chip-danger ml-1.5">Diubah setelah terbit</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )
            ) : (
              <p className="text-[11px] text-[var(--ink-muted)]">
                Isi tanggal &amp; jam untuk cek bentrok.
              </p>
            )}
          </div>

          <div className="modal-footer">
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
                ? upgModal?.mode === 'edit'
                  ? 'Tetap Simpan'
                  : 'Tetap Terbitkan'
                : upgModal?.mode === 'edit'
                ? 'Simpan Perubahan'
                : 'Terbitkan Sesi'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          const target = deleteTarget;
          if (target) await deleteUpgradingSchedule(target.id);
          setDeleteTarget(null);
        }}
        title="Hapus Sesi Upgrading"
        message={`Hapus sesi "${deleteTarget?.judul || ''}" (${deleteTarget?.tanggal ? formatIsoDateId(deleteTarget.tanggal) : ''})?`}
      />

      <ScheduleCompareModal
        applicant={compareModal}
        onClose={() => setCompareModal(null)}
        modifiedAfterUpgrading={isModifiedAfterUpgrading(compareModal, earliestUpgradingMs)}
      />
    </DashboardLayout>
  );
}
