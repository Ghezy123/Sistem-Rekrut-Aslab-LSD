import React, { useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { Modal } from './UI';
import { useApp } from '../context/AppContext';
import { isValidEmail, validatePasswordStrength } from '../utils/security';

export default function ProfileModal({ open, onClose }) {
  const { currentUser, updateProfile } = useApp();
  const [nama, setNama] = useState('');
  const [email, setEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open && currentUser) {
      setNama(currentUser.nama || '');
      setEmail(currentUser.email || '');
      setCurrentPassword('');
      setNewPassword('');
      setError('');
    }
  }, [open, currentUser]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!nama.trim()) return setError('Nama wajib diisi.');
    if (!isValidEmail(email)) return setError('Format email tidak valid.');
    if (newPassword) {
      if (!currentPassword) return setError('Masukkan kata sandi saat ini.');
      const passErr = validatePasswordStrength(newPassword);
      if (passErr) return setError(passErr);
    }

    setSaving(true);
    setError('');
    const res = await updateProfile({
      nama,
      email,
      currentPassword: newPassword ? currentPassword : undefined,
      newPassword: newPassword || undefined,
    });
    setSaving(false);
    if (!res.ok) return setError(res.error);
    onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title="Pengaturan Akun">
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-medium text-[var(--status-danger-fg)]"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
            NIM / NIP
          </label>
          <input type="text" value={currentUser?.nimNip || ''} disabled className="input-field font-mono" />
        </div>

        <div>
          <label htmlFor="prof-nama" className="mb-1 block text-xs font-semibold">
            Nama Lengkap
          </label>
          <input
            id="prof-nama"
            type="text"
            value={nama}
            onChange={(e) => setNama(e.target.value)}
            className="input-field"
          />
        </div>

        <div>
          <label htmlFor="prof-email" className="mb-1 block text-xs font-semibold">
            Email
          </label>
          <input
            id="prof-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="input-field"
          />
        </div>

        <div className="space-y-3 border-t border-[var(--border-default)] pt-4">
          <p className="text-xs font-bold text-[var(--ink-primary)]">Ganti Password (Opsional)</p>
          <input
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Password saat ini"
            className="input-field"
          />
          <input
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Password baru (min. 8 karakter, huruf & angka)"
            className="input-field"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-outline text-xs">
            Batal
          </button>
          <button type="submit" disabled={saving} className="btn-primary text-xs">
            {saving ? 'Menyimpan…' : 'Simpan'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
