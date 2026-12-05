import React, { useState } from 'react';
import { AlertCircle, Plus, Search, Pencil, KeyRound, Trash2 } from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge, Modal, ConfirmModal, Avatar, EmptyState } from '../../components/UI';
import { useApp } from '../../context/AppContext';
import {
  isValidEmail,
  isValidNimNip,
  validatePasswordStrength,
} from '../../utils/security';

const ROLE_LABELS = {
  mahasiswa: 'Mahasiswa/Asisten',
  koordinator: 'Koordinator Lab',
  kepala: 'Kepala Laboratorium',
  admin: 'Admin',
};

export default function KelolaAkunPage() {
  const { currentUser, users, addUser, updateUser, resetUserPassword, deleteUser } = useApp();
  const [query, setQuery] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [resetTarget, setResetTarget] = useState(null);
  const [newPassword, setNewPassword] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    nimNip: '',
    nama: '',
    email: '',
    role: 'mahasiswa',
    password: '',
  });

  const filtered = users.filter(
    (u) =>
      u.nama.toLowerCase().includes(query.toLowerCase()) ||
      u.email.toLowerCase().includes(query.toLowerCase()) ||
      u.nimNip.toLowerCase().includes(query.toLowerCase())
  );

  const handleSubmitAdd = async (e) => {
    e.preventDefault();
    if (!isValidNimNip(form.nimNip)) return setError('NIM/NIP 4–24 karakter alfanumerik.');
    if (!form.nama.trim()) return setError('Nama lengkap wajib diisi.');
    if (!isValidEmail(form.email)) return setError('Format email tidak valid.');
    const passErr = validatePasswordStrength(form.password);
    if (passErr) return setError(passErr);

    setSaving(true);
    const res = await addUser(form);
    setSaving(false);
    if (!res.ok) return setError(res.error);

    setForm({ nimNip: '', nama: '', email: '', role: 'mahasiswa', password: '' });
    setError('');
    setAddOpen(false);
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editing) return;
    if (!isValidNimNip(editing.nimNip)) return setError('NIM/NIP tidak valid.');
    if (!editing.nama.trim()) return setError('Nama wajib diisi.');
    if (!isValidEmail(editing.email)) return setError('Format email tidak valid.');

    setSaving(true);
    const res = await updateUser(editing.id, {
      nimNip: editing.nimNip,
      nama: editing.nama,
      email: editing.email,
      role: editing.role,
    });
    setSaving(false);
    if (!res.ok) return setError(res.error);
    setError('');
    setEditing(null);
  };

  const handleConfirmReset = async (e) => {
    e.preventDefault();
    if (!resetTarget) return;
    const passErr = validatePasswordStrength(newPassword);
    if (passErr) return setError(passErr);

    setSaving(true);
    const res = await resetUserPassword(resetTarget.id, newPassword);
    setSaving(false);
    if (!res.ok) return setError(res.error);
    setError('');
    setNewPassword('');
    setResetTarget(null);
  };

  return (
    <DashboardLayout
      role="admin"
      title="Manajemen Akun"
      subtitle="Kelola akun & peran pengguna RekrutAslab."
      headerRight={
        <button
          type="button"
          onClick={() => {
            setError('');
            setAddOpen(true);
          }}
          className="btn-primary text-xs"
        >
          <Plus className="h-4 w-4" />
          Tambah Akun Baru
        </button>
      }
    >
      <div className="space-y-5">
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari nama, NIM, atau email..."
            className="input-field pl-10"
          />
        </div>

        {filtered.length === 0 ? (
          <EmptyState title="Tidak ada akun ditemukan" />
        ) : (
          <>
            <section className="card hidden overflow-hidden md:block">
              <div className="grid grid-cols-[1.45fr_1.35fr_170px_210px] border-b border-[var(--border-default)] bg-[var(--bg-canvas)] px-6 py-3.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                <span>Nama Lengkap</span>
                <span>Email</span>
                <span>Role</span>
                <span className="text-right">Aksi</span>
              </div>

              <div className="divide-y divide-[var(--border-default)]">
                {filtered.map((u) => {
                  const isSelf = u.id === currentUser?.id;
                  return (
                    <div
                      key={u.id}
                      className="grid grid-cols-[1.45fr_1.35fr_170px_210px] items-center gap-3 px-6 py-4 text-sm transition hover:bg-[var(--bg-canvas)]"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar name={u.nama} tone="blue" />
                        <div className="min-w-0">
                          <p className="truncate font-display font-bold text-[var(--ink-primary)]">
                            {u.nama}
                          </p>
                          <p className="font-mono tabular text-xs text-[var(--ink-secondary)]">
                            {u.nimNip}
                          </p>
                        </div>
                      </div>
                      <span className="truncate text-xs text-[var(--ink-secondary)]">{u.email}</span>
                      <div>
                        <StatusBadge status={ROLE_LABELS[u.role]} />
                      </div>
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setError('');
                            setEditing({ ...u });
                          }}
                          className="btn-ghost-blue px-2.5"
                          title="Edit akun"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setError('');
                            setNewPassword('');
                            setResetTarget(u);
                          }}
                          className="btn-outline min-h-[38px] px-2.5 py-1.5 text-xs"
                          title="Reset password"
                          aria-label={`Reset password ${u.nama}`}
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isSelf}
                          onClick={() => setDeleteTarget(u)}
                          className="btn-danger-outline px-2.5"
                          title={isSelf ? 'Tidak dapat hapus akun sendiri' : 'Hapus akun'}
                          aria-label={`Hapus ${u.nama}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="space-y-3 md:hidden">
              {filtered.map((u) => {
                const isSelf = u.id === currentUser?.id;
                return (
                  <div key={u.id} className="card space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Avatar name={u.nama} tone="blue" size="sm" />
                        <div className="min-w-0">
                          <p className="truncate font-display text-sm font-bold">{u.nama}</p>
                          <p className="font-mono tabular text-xs text-[var(--ink-secondary)]">
                            {u.nimNip}
                          </p>
                        </div>
                      </div>
                      <StatusBadge status={ROLE_LABELS[u.role]} />
                    </div>
                    <p className="truncate text-xs text-[var(--ink-secondary)]">{u.email}</p>
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setError('');
                          setEditing({ ...u });
                        }}
                        className="btn-ghost-blue w-full"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setError('');
                          setNewPassword('');
                          setResetTarget(u);
                        }}
                        className="btn-outline min-h-[38px] w-full text-xs"
                      >
                        Reset
                      </button>
                      <button
                        type="button"
                        disabled={isSelf}
                        onClick={() => setDeleteTarget(u)}
                        className="btn-danger-outline w-full"
                      >
                        Hapus
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
          </>
        )}
      </div>

      {/* Modal Tambah Akun */}
      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Tambah Akun Baru">
        <form onSubmit={handleSubmitAdd} className="space-y-4" noValidate>
          {error && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-medium text-[var(--status-danger-fg)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="add-nim" className="mb-1 block text-xs font-semibold">
                NIM / NIP
              </label>
              <input
                id="add-nim"
                type="text"
                value={form.nimNip}
                onChange={(e) => setForm({ ...form, nimNip: e.target.value })}
                placeholder="NIM atau NIP"
                className="input-field font-mono"
              />
            </div>
            <div>
              <label htmlFor="add-role" className="mb-1 block text-xs font-semibold">
                Peran
              </label>
              <select
                id="add-role"
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
                className="input-field"
              >
                <option value="mahasiswa">Mahasiswa/Asisten</option>
                <option value="koordinator">Koordinator Lab</option>
                <option value="kepala">Kepala Laboratorium</option>
                <option value="admin">Admin</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="add-nama" className="mb-1 block text-xs font-semibold">
              Nama Lengkap
            </label>
            <input
              id="add-nama"
              type="text"
              value={form.nama}
              onChange={(e) => setForm({ ...form, nama: e.target.value })}
              placeholder="Nama lengkap"
              className="input-field"
            />
          </div>

          <div>
            <label htmlFor="add-email" className="mb-1 block text-xs font-semibold">
              Email
            </label>
            <input
              id="add-email"
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="nama@lsd.ac.id"
              className="input-field"
            />
          </div>

          <div>
            <label htmlFor="add-password" className="mb-1 block text-xs font-semibold">
              Password Awal
            </label>
            <input
              id="add-password"
              type="password"
              autoComplete="new-password"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              placeholder="Min. 8 karakter (huruf & angka)"
              className="input-field"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAddOpen(false)} className="btn-outline text-xs">
              Batal
            </button>
            <button type="submit" disabled={saving} className="btn-primary text-xs">
              {saving ? 'Menyimpan…' : 'Simpan'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Edit Akun */}
      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title="Edit Akun">
        {editing && (
          <form onSubmit={handleSaveEdit} className="space-y-4">
            {error && (
              <div role="alert" className="rounded-xl bg-[var(--status-danger-bg)] px-3 py-2 text-xs font-medium text-[var(--status-danger-fg)]">
                {error}
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="edit-nim" className="mb-1 block text-xs font-semibold">
                  NIM / NIP
                </label>
                <input
                  id="edit-nim"
                  type="text"
                  value={editing.nimNip}
                  onChange={(e) => setEditing({ ...editing, nimNip: e.target.value })}
                  className="input-field font-mono"
                />
              </div>
              <div>
                <label htmlFor="edit-role" className="mb-1 block text-xs font-semibold">
                  Peran
                </label>
                <select
                  id="edit-role"
                  value={editing.role}
                  onChange={(e) => setEditing({ ...editing, role: e.target.value })}
                  className="input-field"
                >
                  <option value="mahasiswa">Mahasiswa/Asisten</option>
                  <option value="koordinator">Koordinator Lab</option>
                  <option value="kepala">Kepala Laboratorium</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
            </div>
            <div>
              <label htmlFor="edit-nama" className="mb-1 block text-xs font-semibold">
                Nama Lengkap
              </label>
              <input
                id="edit-nama"
                type="text"
                value={editing.nama}
                onChange={(e) => setEditing({ ...editing, nama: e.target.value })}
                className="input-field"
              />
            </div>
            <div>
              <label htmlFor="edit-email" className="mb-1 block text-xs font-semibold">
                Email
              </label>
              <input
                id="edit-email"
                type="email"
                value={editing.email}
                onChange={(e) => setEditing({ ...editing, email: e.target.value })}
                className="input-field"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditing(null)} className="btn-outline text-xs">
                Batal
              </button>
              <button type="submit" disabled={saving} className="btn-primary text-xs">
                {saving ? 'Menyimpan…' : 'Simpan'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal Reset Password Nyata */}
      <Modal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title={`Reset Password · ${resetTarget?.nama || ''}`}
      >
        <form onSubmit={handleConfirmReset} className="space-y-4">
          {error && (
            <div role="alert" className="rounded-xl bg-[var(--status-danger-bg)] px-3 py-2 text-xs font-medium text-[var(--status-danger-fg)]">
              {error}
            </div>
          )}
          <div>
            <label htmlFor="rst-pass" className="mb-1 block text-xs font-semibold">
              Password Baru
            </label>
            <input
              id="rst-pass"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Min. 8 karakter (huruf & angka)"
              className="input-field"
              required
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setResetTarget(null)} className="btn-outline text-xs">
              Batal
            </button>
            <button type="submit" disabled={saving} className="btn-primary text-xs">
              {saving ? 'Menyimpan…' : 'Simpan Password'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (target) await deleteUser(target.id);
        }}
        title="Hapus Akun"
        message={`Hapus akun "${deleteTarget?.nama || ''}" (${deleteTarget?.nimNip || ''})?`}
      />
    </DashboardLayout>
  );
}
