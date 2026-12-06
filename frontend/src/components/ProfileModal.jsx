import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { Modal } from './UI';
import { useApp } from '../context/AppContext';
import {
  isValidEmail,
  isValidHumanName,
  isValidUnandStudentEmail,
  validatePasswordStrength,
} from '../utils/security';

export default function ProfileModal({ open, onClose }) {
  const { currentUser, updateProfile } = useApp();
  const [nama, setNama] = useState('');
  const [email, setEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [touched, setTouched] = useState({ nama: false, email: false, newPassword: false });
  const wasOpenRef = useRef(false);
  const savingRef = useRef(false);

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
      setTouched({ nama: false, email: false, newPassword: false });
      savingRef.current = false;
      setSaving(false);
    }
    wasOpenRef.current = open;
  }, [open, currentUser]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (savingRef.current || saving) return;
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
    <Modal open={open} onClose={saving ? () => {} : onClose} title="Pengaturan Akun">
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
            disabled={saving}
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
            disabled={saving}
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
              disabled={saving}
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
              disabled={saving}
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

        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="btn-outline w-full sm:w-auto"
          >
            Batal
          </button>
          <button type="submit" disabled={saving} className="btn-primary w-full sm:w-auto">
            {saving ? 'Menyimpan…' : 'Simpan'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
