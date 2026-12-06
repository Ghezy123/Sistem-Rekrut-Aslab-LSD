import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Plus,
  Search,
  Pencil,
  KeyRound,
  Trash2,
  Check,
  X as XIcon,
  UserCheck,
  UserX,
  RotateCcw,
} from 'lucide-react';
import { DashboardLayout } from '../../components/Layout';
import { StatusBadge, Modal, ConfirmModal, Avatar, EmptyState } from '../../components/UI';
import { useApp } from '../../context/AppContext';
import {
  isValidEmail,
  isValidHumanName,
  isValidNimNip,
  isValidUnandNim,
  isValidUnandStudentEmail,
  validateIdentityByRole,
  validatePasswordStrength,
} from '../../utils/security';

const ROLE_LABELS = {
  mahasiswa: 'Mahasiswa/Asisten',
  koordinator: 'Koordinator Lab',
  kepala: 'Kepala Laboratorium',
  admin: 'Admin',
};

const EMPTY_ADD_FORM = {
  nimNip: '',
  nama: '',
  email: '',
  role: 'mahasiswa',
  password: '',
};

export default function KelolaAkunPage() {
  const {
    currentUser,
    loading,
    users,
    addUser,
    updateUser,
    resetUserPassword,
    deleteUser,
    approvePendingUser,
    rejectPendingUser,
    deactivateUser,
    reactivateUser,
  } = useApp();

  const [tab, setTab] = useState('aktif'); // 'aktif' | 'pending' | 'nonaktif'
  const [query, setQuery] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [editingOrig, setEditingOrig] = useState(null);
  const [resetTarget, setResetTarget] = useState(null);
  const [newPassword, setNewPassword] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deactivateTarget, setDeactivateTarget] = useState(null);
  const [rejectTarget, setRejectTarget] = useState(null);
  const [busyId, setBusyId] = useState('');
  const [addError, setAddError] = useState('');
  const [editError, setEditError] = useState('');
  const [resetError, setResetError] = useState('');
  const [addTouched, setAddTouched] = useState({ nimNip: false, nama: false, email: false, password: false });
  const [editTouched, setEditTouched] = useState({ nimNip: false, nama: false, email: false });
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const busyRef = useRef(false);

  const [form, setForm] = useState(EMPTY_ADD_FORM);

  const closeAddModal = () => {
    setAddOpen(false);
    setForm(EMPTY_ADD_FORM);
    setAddError('');
    setAddTouched({ nimNip: false, nama: false, email: false, password: false });
  };

  const closeEditModal = () => {
    setEditing(null);
    setEditingOrig(null);
    setEditError('');
    setEditTouched({ nimNip: false, nama: false, email: false });
  };

  const openEditModal = (u) => {
    setEditError('');
    setEditTouched({ nimNip: false, nama: false, email: false });
    setEditing({ ...u });
    setEditingOrig({ nimNip: u.nimNip, email: u.email, role: u.role });
  };

  const closeResetModal = () => {
    setResetTarget(null);
    setNewPassword('');
    setResetError('');
  };

  const activeUsers = users.filter((u) => u.status === 'Aktif');
  const pendingUsers = users.filter((u) => u.status === 'Pending');
  const inactiveUsers = users.filter((u) => u.status === 'Nonaktif');

  const q = query.trim().toLowerCase();
  const matchesQuery = (u) =>
    u.nama.toLowerCase().includes(q) ||
    u.email.toLowerCase().includes(q) ||
    u.nimNip.toLowerCase().includes(q);

  const filteredActive = activeUsers.filter(matchesQuery);
  const filteredPending = pendingUsers.filter(matchesQuery);
  const filteredInactive = inactiveUsers.filter(matchesQuery);

  // Touched-only inline validation for Add modal
  const addIsMhs = form.role === 'mahasiswa';
  const addNimErr = addTouched.nimNip
    ? addIsMhs
      ? !isValidUnandNim(form.nimNip)
        ? 'NIM mahasiswa wajib tepat 10 digit angka.'
        : ''
      : !isValidNimNip(form.nimNip)
      ? 'NIM/NIP 4–24 karakter alfanumerik.'
      : ''
    : '';
  const addNamaErr =
    addTouched.nama && !isValidHumanName(form.nama)
      ? 'Nama lengkap minimal 2 huruf dan tidak boleh mengandung angka.'
      : '';
  const addEmailErr = addTouched.email
    ? !isValidEmail(form.email)
      ? 'Format email tidak valid.'
      : addIsMhs && !isValidUnandStudentEmail(form.email)
      ? 'Email mahasiswa wajib menggunakan @student.unand.ac.id.'
      : ''
    : '';
  const addPassErr = addTouched.password ? validatePasswordStrength(form.password) : '';

  // Touched-only inline validation for Edit modal (allows unchanged legacy mahasiswa NIM/email)
  const editIsMhs = editing?.role === 'mahasiswa';
  const editLegacyNim = Boolean(
    editingOrig?.role === 'mahasiswa' &&
      editing?.nimNip?.trim().toLowerCase() === String(editingOrig.nimNip || '').trim().toLowerCase()
  );
  const editLegacyEmail = Boolean(
    editingOrig?.role === 'mahasiswa' &&
      editing?.email?.trim().toLowerCase() === String(editingOrig.email || '').trim().toLowerCase()
  );
  const editNimErr =
    editing && editTouched.nimNip
      ? editIsMhs && !editLegacyNim
        ? !isValidUnandNim(editing.nimNip)
          ? 'NIM mahasiswa wajib tepat 10 digit angka.'
          : ''
        : !isValidNimNip(editing.nimNip)
        ? 'NIM/NIP 4–24 karakter alfanumerik.'
        : ''
      : '';
  const editNamaErr =
    editing && editTouched.nama && !isValidHumanName(editing.nama)
      ? 'Nama lengkap minimal 2 huruf dan tidak boleh mengandung angka.'
      : '';
  const editEmailErr =
    editing && editTouched.email
      ? !isValidEmail(editing.email)
        ? 'Format email tidak valid.'
        : editIsMhs && !editLegacyEmail && !isValidUnandStudentEmail(editing.email)
        ? 'Email mahasiswa wajib menggunakan @student.unand.ac.id.'
        : ''
      : '';

  const handleSubmitAdd = async (e) => {
    e.preventDefault();
    if (savingRef.current || saving) return;
    setAddTouched({ nimNip: true, nama: true, email: true, password: true });
    const idErr = validateIdentityByRole(form.role, form);
    if (idErr) return setAddError(idErr);
    const passErr = validatePasswordStrength(form.password);
    if (passErr) return setAddError(passErr);

    savingRef.current = true;
    setSaving(true);
    setAddError('');
    try {
      const res = await addUser(form);
      if (!res.ok) return setAddError(res.error);
      closeAddModal();
      setTab('aktif');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editing || savingRef.current || saving) return;
    setEditTouched({ nimNip: true, nama: true, email: true });
    const idErr = validateIdentityByRole(editing.role, editing, {
      allowLegacyNim: editLegacyNim,
      allowLegacyEmail: editLegacyEmail,
    });
    if (idErr) return setEditError(idErr);

    savingRef.current = true;
    setSaving(true);
    setEditError('');
    try {
      const res = await updateUser(editing.id, {
        nimNip: editing.nimNip,
        nama: editing.nama,
        email: editing.email,
        role: editing.role,
      });
      if (!res.ok) return setEditError(res.error);
      closeEditModal();
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleReactivate = async (u) => {
    if (busyRef.current || busyId || loading) return;
    busyRef.current = true;
    setBusyId(u.id);
    try {
      await reactivateUser(u.id);
    } finally {
      busyRef.current = false;
      setBusyId('');
    }
  };

  const handleConfirmReset = async (e) => {
    e.preventDefault();
    if (!resetTarget || savingRef.current || saving) return;
    const passErr = validatePasswordStrength(newPassword);
    if (passErr) return setResetError(passErr);

    savingRef.current = true;
    setSaving(true);
    setResetError('');
    try {
      const res = await resetUserPassword(resetTarget.id, newPassword);
      if (!res.ok) return setResetError(res.error);
      closeResetModal();
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleApprove = async (u) => {
    if (busyRef.current || busyId || loading) return;
    busyRef.current = true;
    setBusyId(u.id);
    try {
      await approvePendingUser(u.id);
    } finally {
      busyRef.current = false;
      setBusyId('');
    }
  };

  const editingSelf = editing?.id === currentUser?.id;

  return (
    <DashboardLayout
      role="admin"
      title="Manajemen Akun"
      subtitle={`${activeUsers.length} aktif · ${pendingUsers.length} menunggu aktivasi · ${inactiveUsers.length} nonaktif`}
      headerRight={
        <button
          type="button"
          disabled={loading}
          onClick={() => {
            setForm(EMPTY_ADD_FORM);
            setAddError('');
            setAddTouched({ nimNip: false, nama: false, email: false, password: false });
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
        {/* Highlight banner when new public applicants await activation */}
        {pendingUsers.length > 0 && tab === 'aktif' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-warn-fg)]">
            <span className="inline-flex items-center gap-2">
              <UserCheck className="h-4 w-4 shrink-0" />
              {pendingUsers.length} pendaftar baru menunggu aktivasi akun.
            </span>
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setTab('pending');
              }}
              className="btn-action min-h-[32px] border-[var(--status-warn-border)] text-[var(--status-warn-fg)]"
            >
              Lihat Antrean
            </button>
          </div>
        )}

        {/* Toolbar: Tabs + Search */}
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('aktif')}
              className={`filter-pill gap-2 ${
                tab === 'aktif'
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                  : 'border-[var(--border-default)] bg-white text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <span>Akun Aktif</span>
              <span
                className={`tabular rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  tab === 'aktif'
                    ? 'bg-white/20 text-white'
                    : 'bg-[var(--bg-subtle)] text-[var(--ink-primary)]'
                }`}
              >
                {activeUsers.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setTab('pending')}
              className={`filter-pill gap-2 ${
                tab === 'pending'
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                  : 'border-[var(--border-default)] bg-white text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <span>Menunggu Aktivasi</span>
              <span
                className={`tabular rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  tab === 'pending'
                    ? 'bg-white/20 text-white'
                    : pendingUsers.length > 0
                    ? 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]'
                    : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
                }`}
              >
                {pendingUsers.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setTab('nonaktif')}
              className={`filter-pill gap-2 ${
                tab === 'nonaktif'
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                  : 'border-[var(--border-default)] bg-white text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <span>Nonaktif</span>
              <span
                className={`tabular rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  tab === 'nonaktif'
                    ? 'bg-white/20 text-white'
                    : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
                }`}
              >
                {inactiveUsers.length}
              </span>
            </button>
          </div>

          <div className="relative w-full md:max-w-sm">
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
        </div>

        {/* TAB 1: AKUN AKTIF */}
        {tab === 'aktif' &&
          (filteredActive.length === 0 ? (
            <EmptyState
              title="Tidak ada akun ditemukan"
              description="Coba ubah kata kunci pencarian atau tambahkan akun baru."
            />
          ) : (
            <>
              <section className="card hidden overflow-x-auto lg:block">
                <div className="min-w-[820px]">
                  <div className="table-head grid grid-cols-[1.45fr_1.25fr_168px_228px] items-center gap-3 px-6 py-3">
                    <span>Nama Lengkap</span>
                    <span>Email</span>
                    <span>Peran</span>
                    <span className="text-right">Aksi</span>
                  </div>

                  <div className="divide-y divide-[var(--border-default)]">
                    {filteredActive.map((u) => {
                      const isSelf = u.id === currentUser?.id;
                      return (
                        <div
                          key={u.id}
                          className="grid grid-cols-[1.45fr_1.25fr_168px_228px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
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
                              onClick={() => openEditModal(u)}
                              className="btn-ghost-blue"
                              title="Edit akun"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => {
                                setResetError('');
                                setNewPassword('');
                                setResetTarget(u);
                              }}
                              className="btn-action w-9 px-0"
                              title={
                                isSelf
                                  ? 'Gunakan menu Profil di pojok kiri bawah untuk ganti password sendiri'
                                  : 'Reset password'
                              }
                              aria-label={`Reset password ${u.nama}`}
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isSelf || loading}
                              onClick={() => setDeactivateTarget(u)}
                              className="btn-action w-9 px-0 text-[var(--status-warn-fg)]"
                              title={
                                isSelf
                                  ? 'Tidak dapat menonaktifkan akun sendiri'
                                  : 'Nonaktifkan akun (arsip tetap aman)'
                              }
                              aria-label={`Nonaktifkan ${u.nama}`}
                            >
                              <UserX className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => setDeleteTarget(u)}
                              className="btn-danger-outline w-9 px-0"
                              title={isSelf ? 'Tidak dapat hapus akun sendiri' : 'Hapus permanen'}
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

              <section className="space-y-3 lg:hidden">
                {filteredActive.map((u) => {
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
                      <div className="grid grid-cols-2 gap-2 border-t border-[var(--border-default)] pt-3 sm:grid-cols-4">
                        <button
                          type="button"
                          onClick={() => openEditModal(u)}
                          aria-label={`Edit ${u.nama}`}
                          className="btn-ghost-blue w-full"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={isSelf}
                          onClick={() => {
                            setResetError('');
                            setNewPassword('');
                            setResetTarget(u);
                          }}
                          title={
                            isSelf
                              ? 'Gunakan menu Profil untuk ganti password sendiri'
                              : 'Reset password'
                          }
                          aria-label={`Reset password ${u.nama}`}
                          className="btn-action w-full"
                        >
                          Reset
                        </button>
                        <button
                          type="button"
                          disabled={isSelf || loading}
                          onClick={() => setDeactivateTarget(u)}
                          aria-label={`Nonaktifkan ${u.nama}`}
                          className="btn-action w-full text-[var(--status-warn-fg)]"
                        >
                          Nonaktifkan
                        </button>
                        <button
                          type="button"
                          disabled={isSelf}
                          onClick={() => setDeleteTarget(u)}
                          aria-label={`Hapus ${u.nama}`}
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
          ))}

        {/* TAB 2: ANTREAN PENDAFTAR MENUNGGU AKTIVASI (OPSI B) */}
        {tab === 'pending' &&
          (filteredPending.length === 0 ? (
            <EmptyState
              title={
                pendingUsers.length === 0
                  ? 'Tidak ada antrean aktivasi'
                  : 'Pendaftar tidak ditemukan'
              }
              description={
                pendingUsers.length === 0
                  ? 'Pendaftar baru dari formulir publik akan muncul di sini untuk diverifikasi Admin.'
                  : 'Coba ubah atau kosongkan kata kunci pencarian.'
              }
            />
          ) : (
            <>
              <section className="card hidden overflow-x-auto lg:block">
                <div className="min-w-[780px]">
                  <div className="table-head grid grid-cols-[1.4fr_1.25fr_150px_110px_186px] items-center gap-3 px-6 py-3">
                    <span>Pendaftar</span>
                    <span>Email</span>
                    <span>Periode</span>
                    <span>Status</span>
                    <span className="text-right">Aksi</span>
                  </div>
                  <div className="divide-y divide-[var(--border-default)]">
                    {filteredPending.map((u) => (
                      <div
                        key={u.id}
                        className="grid grid-cols-[1.4fr_1.25fr_150px_110px_186px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar name={u.nama} tone="slate" />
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
                        <div className="min-w-0 leading-tight">
                          <p className="truncate text-xs font-semibold text-[var(--ink-primary)]">
                            {u.pendingPeriodNama || '—'}
                          </p>
                          <p className="tabular mt-0.5 text-[11px] text-[var(--ink-muted)]">
                            {u.tanggalDaftar || '—'}
                          </p>
                        </div>
                        <div>
                          <StatusBadge status="Pending" showDot />
                        </div>
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={Boolean(busyId) || loading}
                            onClick={() => handleApprove(u)}
                            className="btn-primary min-h-[36px] rounded-lg px-3 py-1.5 text-xs"
                          >
                            <Check className="h-3.5 w-3.5" />
                            {busyId === u.id ? '…' : 'Aktifkan'}
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(busyId) || loading}
                            onClick={() => setRejectTarget(u)}
                            className="btn-danger-outline"
                          >
                            <XIcon className="h-3.5 w-3.5" />
                            Tolak
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              <section className="space-y-3 lg:hidden">
                {filteredPending.map((u) => (
                  <div key={u.id} className="card space-y-3 p-4">
                    <div className="flex items-center gap-3">
                      <Avatar name={u.nama} tone="slate" size="sm" />
                      <div className="min-w-0 flex-1 leading-tight">
                        <p className="truncate text-sm font-bold text-[var(--ink-primary)]">
                          {u.nama}
                        </p>
                        <p className="tabular mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                          {u.nimNip}
                        </p>
                      </div>
                      <StatusBadge status="Pending" showDot />
                    </div>
                    <div className="space-y-0.5 text-xs text-[var(--ink-secondary)]">
                      <p className="truncate">{u.email}</p>
                      <p className="tabular text-[11px] text-[var(--ink-muted)]">
                        {u.pendingPeriodNama || '—'} · {u.tanggalDaftar || '—'}
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-2 border-t border-[var(--border-default)] pt-3">
                      <button
                        type="button"
                        disabled={Boolean(busyId) || loading}
                        onClick={() => handleApprove(u)}
                        className="btn-primary min-h-[36px] rounded-lg px-3 py-1.5 text-xs"
                      >
                        <Check className="h-3.5 w-3.5" />
                        {busyId === u.id ? '…' : 'Aktifkan'}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busyId) || loading}
                        onClick={() => setRejectTarget(u)}
                        className="btn-danger-outline w-full"
                      >
                        <XIcon className="h-3.5 w-3.5" />
                        Tolak
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            </>
          ))}

        {/* TAB 3: AKUN NONAKTIF (ARSIP TERJAGA) */}
        {tab === 'nonaktif' &&
          (filteredInactive.length === 0 ? (
            <EmptyState
              title={
                inactiveUsers.length === 0 ? 'Tidak ada akun nonaktif' : 'Akun tidak ditemukan'
              }
              description={
                inactiveUsers.length === 0
                  ? 'Akun asisten/staf yang tidak melanjutkan di periode berikutnya dapat dinonaktifkan tanpa menghapus arsip honorarium.'
                  : 'Coba ubah atau kosongkan kata kunci pencarian.'
              }
            />
          ) : (
            <>
              <section className="card hidden overflow-x-auto lg:block">
                <div className="min-w-[820px]">
                  <div className="table-head grid grid-cols-[1.4fr_1.2fr_160px_100px_210px] items-center gap-3 px-6 py-3">
                    <span>Nama Lengkap</span>
                    <span>Email</span>
                    <span>Peran</span>
                    <span>Status</span>
                    <span className="text-right">Aksi</span>
                  </div>
                  <div className="divide-y divide-[var(--border-default)]">
                    {filteredInactive.map((u) => (
                      <div
                        key={u.id}
                        className="grid grid-cols-[1.4fr_1.2fr_160px_100px_210px] items-center gap-3 px-6 py-3.5 transition hover:bg-[var(--bg-canvas)]"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar name={u.nama} tone="slate" />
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
                        <div>
                          <StatusBadge status="Nonaktif" showDot />
                        </div>
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={Boolean(busyId) || loading}
                            onClick={() => handleReactivate(u)}
                            className="btn-primary min-h-[34px] rounded-lg px-2.5 py-1 text-xs"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            {busyId === u.id ? '…' : 'Aktifkan'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(u)}
                            className="btn-ghost-blue w-9 px-0"
                            title="Edit akun"
                            aria-label={`Edit ${u.nama}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(u)}
                            className="btn-danger-outline w-9 px-0"
                            title="Hapus permanen (hanya jika tidak tercatat di arsip Disahkan)"
                            aria-label={`Hapus ${u.nama}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              <section className="space-y-3 lg:hidden">
                {filteredInactive.map((u) => (
                  <div key={u.id} className="card space-y-3 p-4">
                    <div className="flex items-center gap-3">
                      <Avatar name={u.nama} tone="slate" size="sm" />
                      <div className="min-w-0 flex-1 leading-tight">
                        <p className="truncate text-sm font-bold text-[var(--ink-primary)]">
                          {u.nama}
                        </p>
                        <p className="tabular mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                          {u.nimNip}
                        </p>
                      </div>
                      <StatusBadge status="Nonaktif" showDot />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-secondary)]">
                      <span className="truncate">{u.email}</span>
                      <StatusBadge status={ROLE_LABELS[u.role] || u.role} />
                    </div>
                    <div className="grid grid-cols-3 gap-2 border-t border-[var(--border-default)] pt-3">
                      <button
                        type="button"
                        disabled={Boolean(busyId) || loading}
                        onClick={() => handleReactivate(u)}
                        className="btn-primary min-h-[36px] rounded-lg px-2 py-1.5 text-xs"
                      >
                        {busyId === u.id ? '…' : 'Aktifkan'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(u)}
                        className="btn-ghost-blue w-full"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(u)}
                        className="btn-danger-outline w-full"
                      >
                        Hapus
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            </>
          ))}
      </div>

      {/* Modal Tambah Akun */}
      <Modal
        open={addOpen}
        onClose={saving ? () => {} : closeAddModal}
        title="Tambah Akun Baru"
      >
        <form onSubmit={handleSubmitAdd} className="space-y-4" noValidate>
          {addError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{addError}</span>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="add-nim" className="mb-1.5 block text-xs font-semibold">
                {addIsMhs ? 'NIM (10 Digit)' : 'NIM / NIP'}
              </label>
              <input
                id="add-nim"
                type="text"
                inputMode={addIsMhs ? 'numeric' : 'text'}
                maxLength={addIsMhs ? 10 : 24}
                disabled={saving}
                value={form.nimNip}
                onBlur={() => setAddTouched((t) => ({ ...t, nimNip: true }))}
                onChange={(e) => {
                  setForm({ ...form, nimNip: e.target.value });
                  if (addError) setAddError('');
                }}
                placeholder={addIsMhs ? 'Contoh: 2311521042' : 'NIM atau NIP'}
                className={`input-field tabular ${addNimErr ? 'border-[var(--status-danger-border)]' : ''}`}
              />
              {addNimErr && (
                <p className="mt-1 text-[11px] font-medium text-[var(--status-danger-fg)]">
                  {addNimErr}
                </p>
              )}
            </div>
            <div>
              <label htmlFor="add-role" className="mb-1.5 block text-xs font-semibold">
                Peran
              </label>
              <select
                id="add-role"
                disabled={saving}
                value={form.role}
                onChange={(e) => {
                  setForm({ ...form, role: e.target.value });
                  if (addError) setAddError('');
                }}
                className="input-field"
              >
                <option value="mahasiswa">Mahasiswa/Asisten</option>
                <option value="koordinator">Koordinator Lab</option>
                <option value="kepala">Kepala Laboratorium</option>
                <option value="admin">Admin</option>
              </select>
            </div>
          </div>

          {addIsMhs && (
            <p className="rounded-xl bg-[var(--bg-canvas)] px-3 py-2 text-[11px] text-[var(--ink-secondary)]">
              Akun mahasiswa yang dibuat langsung oleh Admin otomatis aktif sebagai asisten lab (bisa langsung memilih jadwal mengajar &amp; menjadi pewawancara tanpa seleksi ulang).
            </p>
          )}

          <div>
            <label htmlFor="add-nama" className="mb-1.5 block text-xs font-semibold">
              Nama Lengkap
            </label>
            <input
              id="add-nama"
              type="text"
              maxLength={80}
              disabled={saving}
              value={form.nama}
              onBlur={() => setAddTouched((t) => ({ ...t, nama: true }))}
              onChange={(e) => {
                setForm({ ...form, nama: e.target.value });
                if (addError) setAddError('');
              }}
              placeholder="Nama lengkap"
              className={`input-field ${addNamaErr ? 'border-[var(--status-danger-border)]' : ''}`}
            />
            {addNamaErr && (
              <p className="mt-1 text-[11px] font-medium text-[var(--status-danger-fg)]">
                {addNamaErr}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="add-email" className="mb-1.5 block text-xs font-semibold">
              {addIsMhs ? 'Email Mahasiswa UNAND' : 'Email'}
            </label>
            <input
              id="add-email"
              type="email"
              maxLength={100}
              disabled={saving}
              value={form.email}
              onBlur={() => setAddTouched((t) => ({ ...t, email: true }))}
              onChange={(e) => {
                setForm({ ...form, email: e.target.value });
                if (addError) setAddError('');
              }}
              placeholder={addIsMhs ? 'nim@student.unand.ac.id' : 'nama@fti.unand.ac.id'}
              className={`input-field ${addEmailErr ? 'border-[var(--status-danger-border)]' : ''}`}
            />
            {addEmailErr && (
              <p className="mt-1 text-[11px] font-medium text-[var(--status-danger-fg)]">
                {addEmailErr}
              </p>
            )}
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
              disabled={saving}
              value={form.password}
              onBlur={() => setAddTouched((t) => ({ ...t, password: true }))}
              onChange={(e) => {
                setForm({ ...form, password: e.target.value });
                if (addError) setAddError('');
              }}
              placeholder="Min. 8 karakter (huruf & angka)"
              className={`input-field ${addPassErr ? 'border-[var(--status-danger-border)]' : ''}`}
            />
            {addPassErr && (
              <p className="mt-1 text-[11px] font-medium text-[var(--status-danger-fg)]">
                {addPassErr}
              </p>
            )}
          </div>

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={closeAddModal}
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
      <Modal
        open={Boolean(editing)}
        onClose={saving ? () => {} : closeEditModal}
        title="Edit Akun"
      >
        {editing && (
          <form onSubmit={handleSaveEdit} className="space-y-4" noValidate>
            {editError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{editError}</span>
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
                  disabled={saving}
                  value={editing.nimNip}
                  onBlur={() => setEditTouched((t) => ({ ...t, nimNip: true }))}
                  onChange={(e) => {
                    setEditing({ ...editing, nimNip: e.target.value });
                    if (editError) setEditError('');
                  }}
                  className={`input-field tabular ${editNimErr ? 'border-[var(--status-danger-border)]' : ''}`}
                />
                {editNimErr && (
                  <p className="mt-1 text-[11px] font-medium text-[var(--status-danger-fg)]">
                    {editNimErr}
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="edit-role" className="mb-1.5 block text-xs font-semibold">
                  Peran
                </label>
                <select
                  id="edit-role"
                  disabled={editingSelf || saving}
                  value={editing.role}
                  onChange={(e) => {
                    setEditing({ ...editing, role: e.target.value });
                    if (editError) setEditError('');
                  }}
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
                disabled={saving}
                value={editing.nama}
                onBlur={() => setEditTouched((t) => ({ ...t, nama: true }))}
                onChange={(e) => {
                  setEditing({ ...editing, nama: e.target.value });
                  if (editError) setEditError('');
                }}
                className={`input-field ${editNamaErr ? 'border-[var(--status-danger-border)]' : ''}`}
              />
              {editNamaErr && (
                <p className="mt-1 text-[11px] font-medium text-[var(--status-danger-fg)]">
                  {editNamaErr}
                </p>
              )}
            </div>
            <div>
              <label htmlFor="edit-email" className="mb-1.5 block text-xs font-semibold">
                Email
              </label>
              <input
                id="edit-email"
                type="email"
                maxLength={100}
                disabled={saving}
                value={editing.email}
                onBlur={() => setEditTouched((t) => ({ ...t, email: true }))}
                onChange={(e) => {
                  setEditing({ ...editing, email: e.target.value });
                  if (editError) setEditError('');
                }}
                className={`input-field ${editEmailErr ? 'border-[var(--status-danger-border)]' : ''}`}
              />
              {editEmailErr && (
                <p className="mt-1 text-[11px] font-medium text-[var(--status-danger-fg)]">
                  {editEmailErr}
                </p>
              )}
            </div>
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={saving}
                onClick={closeEditModal}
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
        onClose={saving ? () => {} : closeResetModal}
        title={`Reset Password · ${resetTarget?.nama || ''}`}
      >
        <form onSubmit={handleConfirmReset} className="space-y-4" noValidate>
          {resetError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{resetError}</span>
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
              disabled={saving}
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                if (resetError) setResetError('');
              }}
              placeholder="Min. 8 karakter (huruf & angka)"
              className="input-field"
              required
            />
          </div>
          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={closeResetModal}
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

      {/* Konfirmasi Nonaktifkan Akun */}
      <ConfirmModal
        open={Boolean(deactivateTarget)}
        onClose={() => setDeactivateTarget(null)}
        onConfirm={async () => {
          const target = deactivateTarget;
          if (target) await deactivateUser(target.id);
          setDeactivateTarget(null);
        }}
        title="Nonaktifkan Akun"
        message={`Nonaktifkan akun "${deactivateTarget?.nama || ''}" (${deactivateTarget?.nimNip || ''})? Akun tidak bisa login, sesi aktif langsung dicabut, dan pilihan kelas pada periode yang belum disahkan dilepas. Seluruh arsip honorarium periode yang sudah disahkan tetap tersimpan aman dan akun bisa diaktifkan kembali kapan saja.`}
        confirmLabel="Nonaktifkan"
      />

      {/* Konfirmasi Hapus Akun */}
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

      {/* Konfirmasi Tolak Pendaftar Pending */}
      <ConfirmModal
        open={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        onConfirm={async () => {
          const target = rejectTarget;
          if (target) await rejectPendingUser(target.id);
          setRejectTarget(null);
        }}
        title="Tolak & Hapus Pendaftar"
        message={`Tolak pendaftaran "${rejectTarget?.nama || ''}" (${rejectTarget?.nimNip || ''})? Akun Pending, lamaran, dan file PDF akan dihapus agar NIM dapat didaftarkan ulang bila diperlukan.`}
        confirmLabel="Tolak & Hapus"
      />
    </DashboardLayout>
  );
}
