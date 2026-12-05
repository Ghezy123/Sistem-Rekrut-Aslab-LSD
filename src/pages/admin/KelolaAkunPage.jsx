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

  const q = query.trim().toLowerCase();
  const filtered = users.filter(
    (u) =>
      u.nama.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.nimNip.toLowerCase().includes(q)
  );

  const handleSubmitAdd = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!isValidNimNip(form.nimNip)) return setError('NIM/NIP 4–24 karakter alfanumerik.');
    if (!form.nama.trim()) return setError('Nama lengkap wajib diisi.');
    if (!isValidEmail(form.email)) return setError('Format email tidak valid.');
    const passErr = validatePasswordStrength(form.password);
    if (passErr) return setError(passErr);

    setSaving(true);
    setError('');
    const res = await addUser(form);
    setSaving(false);
    if (!res.ok) return setError(res.error);

    setForm({ nimNip: '', nama: '', email: '', role: 'mahasiswa', password: '' });
    setAddOpen(false);
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editing || saving) return;
    if (!isValidNimNip(editing.nimNip)) return setError('NIM/NIP 4–24 karakter alfanumerik.');
    if (!editing.nama.trim()) return setError('Nama wajib diisi.');
    if (!isValidEmail(editing.email)) return setError('Format email tidak valid.');

    setSaving(true);
    setError('');
    const res = await updateUser(editing.id, {
      nimNip: editing.nimNip,
      nama: editing.nama,
      email: editing.email,
      role: editing.role,
    });
    setSaving(false);
    if (!res.ok) return setError(res.error);
    setEditing(null);
  };

  const handleConfirmReset = async (e) => {
    e.preventDefault();
    if (!resetTarget || saving) return;
    const passErr = validatePasswordStrength(newPassword);
    if (passErr) return setError(passErr);

    setSaving(true);
    setError('');
    const res = await resetUserPassword(resetTarget.id, newPassword);
    setSaving(false);
    if (!res.ok) return setError(res.error);
    setNewPassword('');
    setResetTarget(null);
  };

  const editingSelf = editing?.id === currentUser?.id;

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
          className="btn-primary"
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
            aria-label="Cari akun"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari nama, NIM/NIP, atau email..."
            className="input-field pl-10"
          />
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            title="Tidak ada akun ditemukan"
            description="Coba ubah kata kunci pencarian atau tambahkan akun baru."
          />
        ) : (
          <>
            {/* Desktop Table */}
            <section className="card hidden overflow-x-auto lg:block">
              <div className="min-w-[780px]">
                <div className="table-head grid grid-cols-[1.45fr_1.3fr_168px_184px] items-center gap-3 px-6 py-3">
                  <span>Nama Lengkap</span>
                  <span>Email</span>
                  <span>Peran</span>
                  <span className="text-right">Aksi</span>
                </div>

                <div className="divide-y divide-[var(--border-default)]">
                  {filtered.map((u) => {
                    const isSelf = u.id === currentUser?.id;
                    return (
                      <div
                        key={u.id}
                        className="grid grid-cols-[1.45fr_1.3fr_168px_184px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar name={u.nama} tone="blue" />
                          <div className="min-w-0 leading-tight">
                            <p className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                              {u.nama}
                            </p>
                            <p className="tabular mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                              {u.nimNip}
                            </p>
                          </div>
                        </div>
                        <span className="truncate text-xs text-[var(--ink-secondary)]">
                          {u.email}
                        </span>
                        <div>
                          <StatusBadge status={ROLE_LABELS[u.role] || u.role} />
                        </div>
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setError('');
                              setEditing({ ...u });
                            }}
                            className="btn-ghost-blue"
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
                            className="btn-action w-9 px-0"
                            title="Reset password"
                            aria-label={`Reset password ${u.nama}`}
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isSelf}
                            onClick={() => setDeleteTarget(u)}
                            className="btn-danger-outline w-9 px-0"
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
              </div>
            </section>

            {/* Mobile & Tablet Cards */}
            <section className="space-y-3 lg:hidden">
              {filtered.map((u) => {
                const isSelf = u.id === currentUser?.id;
                return (
                  <div key={u.id} className="card space-y-3 p-4">
                    <div className="flex items-center gap-3">
                      <Avatar name={u.nama} tone="blue" size="sm" />
                      <div className="min-w-0 flex-1 leading-tight">
                        <p className="truncate text-sm font-bold text-[var(--ink-primary)]">
                          {u.nama}
                        </p>
                        <p className="tabular mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                          {u.nimNip}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="min-w-0 truncate text-xs text-[var(--ink-secondary)]">
                        {u.email}
                      </p>
                      <StatusBadge status={ROLE_LABELS[u.role] || u.role} />
                    </div>
                    <div className="grid grid-cols-3 gap-2 border-t border-[var(--border-default)] pt-3">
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
                        className="btn-action w-full"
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
              className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="add-nim" className="mb-1.5 block text-xs font-semibold">
                NIM / NIP
              </label>
              <input
                id="add-nim"
                type="text"
                maxLength={24}
                value={form.nimNip}
                onChange={(e) => setForm({ ...form, nimNip: e.target.value })}
                placeholder="NIM atau NIP"
                className="input-field tabular"
              />
            </div>
            <div>
              <label htmlFor="add-role" className="mb-1.5 block text-xs font-semibold">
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
            <label htmlFor="add-nama" className="mb-1.5 block text-xs font-semibold">
              Nama Lengkap
            </label>
            <input
              id="add-nama"
              type="text"
              maxLength={80}
              value={form.nama}
              onChange={(e) => setForm({ ...form, nama: e.target.value })}
              placeholder="Nama lengkap"
              className="input-field"
            />
          </div>

          <div>
            <label htmlFor="add-email" className="mb-1.5 block text-xs font-semibold">
              Email
            </label>
            <input
              id="add-email"
              type="email"
              maxLength={100}
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="nama@lsd.ac.id"
              className="input-field"
            />
          </div>

          <div>
            <label htmlFor="add-password" className="mb-1.5 block text-xs font-semibold">
              Password Awal
            </label>
            <input
              id="add-password"
              type="password"
              autoComplete="new-password"
              maxLength={128}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              placeholder="Min. 8 karakter (huruf & angka)"
              className="input-field"
            />
          </div>

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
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

      {/* Modal Edit Akun */}
      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title="Edit Akun">
        {editing && (
          <form onSubmit={handleSaveEdit} className="space-y-4" noValidate>
            {error && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="edit-nim" className="mb-1.5 block text-xs font-semibold">
                  NIM / NIP
                </label>
                <input
                  id="edit-nim"
                  type="text"
                  maxLength={24}
                  value={editing.nimNip}
                  onChange={(e) => setEditing({ ...editing, nimNip: e.target.value })}
                  className="input-field tabular"
                />
              </div>
              <div>
                <label htmlFor="edit-role" className="mb-1.5 block text-xs font-semibold">
                  Peran
                </label>
                <select
                  id="edit-role"
                  disabled={editingSelf}
                  value={editing.role}
                  onChange={(e) => setEditing({ ...editing, role: e.target.value })}
                  className="input-field"
                >
                  <option value="mahasiswa">Mahasiswa/Asisten</option>
                  <option value="koordinator">Koordinator Lab</option>
                  <option value="kepala">Kepala Laboratorium</option>
                  <option value="admin">Admin</option>
                </select>
                {editingSelf && (
                  <p className="mt-1 text-[11px] text-[var(--ink-muted)]">
                    Peran akun sendiri terkunci.
                  </p>
                )}
              </div>
            </div>
            <div>
              <label htmlFor="edit-nama" className="mb-1.5 block text-xs font-semibold">
                Nama Lengkap
              </label>
              <input
                id="edit-nama"
                type="text"
                maxLength={80}
                value={editing.nama}
                onChange={(e) => setEditing({ ...editing, nama: e.target.value })}
                className="input-field"
              />
            </div>
            <div>
              <label htmlFor="edit-email" className="mb-1.5 block text-xs font-semibold">
                Email
              </label>
              <input
                id="edit-email"
                type="email"
                maxLength={100}
                value={editing.email}
                onChange={(e) => setEditing({ ...editing, email: e.target.value })}
                className="input-field"
              />
            </div>
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="btn-outline w-full sm:w-auto"
              >
                Batal
              </button>
              <button type="submit" disabled={saving} className="btn-primary w-full sm:w-auto">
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
        <form onSubmit={handleConfirmReset} className="space-y-4" noValidate>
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
            <label htmlFor="rst-pass" className="mb-1.5 block text-xs font-semibold">
              Password Baru
            </label>
            <input
              id="rst-pass"
              type="password"
              autoComplete="new-password"
              maxLength={128}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Min. 8 karakter (huruf & angka)"
              className="input-field"
              required
            />
          </div>
          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => setResetTarget(null)}
              className="btn-outline w-full sm:w-auto"
            >
              Batal
            </button>
            <button type="submit" disabled={saving} className="btn-primary w-full sm:w-auto">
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
          if (target) await deleteUser(target.id);
          setDeleteTarget(null);
        }}
        title="Hapus Akun"
        message={`Hapus akun "${deleteTarget?.nama || ''}" (${deleteTarget?.nimNip || ''})? Data pendaftaran & berkas terkait yang belum disahkan juga akan dibersihkan.`}
      />
    </DashboardLayout>
  );
}
