import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Camera, Loader2, Trash2 } from 'lucide-react';
import { Avatar, Modal } from './UI';
import AvatarCropModal from './AvatarCropModal';
import { useApp } from '../context/AppContext';
import {
  isValidEmail,
  isValidHumanName,
  isValidUnandStudentEmail,
  validateAvatarSourceFile,
  validatePasswordStrength,
} from '../utils/security';

export default function ProfileModal({ open, onClose }) {
  const { currentUser, updateProfile, uploadAvatar, deleteAvatar } = useApp();
  const [nama, setNama] = useState('');
  const [email, setEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [cropFile, setCropFile] = useState(null);
  const [error, setError] = useState('');
  const [touched, setTouched] = useState({ nama: false, email: false, newPassword: false });
  const wasOpenRef = useRef(false);
  const savingRef = useRef(false);
  const avatarBusyRef = useRef(false);
  const fileInputRef = useRef(null);

  const isMahasiswa = currentUser?.role === 'mahasiswa';
  const emailChanged =
    email.trim().toLowerCase() !== String(currentUser?.email || '').trim().toLowerCase();

  const namaErr = touched.nama && !isValidHumanName(nama)
    ? 'Nama lengkap minimal 2 huruf (tanpa angka atau simbol aneh).'
    : '';
  const emailErr = touched.email
    ? !isValidEmail(email)
      ? 'Format email tidak valid.'
      : isMahasiswa && emailChanged && !isValidUnandStudentEmail(email)
      ? 'Email mahasiswa wajib menggunakan @student.unand.ac.id.'
      : ''
    : '';
  const passFieldErr = touched.newPassword && newPassword ? validatePasswordStrength(newPassword) : '';

  useEffect(() => {
    if (open && !wasOpenRef.current && currentUser) {
      setNama(currentUser.nama || '');
      setEmail(currentUser.email || '');
      setCurrentPassword('');
      setNewPassword('');
      setError('');
      setTouched({ nama: false, email: false, newPassword: false });
    } else if (!open && wasOpenRef.current) {
      setCurrentPassword('');
      setNewPassword('');
      setError('');
      setCropFile(null);
      setTouched({ nama: false, email: false, newPassword: false });
      savingRef.current = false;
      setSaving(false);
      avatarBusyRef.current = false;
      setAvatarBusy(false);
    }
    wasOpenRef.current = open;
  }, [open, currentUser]);

  const anyBusy = saving || avatarBusy;

  const handlePickPhoto = async (e) => {
    const picked = e.target.files?.[0] || null;
    e.target.value = '';
    if (!picked || savingRef.current || avatarBusyRef.current) return;
    setError('');
    const check = await validateAvatarSourceFile(picked);
    if (!check.valid) {
      setError(check.error);
      return;
    }
    setCropFile(picked);
  };

  const handleConfirmCrop = async (croppedFile) => {
    if (avatarBusyRef.current || savingRef.current) return;
    avatarBusyRef.current = true;
    setAvatarBusy(true);
    setError('');
    try {
      const res = await uploadAvatar(croppedFile);
      if (res.ok) {
        setCropFile(null);
      } else {
        setError(res.error || 'Gagal mengunggah foto profil.');
        setCropFile(null);
      }
    } finally {
      avatarBusyRef.current = false;
      setAvatarBusy(false);
    }
  };

  const handleDeletePhoto = async () => {
    if (!currentUser?.avatarUrl || avatarBusyRef.current || savingRef.current) return;
    avatarBusyRef.current = true;
    setAvatarBusy(true);
    setError('');
    try {
      const res = await deleteAvatar();
      if (!res.ok) {
        setError(res.error || 'Gagal menghapus foto profil.');
      }
    } finally {
      avatarBusyRef.current = false;
      setAvatarBusy(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (savingRef.current || saving || avatarBusyRef.current || avatarBusy) return;
    setTouched({ nama: true, email: true, newPassword: Boolean(newPassword) });
    if (!isValidHumanName(nama)) {
      return setError('Nama lengkap minimal 2 huruf (tanpa angka atau simbol aneh).');
    }
    if (!isValidEmail(email)) return setError('Format email tidak valid.');
    if (isMahasiswa && emailChanged && !isValidUnandStudentEmail(email)) {
      return setError('Email mahasiswa wajib menggunakan @student.unand.ac.id.');
    }
    if (newPassword) {
      if (!currentPassword) return setError('Masukkan kata sandi saat ini.');
      const passErr = validatePasswordStrength(newPassword);
      if (passErr) return setError(passErr);
      if (newPassword === currentPassword) {
        return setError('Password baru harus berbeda dari password saat ini.');
      }
    }

    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      const res = await updateProfile({
        nama,
        email,
        currentPassword: newPassword ? currentPassword : undefined,
        newPassword: newPassword || undefined,
      });
      if (!res.ok) return setError(res.error);
      onClose();
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <>
      <Modal open={open} onClose={anyBusy ? () => {} : onClose} title="Pengaturan Akun">
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {error && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Foto Profil */}
          <div className="flex flex-wrap items-center gap-3.5 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3.5">
            <Avatar
              name={nama || currentUser?.nama || ''}
              src={currentUser?.avatarUrl}
              tone="solid"
              size="xl"
            />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="leading-tight">
                <p className="text-xs font-semibold text-[var(--ink-primary)]">Foto Profil</p>
                <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                  JPG, PNG, atau WebP · maks. 2 MB
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handlePickPhoto}
                  disabled={anyBusy}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={anyBusy}
                  onClick={() => fileInputRef.current?.click()}
                  className="btn-action"
                >
                  {avatarBusy && !cropFile ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Camera className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                  )}
                  <span>{currentUser?.avatarUrl ? 'Ubah Foto' : 'Tambah Foto'}</span>
                </button>
                {currentUser?.avatarUrl && (
                  <button
                    type="button"
                    disabled={anyBusy}
                    onClick={handleDeletePhoto}
                    className="btn-danger-outline"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Hapus</span>
                  </button>
                )}
              </div>
            </div>
          </div>

        <div>
          <label htmlFor="prof-nim" className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]">
            NIM / NIP
          </label>
          <input
            id="prof-nim"
            type="text"
            value={currentUser?.nimNip || ''}
            disabled
            className="input-field tabular"
          />
        </div>

        <div>
          <label htmlFor="prof-nama" className="mb-1.5 block text-xs font-semibold text-[var(--ink-primary)]">
            Nama Lengkap
          </label>
          <input
            id="prof-nama"
            type="text"
            maxLength={80}
            disabled={anyBusy}
            value={nama}
            onBlur={() => setTouched((t) => ({ ...t, nama: true }))}
            onChange={(e) => {
              setNama(e.target.value);
              if (error) setError('');
            }}
            className={`input-field ${namaErr ? 'border-[var(--status-danger-border)]' : ''}`}
          />
          {namaErr && <p className="mt-1 text-[11px] font-medium text-[var(--status-danger-fg)]">{namaErr}</p>}
        </div>

        <div>
          <label htmlFor="prof-email" className="mb-1.5 block text-xs font-semibold text-[var(--ink-primary)]">
            Email
          </label>
          <input
            id="prof-email"
            type="email"
            maxLength={100}
            disabled={anyBusy}
            value={email}
            onBlur={() => setTouched((t) => ({ ...t, email: true }))}
            onChange={(e) => {
              setEmail(e.target.value);
              if (error) setError('');
            }}
            className={`input-field ${emailErr ? 'border-[var(--status-danger-border)]' : ''}`}
          />
          {emailErr && <p className="mt-1 text-[11px] font-medium text-[var(--status-danger-fg)]">{emailErr}</p>}
        </div>

        <div className="space-y-3 border-t border-[var(--border-default)] pt-4">
          <p className="text-xs font-bold text-[var(--ink-primary)]">Ganti Password (Opsional)</p>
          <div>
            <label htmlFor="prof-cur-pass" className="mb-1 block text-[11px] font-semibold text-[var(--ink-secondary)]">
              Password Saat Ini
            </label>
            <input
              id="prof-cur-pass"
              type="password"
              maxLength={128}
              disabled={anyBusy}
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => {
                setCurrentPassword(e.target.value);
                if (error) setError('');
              }}
              placeholder="Masukkan password saat ini"
              className="input-field"
            />
          </div>
          <div>
            <label htmlFor="prof-new-pass" className="mb-1 block text-[11px] font-semibold text-[var(--ink-secondary)]">
              Password Baru
            </label>
            <input
              id="prof-new-pass"
              type="password"
              maxLength={128}
              disabled={anyBusy}
              autoComplete="new-password"
              value={newPassword}
              onBlur={() => setTouched((t) => ({ ...t, newPassword: true }))}
              onChange={(e) => {
                setNewPassword(e.target.value);
                if (error) setError('');
              }}
              placeholder="Min. 8 karakter (huruf & angka)"
              className={`input-field ${passFieldErr ? 'border-[var(--status-danger-border)]' : ''}`}
            />
            {passFieldErr && (
              <p className="mt-1 text-[11px] font-medium text-[var(--status-danger-fg)]">{passFieldErr}</p>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <button
            type="button"
            disabled={anyBusy}
            onClick={onClose}
            className="btn-outline w-full sm:w-auto"
          >
            Batal
          </button>
          <button type="submit" disabled={anyBusy} className="btn-primary w-full sm:w-auto">
            {saving ? 'Menyimpan…' : 'Simpan'}
          </button>
        </div>
      </form>
      </Modal>

      <AvatarCropModal
        open={Boolean(cropFile)}
        file={cropFile}
        busy={avatarBusy}
        onClose={() => !avatarBusy && setCropFile(null)}
        onConfirm={handleConfirmCrop}
      />
    </>
  );
}
