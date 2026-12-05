import React, { useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Menu,
  X,
  LogOut,
  ShieldCheck,
  ClipboardList,
  Activity,
  CalendarCheck,
  LayoutDashboard,
  FileCheck2,
  Award,
  Wallet,
  Users,
  Bell,
  RefreshCw,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { AuditLogModal, Avatar } from './UI';
import ProfileModal from './ProfileModal';
import { hasPermission } from '../utils/security';

export const ROLE_META = {
  mahasiswa: {
    badge: 'MAHASISWA',
    footer: 'Mahasiswa / Asisten',
    defaultRoute: '/mahasiswa/pendaftaran',
    menus: [
      { to: '/mahasiswa/pendaftaran', label: 'Pendaftaran', icon: ClipboardList },
      { to: '/mahasiswa/status', label: 'Status Seleksi', icon: Activity },
      { to: '/mahasiswa/jadwal', label: 'Jadwal Mengajar', icon: CalendarCheck },
    ],
  },
  koordinator: {
    badge: 'KOORDINATOR LAB',
    footer: 'Koordinator Lab',
    defaultRoute: '/koordinator/dashboard',
    menus: [
      { to: '/koordinator/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/koordinator/verifikasi', label: 'Verifikasi Berkas', icon: FileCheck2 },
      { to: '/koordinator/nilai', label: 'Rekap Nilai', icon: Award },
    ],
  },
  kepala: {
    badge: 'KEPALA LAB',
    footer: 'Kepala Laboratorium',
    defaultRoute: '/kepala/pengesahan',
    menus: [
      { to: '/kepala/pengesahan', label: 'Pengesahan', icon: ShieldCheck },
      { to: '/kepala/rekap', label: 'Honorarium', icon: Wallet },
    ],
  },
  admin: {
    badge: 'ADMINISTRASI',
    footer: 'Admin',
    defaultRoute: '/admin/akun',
    menus: [{ to: '/admin/akun', label: 'Akun', icon: Users }],
  },
};

/**
 * Official Laboratory of System Development logo.
 * Uses /logo-lab.png when present in public/, seamlessly falling back to vector /logo-lab.svg.
 */
export function LabLogo({ className = 'h-7 w-auto' }) {
  const [src, setSrc] = useState('/logo-lab.png');
  return (
    <img
      src={src}
      alt="Logo Laboratory of System Development"
      onError={() => {
        if (src !== '/logo-lab.svg') setSrc('/logo-lab.svg');
      }}
      className={`select-none object-contain ${className}`}
    />
  );
}

export function BrandMark({ size = 'md' }) {
  const box = size === 'lg' ? 'h-12 w-12 p-2' : 'h-10 w-10 p-1.5';
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-xl border border-[var(--border-default)] bg-white shadow-surface ${box}`}
    >
      <LabLogo className="h-full w-full" />
    </span>
  );
}

export function PublicLayout({ children }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { pathname } = useLocation();
  const isLogin = pathname === '/login';

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-[var(--accent-primary)] focus:px-4 focus:py-2 text-sm font-semibold text-white"
      >
        Lewati ke konten
      </a>

      <header className="sticky top-0 z-30 border-b border-[var(--border-default)] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1160px] items-center justify-between px-4 py-3 sm:px-6">
          <Link to="/" className="focus-ring flex items-center gap-3 rounded-xl">
            <BrandMark />
            <div className="leading-tight">
              <span className="block font-display text-base font-extrabold text-[var(--ink-primary)]">
                RekrutAslab
              </span>
              <span className="block text-[11px] text-[var(--ink-secondary)]">
                Lab System Development
              </span>
            </div>
          </Link>

          <nav aria-label="Navigasi publik" className="hidden items-center gap-2 md:flex">
            <Link
              to="/"
              className={`focus-ring rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                !isLogin
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-canvas)] hover:text-[var(--ink-primary)]'
              }`}
            >
              Beranda
            </Link>
            <Link to="/login" className="btn-primary min-h-[38px] py-2 text-xs">
              Masuk
            </Link>
          </nav>

          <button
            type="button"
            onClick={() => setDrawerOpen((o) => !o)}
            className="focus-ring inline-flex h-10 w-10 items-center justify-center rounded-xl text-[var(--ink-primary)] hover:bg-[var(--bg-canvas)] md:hidden"
            aria-label={drawerOpen ? 'Tutup menu' : 'Buka menu'}
            aria-expanded={drawerOpen}
          >
            {drawerOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {drawerOpen && (
          <nav className="border-t border-[var(--border-default)] bg-white px-4 py-3 md:hidden">
            <div className="flex flex-col gap-2">
              <Link
                to="/"
                onClick={() => setDrawerOpen(false)}
                className="flex min-h-[42px] items-center rounded-xl px-3 text-sm font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-canvas)]"
              >
                Beranda
              </Link>
              <Link
                to="/login"
                onClick={() => setDrawerOpen(false)}
                className="btn-primary w-full text-sm"
              >
                Masuk
              </Link>
            </div>
          </nav>
        )}
      </header>

      <main id="main-content" className="flex-1">
        {children}
      </main>

      <footer className="border-t border-[var(--border-default)] bg-white px-4 py-4">
        <div className="mx-auto flex max-w-[1160px] items-center justify-center gap-2 text-xs text-[var(--ink-secondary)]">
          <LabLogo className="h-4 w-4" />
          <span>© 2027 RekrutAslab · Laboratory of System Development</span>
        </div>
      </footer>
    </div>
  );
}

export function DashboardLayout({ role, title, subtitle, headerRight, children }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const {
    currentUser,
    logout,
    auditLogs,
    notifications,
    unreadNotifCount,
    markNotificationsRead,
    syncError,
    refreshWorkspace,
  } = useApp();

  const navigate = useNavigate();
  const meta = ROLE_META[role];
  const canReadAudit = hasPermission(currentUser, 'audit:read');

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const toggleNotif = () => {
    const next = !notifOpen;
    setNotifOpen(next);
    if (next && unreadNotifCount > 0) markNotificationsRead();
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] lg:flex-row">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-[var(--accent-primary)] focus:px-4 focus:py-2 text-sm font-semibold text-white"
      >
        Lewati ke konten
      </a>

      {/* Clean White Desktop Sidebar */}
      <aside className="hidden w-[248px] shrink-0 flex-col justify-between border-r border-[var(--border-default)] bg-white px-4 py-5 lg:sticky lg:top-0 lg:flex lg:h-screen print:hidden">
        <div>
          <Link to="/" className="focus-ring flex items-center gap-3 rounded-xl px-1 py-1">
            <BrandMark />
            <div className="min-w-0 leading-tight">
              <span className="block font-display text-base font-extrabold text-[var(--ink-primary)]">
                RekrutAslab
              </span>
              <span className="block truncate text-[11px] text-[var(--ink-secondary)]">
                Lab System Development
              </span>
            </div>
          </Link>

          <p className="mt-7 px-2.5 font-display text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--ink-muted)]">
            Menu Utama
          </p>

          <nav aria-label={`Menu ${meta.footer}`} className="mt-2.5 flex flex-col gap-1">
            {meta.menus.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    `focus-ring flex min-h-[44px] items-center gap-3 rounded-xl px-3 text-sm font-medium transition duration-150 ${
                      isActive
                        ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-primary)]'
                        : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-canvas)] hover:text-[var(--ink-primary)]'
                    }`
                  }
                >
                  <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </NavLink>
              );
            })}
          </nav>

          {canReadAudit && (
            <button
              type="button"
              onClick={() => setAuditOpen(true)}
              className="focus-ring mt-4 flex min-h-[40px] w-full items-center justify-between rounded-xl px-3 text-xs font-medium text-[var(--ink-secondary)] transition hover:bg-[var(--bg-canvas)] hover:text-[var(--ink-primary)]"
            >
              <span className="inline-flex items-center gap-2.5">
                <ShieldCheck className="h-4 w-4 text-[var(--accent-primary)]" />
                Audit Log
              </span>
              <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 font-mono tabular text-[11px]">
                {auditLogs.length}
              </span>
            </button>
          )}
        </div>

        <div className="space-y-2.5 pt-4">
          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            className="focus-ring flex w-full items-center gap-2.5 rounded-xl bg-[var(--bg-canvas)] p-2.5 text-left transition hover:bg-[var(--bg-subtle)]"
            title="Pengaturan akun & password"
          >
            <Avatar name={currentUser?.nama || meta.footer} tone="solid" size="md" />
            <div className="min-w-0 leading-tight">
              <p className="truncate text-xs font-bold text-[var(--ink-primary)]">
                {currentUser?.nama || meta.footer}
              </p>
              <p className="truncate text-[11px] text-[var(--ink-secondary)]">{meta.footer}</p>
            </div>
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="focus-ring flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--status-danger-bg)] text-xs font-semibold text-[var(--status-danger-fg)] transition hover:bg-[#FEE2E2]"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Logout
          </button>
        </div>
      </aside>

      {/* Mobile Topbar */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-default)] bg-white/95 px-4 py-3 backdrop-blur-md lg:hidden print:hidden">
        <div className="flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5">
            <BrandMark />
            <span className="font-display text-base font-extrabold text-[var(--ink-primary)]">
              RekrutAslab
            </span>
          </Link>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={toggleNotif}
              className="focus-ring relative inline-flex h-10 w-10 items-center justify-center rounded-xl text-[var(--ink-secondary)] hover:bg-[var(--bg-canvas)]"
              aria-label="Notifikasi"
            >
              <Bell className="h-5 w-5" />
              {unreadNotifCount > 0 && (
                <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[var(--accent-primary)]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setDrawerOpen((o) => !o)}
              className="focus-ring inline-flex h-10 w-10 items-center justify-center rounded-xl text-[var(--ink-primary)] hover:bg-[var(--bg-canvas)]"
              aria-label={drawerOpen ? 'Tutup menu' : 'Buka menu'}
              aria-expanded={drawerOpen}
            >
              {drawerOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {drawerOpen && (
          <nav className="mt-3 space-y-1 border-t border-[var(--border-default)] pt-3">
            {meta.menus.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setDrawerOpen(false)}
                  className={({ isActive }) =>
                    `flex min-h-[44px] items-center gap-3 rounded-xl px-3 text-sm font-medium ${
                      isActive
                        ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-primary)]'
                        : 'text-[var(--ink-secondary)]'
                    }`
                  }
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}

            {canReadAudit && (
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  setAuditOpen(true);
                }}
                className="flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 text-sm font-medium text-[var(--ink-secondary)]"
              >
                <span className="inline-flex items-center gap-3">
                  <ShieldCheck className="h-4 w-4 text-[var(--accent-primary)]" />
                  Audit Log
                </span>
                <span className="font-mono text-xs">{auditLogs.length}</span>
              </button>
            )}

            <div className="mt-2 flex items-center justify-between rounded-xl bg-[var(--bg-canvas)] p-2.5">
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  setProfileOpen(true);
                }}
                className="flex min-w-0 items-center gap-2.5 text-left"
              >
                <Avatar name={currentUser?.nama || meta.footer} tone="solid" size="sm" />
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-[var(--ink-primary)]">
                    {currentUser?.nama}
                  </p>
                  <p className="truncate text-[11px] text-[var(--ink-secondary)]">Edit profil</p>
                </div>
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="rounded-lg bg-[var(--status-danger-bg)] px-3 py-2 text-xs font-semibold text-[var(--status-danger-fg)]"
              >
                Logout
              </button>
            </div>
          </nav>
        )}
      </header>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <main
          id="main-content"
          className="mx-auto w-full max-w-[1160px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8"
        >
          {syncError && (
            <div
              role="alert"
              className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-danger-fg)]"
            >
              <span>{syncError}</span>
              <button
                type="button"
                onClick={() => refreshWorkspace()}
                className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-[var(--ink-primary)]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Coba Lagi
              </button>
            </div>
          )}

          <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="section-eyebrow">{meta.badge}</p>
              <h1 className="mt-1 font-display text-2xl font-extrabold tracking-tight text-[var(--ink-primary)] sm:text-[28px]">
                {title}
              </h1>
              {subtitle && <p className="mt-1 text-sm text-[var(--ink-secondary)]">{subtitle}</p>}
            </div>

            <div className="relative flex flex-wrap items-center gap-2 print:hidden">
              {headerRight}
              <button
                type="button"
                onClick={toggleNotif}
                className="focus-ring relative hidden h-[42px] w-[42px] items-center justify-center rounded-xl border border-[var(--border-default)] bg-white text-[var(--ink-secondary)] transition hover:bg-[var(--bg-canvas)] hover:text-[var(--ink-primary)] lg:inline-flex"
                aria-label="Notifikasi"
              >
                <Bell className="h-4 w-4" />
                {unreadNotifCount > 0 && (
                  <span className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-[var(--accent-primary)]" />
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 top-12 z-40 w-80 rounded-2xl border border-[var(--border-default)] bg-white p-4 shadow-elevated">
                  <div className="mb-2.5 flex items-center justify-between">
                    <p className="font-display text-xs font-bold text-[var(--ink-primary)]">
                      Notifikasi
                    </p>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                    >
                      Tutup
                    </button>
                  </div>
                  <div className="max-h-64 space-y-2 overflow-y-auto">
                    {notifications.length === 0 ? (
                      <p className="py-6 text-center text-xs text-[var(--ink-secondary)]">
                        Belum ada notifikasi.
                      </p>
                    ) : (
                      notifications.map((n) => (
                        <div
                          key={n.id}
                          className="rounded-xl bg-[var(--bg-canvas)] px-3 py-2.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--ink-primary)]">
                              {n.title}
                            </span>
                            <span className="font-mono text-[10px] text-[var(--ink-muted)]">
                              {n.createdAt}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[var(--ink-secondary)]">{n.message}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {children}
        </main>
      </div>

      <ProfileModal open={profileOpen} onClose={() => setProfileOpen(false)} />
      {canReadAudit && (
        <AuditLogModal open={auditOpen} onClose={() => setAuditOpen(false)} logs={auditLogs} />
      )}
    </div>
  );
}
