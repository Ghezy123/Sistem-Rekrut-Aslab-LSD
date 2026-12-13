import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Trash2,
  Upload,
  FileText,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  Clock,
  Calendar,
  Plus,
  Eye,
  RefreshCw,
  ScanText,
} from 'lucide-react';
import { PublicLayout } from '../components/Layout';
import { StatusBadge, AlertPopupModal } from '../components/UI';
import PdfViewerModal from '../components/PdfViewerModal';
import {
  useApp,
  HARI_OPTIONS,
  timeToMinutes,
  isTimeOverlap,
} from '../context/AppContext';
import {
  formatShortDateId,
  generateId,
  isValidEmail,
  isValidHumanName,
  isValidUnandNim,
  isValidUnandStudentEmail,
  validateApplicantNimSemester,
  validatePasswordStrength,
  validatePdfFile,
} from '../utils/security';

const MAX_SCHEDULE_ROWS = 30;

export default function PublicPendaftaranPage() {
  const {
    publicPeriod,
    publicPeriodError,
    refreshPublicPeriod,
    submitPublicRegistration,
    scanKrsFile,
    showToast,
  } = useApp();
  const submitLockRef = useRef(false);
  const uploadSeqRef = useRef({ cv: 0, transkrip: 0 });
  const [scanningKrs, setScanningKrs] = useState(false);

  useEffect(() => {
    refreshPublicPeriod();
  }, [refreshPublicPeriod]);

  const isPeriodOpen = publicPeriod?.status === 'Dibuka';

  const [nim, setNim] = useState('');
  const [nama, setNama] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);

  const [jadwalKuliah, setJadwalKuliah] = useState(() => [
    { id: generateId('jk'), mataKuliah: '', hari: 'Senin', jamMulai: '08:00', jamSelesai: '10:00' },
  ]);

  const [cv, setCv] = useState({ fileObj: null, meta: null });
  const [transkrip, setTranskrip] = useState({ fileObj: null, meta: null });
  const [dragKey, setDragKey] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [previewDoc, setPreviewDoc] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [touched, setTouched] = useState({
    nim: false,
    nama: false,
    email: false,
    password: false,
    confirmPassword: false,
  });
  const formLocked = !isPeriodOpen || submitting;

  const nimErr = touched.nim
    ? !isValidUnandNim(nim)
      ? 'NIM wajib tepat 10 digit angka (contoh: 2311521001).'
      : publicPeriod
      ? validateApplicantNimSemester(nim, publicPeriod.nama, publicPeriod.tanggalMulai)
      : ''
    : '';
  const namaErr = touched.nama && !isValidHumanName(nama)
    ? 'Nama lengkap minimal 2 huruf dan tidak boleh mengandung angka.'
    : '';
  const emailErr = touched.email
    ? !isValidEmail(email)
      ? 'Format email tidak valid.'
      : !isValidUnandStudentEmail(email)
      ? 'Email pendaftaran wajib menggunakan @student.unand.ac.id.'
      : ''
    : '';
  const passFieldErr = touched.password ? validatePasswordStrength(password) : '';
  const confirmErr =
    touched.confirmPassword && password !== confirmPassword
      ? 'Konfirmasi kata sandi tidak cocok.'
      : '';

  const validateSchedules = (rows) => {
    if (!rows.length) return 'Minimal 1 jadwal kuliah wajib diisi.';
    // Pass 1: validate every row format & bounds before checking overlaps
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      if (!r.mataKuliah.trim()) return `Mata kuliah baris ${i + 1} belum diisi.`;
      const s = timeToMinutes(r.jamMulai);
      const e = timeToMinutes(r.jamSelesai);
      if (Number.isNaN(s) || Number.isNaN(e)) {
        return `Format jam baris ${i + 1} belum lengkap.`;
      }
      if (s >= e) {
        return `Jam selesai baris ${i + 1} harus setelah jam mulai.`;
      }
    }
    // Pass 2: pairwise conflict check
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      for (let j = i + 1; j < rows.length; j += 1) {
        const other = rows[j];
        if (
          r.hari === other.hari &&
          isTimeOverlap(r.jamMulai, r.jamSelesai, other.jamMulai, other.jamSelesai)
        ) {
          return `"${r.mataKuliah}" bentrok dengan "${other.mataKuliah}" (${r.hari}).`;
        }
      }
    }
    return '';
  };

  const handleScanKrs = async (file) => {
    if (!file || formLocked || scanningKrs) return;
    if (file.size > 10 * 1024 * 1024) {
      return setFormError('Ukuran file KRS maksimal 10 MB.');
    }
    setScanningKrs(true);
    setFormError('');
    try {
      const res = await scanKrsFile(file);
      if (!res.ok) return setFormError(res.error);
      if (!Array.isArray(res.schedules) || res.schedules.length === 0) {
        return setFormError('Tidak ditemukan jadwal kuliah yang terbaca di file KRS. Silakan isi manual.');
      }
      setJadwalKuliah(
        res.schedules.slice(0, MAX_SCHEDULE_ROWS).map((s) => ({
          id: generateId('jk'),
          mataKuliah: s.mataKuliah || '',
          hari: HARI_OPTIONS.includes(s.hari) ? s.hari : 'Senin',
          jamMulai: s.jamMulai || '08:00',
          jamSelesai: s.jamSelesai || '10:00',
        }))
      );
      showToast(`${res.schedules.length} mata kuliah dari KRS berhasil diisi. Periksa kembali jika perlu edit.`);
    } finally {
      setScanningKrs(false);
    }
  };

  const handleAddRow = () => {
    if (formLocked || jadwalKuliah.length >= MAX_SCHEDULE_ROWS) return;
    setJadwalKuliah((prev) => [
      ...prev,
      { id: generateId('jk'), mataKuliah: '', hari: 'Senin', jamMulai: '08:00', jamSelesai: '10:00' },
    ]);
  };

  const handleUpdateRow = (id, field, value) => {
    setJadwalKuliah((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
    if (formError) setFormError('');
  };

  const handleDeleteRow = (id) => {
    if (formLocked) return;
    setJadwalKuliah((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.id !== id)));
    if (formError) setFormError('');
  };

  const processFile = async (slot, file, setter) => {
    if (!file || formLocked) return;
    const seq = (uploadSeqRef.current[slot] || 0) + 1;
    uploadSeqRef.current[slot] = seq;
    const meta = await validatePdfFile(file);
    if (uploadSeqRef.current[slot] !== seq) return;
    setter({ fileObj: meta.valid ? file : null, meta });
    setFormError('');
  };

  const handleDrop = (key, setter) => async (e) => {
    e.preventDefault();
    setDragKey('');
    if (formLocked) return;
    const file = e.dataTransfer?.files?.[0];
    if (file) await processFile(key, file, setter);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitLockRef.current || submitting) return;
    if (!isPeriodOpen || !publicPeriod) {
      return setFormError('Periode pendaftaran sedang ditutup.');
    }
    setTouched({
      nim: true,
      nama: true,
      email: true,
      password: true,
      confirmPassword: true,
    });
    if (!isValidUnandNim(nim)) return setFormError('NIM mahasiswa wajib tepat 10 digit angka.');
    const nimSemErr = validateApplicantNimSemester(nim, publicPeriod.nama, publicPeriod.tanggalMulai);
    if (nimSemErr) return setFormError(nimSemErr);
    if (!isValidHumanName(nama)) {
      return setFormError('Nama lengkap minimal 2 huruf dan tidak boleh mengandung angka.');
    }
    if (!isValidEmail(email)) return setFormError('Format email tidak valid.');
    if (!isValidUnandStudentEmail(email)) {
      return setFormError('Email mahasiswa wajib menggunakan domain @student.unand.ac.id.');
    }
    const passErr = validatePasswordStrength(password);
    if (passErr) return setFormError(passErr);
    if (password !== confirmPassword) {
      return setFormError('Konfirmasi kata sandi tidak cocok.');
    }
    const schedErr = validateSchedules(jadwalKuliah);
    if (schedErr) return setFormError(schedErr);
    if (!cv.fileObj || !cv.meta?.valid) {
      return setFormError('Unggah file CV PDF yang valid (maks 5 MB).');
    }
    if (!transkrip.fileObj || !transkrip.meta?.valid) {
      return setFormError('Unggah file Transkrip Nilai PDF yang valid (maks 5 MB).');
    }

    submitLockRef.current = true;
    setSubmitting(true);
    setFormError('');
    try {
      const res = await submitPublicRegistration({
        nim,
        nama,
        email,
        password,
        periodeId: publicPeriod.id,
        jadwalKuliah,
        cvFileObj: cv.fileObj,
        transkripFileObj: transkrip.fileObj,
      });
      if (!res.ok) {
        setFormError(res.error);
        if (typeof res.error === 'string' && res.error.toLowerCase().includes('ditutup')) {
          refreshPublicPeriod(true);
        }
        return;
      }
      // Clear sensitive PII, passwords & file references immediately after submission
      setNim('');
      setNama('');
      setEmail('');
      setPassword('');
      setConfirmPassword('');
      setShowPass(false);
      setTouched({ nim: false, nama: false, email: false, password: false, confirmPassword: false });
      setCv({ fileObj: null, meta: null });
      setTranskrip({ fileObj: null, meta: null });
      setPreviewDoc(null);
      setReceipt(res.receipt);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const renderUploadZone = (key, label, state, setter, inputId) => {
    const meta = state.meta;
    const isErr = meta && !meta.valid;
    const isOk = meta && meta.valid && state.fileObj;
    const isDragging = dragKey === key;

    return (
      <div className="flex h-full flex-col space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--ink-primary)]">{label}</span>
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">PDF · maks 5 MB</span>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!formLocked) setDragKey(key);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setDragKey('');
          }}
          onDrop={handleDrop(key, setter)}
          className={`flex flex-1 flex-col justify-center rounded-xl border border-dashed p-4 transition ${
            isErr
              ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)]'
              : isDragging
              ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
              : isOk
              ? 'border-[var(--status-success-border)] bg-[var(--status-success-bg)]'
              : 'border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:border-[var(--accent-primary)]'
          }`}
        >
          {meta ? (
            <div className="space-y-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[var(--accent-primary)] shadow-surface">
                  <FileText className={`h-4 w-4 ${isErr ? 'text-[var(--status-danger-fg)]' : ''}`} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-[var(--ink-primary)]">
                    {meta.name}
                  </p>
                  <p className="tabular mt-0.5 flex items-center gap-1 text-[11px] font-medium text-[var(--ink-secondary)]">
                    {isOk && <CheckCircle2 className="h-3 w-3 shrink-0 text-[#157347]" />}
                    <span>{meta.size}</span>
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {isOk && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      setPreviewDoc({ label, fileObj: state.fileObj, fileMeta: meta })
                    }
                    className="btn-ghost-blue flex-1 sm:flex-none"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Lihat
                  </button>
                )}
                <label
                  htmlFor={inputId}
                  className={`btn-action flex-1 sm:flex-none ${
                    formLocked ? 'pointer-events-none opacity-50' : 'cursor-pointer'
                  }`}
                >
                  Ganti
                </label>
                <button
                  type="button"
                  disabled={formLocked}
                  onClick={() => setter({ fileObj: null, meta: null })}
                  className="btn-danger-outline w-9 px-0"
                  aria-label={`Hapus ${label}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <label
              htmlFor={inputId}
              className={`flex flex-col items-center py-4 text-center ${
                !formLocked ? 'cursor-pointer' : 'pointer-events-none cursor-not-allowed opacity-60'
              }`}
            >
              <Upload className="h-5 w-5 text-[var(--accent-primary)]" />
              <span className="mt-2 text-xs font-semibold text-[var(--ink-primary)]">
                Tarik &amp; lepas PDF atau klik pilih
              </span>
            </label>
          )}

          <input
            id={inputId}
            type="file"
            accept=".pdf,application/pdf"
            onChange={(e) => {
              processFile(key, e.target.files?.[0], setter);
              e.target.value = '';
            }}
            disabled={formLocked}
            className="sr-only"
          />
        </div>

        {isErr && (
          <p role="alert" className="text-xs font-semibold text-[var(--status-danger-fg)]">
            {meta.error}
          </p>
        )}
      </div>
    );
  };

  return (
    <PublicLayout>
      <div className="mx-auto max-w-[920px] px-4 py-6 sm:px-6 sm:py-8">
        {receipt ? (
          <section className="card mx-auto max-w-lg space-y-5 p-6 text-center sm:p-8">
            <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]">
              <Clock className="h-6 w-6" aria-hidden="true" />
            </span>

            <div>
              <StatusBadge status="Menunggu Aktivasi" showDot />
              <h1 className="mt-3 text-xl font-bold text-[var(--ink-primary)]">
                Pendaftaran Terkirim
              </h1>
              <p className="mt-1.5 text-[13px] text-[var(--ink-secondary)]">
                Menunggu aktivasi Admin. Setelah aktif, masuk dengan NIM/email yang didaftarkan.
              </p>
            </div>

            <dl className="divide-y divide-[var(--border-default)] rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] text-left text-xs">
              <div className="flex items-start justify-between gap-3 px-4 py-2.5">
                <dt className="shrink-0 text-[var(--ink-secondary)]">NIM</dt>
                <dd className="tabular min-w-0 break-all text-right font-semibold text-[var(--ink-primary)]">
                  {receipt.nim}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3 px-4 py-2.5">
                <dt className="shrink-0 text-[var(--ink-secondary)]">Nama</dt>
                <dd className="min-w-0 break-words text-right font-semibold text-[var(--ink-primary)]">
                  {receipt.nama}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3 px-4 py-2.5">
                <dt className="shrink-0 text-[var(--ink-secondary)]">Email</dt>
                <dd className="min-w-0 break-all text-right font-semibold text-[var(--ink-primary)]">
                  {receipt.email}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3 px-4 py-2.5">
                <dt className="shrink-0 text-[var(--ink-secondary)]">Periode</dt>
                <dd className="min-w-0 break-words text-right font-semibold text-[var(--ink-primary)]">
                  {receipt.periodeNama}
                </dd>
              </div>
            </dl>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-center">
              <Link to="/" className="btn-outline w-full sm:w-auto">
                Kembali ke Beranda
              </Link>
              <Link to="/login" className="btn-primary w-full sm:w-auto">
                Ke Halaman Masuk
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </section>
        ) : !publicPeriod && publicPeriodError ? (
          <section className="card mx-auto my-8 max-w-md space-y-4 p-6 text-center sm:p-8">
            <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]">
              <AlertCircle className="h-6 w-6" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-xl font-bold text-[var(--ink-primary)]">
                Gagal Memuat Status Periode
              </h1>
              <p className="mt-1.5 break-words text-[13px] text-[var(--ink-secondary)]">
                {publicPeriodError}
              </p>
            </div>
            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-center">
              <Link to="/" className="btn-outline w-full sm:w-auto">
                Beranda
              </Link>
              <button
                type="button"
                onClick={() => refreshPublicPeriod(true)}
                className="btn-primary w-full sm:w-auto"
              >
                <RefreshCw className="h-4 w-4" />
                Coba Lagi
              </button>
            </div>
          </section>
        ) : !isPeriodOpen ? (
          <section className="card mx-auto my-8 max-w-md space-y-4 p-6 text-center sm:p-8">
            <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]">
              <Calendar className="h-6 w-6" aria-hidden="true" />
            </span>

            <div>
              <StatusBadge status="Ditutup" showDot />
              <h1 className="mt-3 text-xl font-bold text-[var(--ink-primary)]">
                Bukan Sesi Pendaftaran
              </h1>
              <p className="mt-1.5 text-[13px] text-[var(--ink-secondary)]">
                {publicPeriod
                  ? `Pendaftaran periode ${publicPeriod.nama} sedang ditutup.`
                  : 'Saat ini belum ada periode rekrutmen yang dibuka.'}
              </p>
            </div>

            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-center">
              <Link to="/" className="btn-outline w-full sm:w-auto">
                Beranda
              </Link>
              <Link to="/login" className="btn-primary w-full sm:w-auto">
                Masuk Akun
              </Link>
            </div>
          </section>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="min-w-0">
                <h1 className="text-[22px] font-bold leading-tight tracking-[-0.025em] text-[var(--ink-primary)] sm:text-[26px]">
                  Formulir Pendaftaran Asisten
                </h1>
                <p className="tabular mt-1 text-[13px] text-[var(--ink-secondary)]">
                  Periode {publicPeriod.nama} · {formatShortDateId(publicPeriod.tanggalMulai)} s.d.{' '}
                  {formatShortDateId(publicPeriod.tanggalTutup)}
                </p>
              </div>
              <StatusBadge status="Dibuka" showDot />
            </div>

            <form onSubmit={handleSubmit} className="space-y-5" noValidate>
              <div className="card divide-y divide-[var(--border-default)]">
                {/* 01 Identitas & Akun */}
                <section className="p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[15px] font-bold text-[var(--ink-primary)]">
                      01 · Identitas &amp; Akun
                    </h2>
                    <Link
                      to="/login"
                      className="text-xs font-semibold text-[var(--accent-primary)] hover:underline"
                    >
                      Sudah punya akun? Masuk
                    </Link>
                  </div>

                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="pub-nim" className="mb-1.5 block text-xs font-semibold">
                        NIM
                      </label>
                      <input
                        id="pub-nim"
                        type="text"
                        inputMode="numeric"
                        maxLength={10}
                        value={nim}
                        onBlur={() => setTouched((t) => ({ ...t, nim: true }))}
                        onChange={(e) => {
                          setNim(e.target.value);
                          if (formError) setFormError('');
                        }}
                        placeholder="2411522036"
                        disabled={formLocked}
                        className={`input-field tabular ${nimErr ? 'border-[var(--status-danger-border)]' : ''}`}
                        required
                      />
                      {nimErr && (
                        <p className="mt-1 text-[11px] font-medium text-[var(--status-danger-fg)]">
                          {nimErr}
                        </p>
                      )}
                    </div>
                    <div>
                      <label htmlFor="pub-nama" className="mb-1.5 block text-xs font-semibold">
                        Nama Lengkap
                      </label>
                      <input
                        id="pub-nama"
                        type="text"
                        maxLength={80}
                        value={nama}
                        onBlur={() => setTouched((t) => ({ ...t, nama: true }))}
                        onChange={(e) => {
                          setNama(e.target.value);
                          if (formError) setFormError('');
                        }}
                        placeholder="Nama sesuai KTM"
                        disabled={formLocked}
                        className={`input-field ${namaErr ? 'border-[var(--status-danger-border)]' : ''}`}
                        required
                      />
                      {namaErr && (
                        <p className="mt-1 text-[11px] font-medium text-[var(--status-danger-fg)]">
                          {namaErr}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mt-4">
                    <label htmlFor="pub-email" className="mb-1.5 block text-xs font-semibold">
                      Email UNAND
                    </label>
                    <input
                      id="pub-email"
                      type="email"
                      autoComplete="email"
                      maxLength={100}
                      value={email}
                      onBlur={() => setTouched((t) => ({ ...t, email: true }))}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (formError) setFormError('');
                      }}
                      placeholder="nim_nama@student.unand.ac.id"
                      disabled={formLocked}
                      className={`input-field ${emailErr ? 'border-[var(--status-danger-border)]' : ''}`}
                      required
                    />
                    {emailErr && (
                      <p className="mt-1 text-[11px] font-medium text-[var(--status-danger-fg)]">
                        {emailErr}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="pub-pass" className="mb-1.5 block text-xs font-semibold">
                        Buat Kata Sandi
                      </label>
                      <div className="relative">
                        <input
                          id="pub-pass"
                          type={showPass ? 'text' : 'password'}
                          autoComplete="new-password"
                          maxLength={128}
                          value={password}
                          onBlur={() => setTouched((t) => ({ ...t, password: true }))}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            if (formError) setFormError('');
                          }}
                          placeholder="Min. 8 karakter (huruf & angka)"
                          disabled={formLocked}
                          className={`input-field pr-16 ${passFieldErr ? 'border-[var(--status-danger-border)]' : ''}`}
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowPass((s) => !s)}
                          aria-label={showPass ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                          className="focus-ring absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-primary)] hover:bg-[var(--accent-soft)]"
                        >
                          {showPass ? 'Tutup' : 'Lihat'}
                        </button>
                      </div>
                      {passFieldErr && (
                        <p className="mt-1 text-[11px] font-medium text-[var(--status-danger-fg)]">
                          {passFieldErr}
                        </p>
                      )}
                    </div>
                    <div>
                      <label htmlFor="pub-pass2" className="mb-1.5 block text-xs font-semibold">
                        Konfirmasi Kata Sandi
                      </label>
                      <input
                        id="pub-pass2"
                        type={showPass ? 'text' : 'password'}
                        autoComplete="new-password"
                        maxLength={128}
                        value={confirmPassword}
                        onBlur={() => setTouched((t) => ({ ...t, confirmPassword: true }))}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          if (formError) setFormError('');
                        }}
                        placeholder="Ulangi kata sandi"
                        disabled={formLocked}
                        className={`input-field ${confirmErr ? 'border-[var(--status-danger-border)]' : ''}`}
                        required
                      />
                      {confirmErr && (
                        <p className="mt-1 text-[11px] font-medium text-[var(--status-danger-fg)]">
                          {confirmErr}
                        </p>
                      )}
                    </div>
                  </div>

                  <p className="mt-2.5 text-[11px] text-[var(--ink-muted)]">
                    Akun dapat login setelah diaktifkan Admin.
                  </p>
                </section>

                {/* 02 Jadwal Kuliah */}
                <section className="p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[15px] font-bold text-[var(--ink-primary)]">
                      02 · Jadwal Kuliah Aktif
                    </h2>
                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="pub-scan-krs"
                        className={`btn-outline cursor-pointer ${
                          formLocked || scanningKrs ? 'pointer-events-none opacity-60' : ''
                        }`}
                        title="Auto-isi jadwal dari file KRS (Gambar, PDF, atau Word .docx)"
                      >
                        <ScanText className="h-3.5 w-3.5" />
                        {scanningKrs ? 'Memindai…' : 'Scan KRS'}
                        <input
                          id="pub-scan-krs"
                          type="file"
                          accept=".jpg,.jpeg,.png,.webp,.pdf,.docx"
                          disabled={formLocked || scanningKrs}
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) handleScanKrs(f);
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={handleAddRow}
                        disabled={formLocked || jadwalKuliah.length >= MAX_SCHEDULE_ROWS}
                        className="btn-ghost-blue"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Tambah
                      </button>
                    </div>
                  </div>

                  {/* Desktop Table Rows */}
                  <div className="mt-4 hidden space-y-2.5 md:block">
                    <div className="grid grid-cols-[1fr_128px_118px_118px_38px] items-center gap-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                      <span>Mata Kuliah</span>
                      <span>Hari</span>
                      <span>Mulai</span>
                      <span>Selesai</span>
                      <span />
                    </div>
                    {jadwalKuliah.map((row, idx) => (
                      <div
                        key={row.id}
                        className="grid grid-cols-[1fr_128px_118px_118px_38px] items-center gap-2.5"
                      >
                        <input
                          type="text"
                          maxLength={80}
                          aria-label={`Mata kuliah ${idx + 1}`}
                          value={row.mataKuliah}
                          onChange={(e) => handleUpdateRow(row.id, 'mataKuliah', e.target.value)}
                          placeholder="Nama mata kuliah"
                          disabled={formLocked}
                          className="input-field"
                        />
                        <select
                          aria-label={`Hari ${idx + 1}`}
                          value={row.hari}
                          onChange={(e) => handleUpdateRow(row.id, 'hari', e.target.value)}
                          disabled={formLocked}
                          className="input-field px-2.5"
                        >
                          {HARI_OPTIONS.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                        <input
                          type="time"
                          aria-label={`Mulai ${idx + 1}`}
                          value={row.jamMulai}
                          onChange={(e) => handleUpdateRow(row.id, 'jamMulai', e.target.value)}
                          disabled={formLocked}
                          className="input-field tabular"
                        />
                        <input
                          type="time"
                          aria-label={`Selesai ${idx + 1}`}
                          value={row.jamSelesai}
                          onChange={(e) => handleUpdateRow(row.id, 'jamSelesai', e.target.value)}
                          disabled={formLocked}
                          className="input-field tabular"
                        />
                        <button
                          type="button"
                          onClick={() => handleDeleteRow(row.id)}
                          disabled={formLocked || jadwalKuliah.length <= 1}
                          className="focus-ring inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--status-danger-fg)] transition hover:bg-[var(--status-danger-bg)] disabled:opacity-30"
                          aria-label={`Hapus jadwal ${idx + 1}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>

                  {/* Mobile Cards */}
                  <div className="mt-4 space-y-3 md:hidden">
                    {jadwalKuliah.map((row, idx) => (
                      <div
                        key={row.id}
                        className="space-y-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="tabular text-xs font-bold text-[var(--ink-primary)]">
                            Jadwal {idx + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDeleteRow(row.id)}
                            disabled={formLocked || jadwalKuliah.length <= 1}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)] disabled:opacity-30"
                            aria-label={`Hapus jadwal ${idx + 1}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                        <div>
                          <label
                            htmlFor={`pm-mk-${row.id}`}
                            className="mb-1 block text-[11px] font-semibold text-[var(--ink-secondary)]"
                          >
                            Mata Kuliah
                          </label>
                          <input
                            id={`pm-mk-${row.id}`}
                            type="text"
                            maxLength={80}
                            value={row.mataKuliah}
                            onChange={(e) => handleUpdateRow(row.id, 'mataKuliah', e.target.value)}
                            placeholder="Nama mata kuliah"
                            disabled={formLocked}
                            className="input-field"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`pm-hari-${row.id}`}
                            className="mb-1 block text-[11px] font-semibold text-[var(--ink-secondary)]"
                          >
                            Hari
                          </label>
                          <select
                            id={`pm-hari-${row.id}`}
                            value={row.hari}
                            onChange={(e) => handleUpdateRow(row.id, 'hari', e.target.value)}
                            disabled={formLocked}
                            className="input-field"
                          >
                            {HARI_OPTIONS.map((h) => (
                              <option key={h} value={h}>
                                {h}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label
                              htmlFor={`pm-start-${row.id}`}
                              className="mb-1 block text-[11px] font-semibold text-[var(--ink-secondary)]"
                            >
                              Mulai
                            </label>
                            <input
                              id={`pm-start-${row.id}`}
                              type="time"
                              value={row.jamMulai}
                              onChange={(e) => handleUpdateRow(row.id, 'jamMulai', e.target.value)}
                              disabled={formLocked}
                              className="input-field tabular"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`pm-end-${row.id}`}
                              className="mb-1 block text-[11px] font-semibold text-[var(--ink-secondary)]"
                            >
                              Selesai
                            </label>
                            <input
                              id={`pm-end-${row.id}`}
                              type="time"
                              value={row.jamSelesai}
                              onChange={(e) => handleUpdateRow(row.id, 'jamSelesai', e.target.value)}
                              disabled={formLocked}
                              className="input-field tabular"
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* 03 Berkas PDF Asli */}
                <section className="p-5 sm:p-6">
                  <h2 className="text-[15px] font-bold text-[var(--ink-primary)]">
                    03 · Berkas Wajib
                  </h2>
                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    {renderUploadZone('cv', 'CV', cv, setCv, 'pub-upload-cv')}
                    {renderUploadZone(
                      'transkrip',
                      'Transkrip Nilai',
                      transkrip,
                      setTranskrip,
                      'pub-upload-transkrip'
                    )}
                  </div>
                </section>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-danger-fg)]"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 break-words">{formError}</span>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={!isPeriodOpen || submitting}
                  className="btn-primary w-full sm:w-auto sm:px-6"
                >
                  {submitting ? 'Mengunggah…' : 'Kirim Pendaftaran'}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </form>
          </div>
        )}
      </div>

      <PdfViewerModal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        doc={previewDoc}
      />

      <AlertPopupModal
        open={Boolean(formError)}
        onClose={() => setFormError('')}
        title="Periksa Pendaftaran"
        message={formError}
        tone="danger"
      />
    </PublicLayout>
  );
}
