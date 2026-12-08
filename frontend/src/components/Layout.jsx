import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Menu,
  X,
  LogOut,
  ShieldCheck,
  Activity,
  Calendar,
  CalendarCheck,
  ChevronDown,
  LayoutDashboard,
  FileCheck2,
  Award,
  Wallet,
  Users,
  Bell,
  RefreshCw,
  BookOpen,
  MessageSquare,
  GraduationCap,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { AuditLogModal, Avatar } from './UI';
import ProfileModal from './ProfileModal';
import MyScheduleModal from './MyScheduleModal';
import { hasPermission } from '../utils/security';

export const ROLE_META = {
  mahasiswa: {
    badge: 'MAHASISWA',
    footer: 'Mahasiswa / Asisten',
    defaultRoute: '/mahasiswa/status',
    menus: [
      { to: '/mahasiswa/status', label: 'Status Seleksi', icon: Activity },
      { to: '/mahasiswa/jadwal', label: 'Jadwal Mengajar', icon: CalendarCheck },
    ],
  },
  koordinator: {
    badge: 'KOORDINATOR LAB',
    footer: 'Koordinator Lab',
    defaultRoute: '/koordinator/dashboard',
    sections: [
      {
        title: 'Open Recruitment',
        items: [
          { to: '/koordinator/dashboard', label: 'Periode OR', icon: LayoutDashboard },
          { to: '/koordinator/verifikasi', label: 'Verifikasi Berkas', icon: FileCheck2 },
          { to: '/koordinator/wawancara', label: 'Wawancara', icon: MessageSquare },
          { to: '/koordinator/upgrading', label: 'Upgrading', icon: GraduationCap },
          { to: '/koordinator/nilai', label: 'Rekap Nilai', icon: Award },
        ],
      },
      {
        title: 'Praktikum',
        items: [
          { to: '/koordinator/praktikum', label: 'Jadwal Praktikum', icon: Calendar },
          { to: '/koordinator/jadwal', label: 'Jadwal Mengajar', icon: CalendarCheck },
        ],
      },
    ],
    menus: [],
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
 * Official Laboratory of System Development vector logo (/logo-lab.svg).
 */
export function LabLogo({ className = 'h-7 w-auto' }) {
  return (
    <img
      src="/logo-lab.svg"
      alt="Logo Laboratory of System Development"
      className={`select-none object-contain ${className}`}
    />
  );
}

export function BrandMark({ size = 'md' }) {
  const box = size === 'lg' ? 'h-11 w-11 p-2' : 'h-9 w-9 p-1.5';
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-xl border border-[var(--border-default)] bg-white shadow-surface ${box}`}
    >
      <LabLogo className="h-full w-full" />
    </span>
  );
}

function NotificationPanel({ notifications, onClose, className = '' }) {
  return (
    <div
      role="region"
      aria-label="Daftar notifikasi"
      className={`rounded-2xl border border-[var(--border-default)] bg-white p-4 shadow-elevated ${className}`}
    >
      <div className="mb-2.5 flex items-center justify-between border-b border-[var(--border-default)] pb-2">
        <p className="text-xs font-bold text-[var(--ink-primary)]">Notifikasi</p>
        <button
          type="button"
          onClick={onClose}
          className="focus-ring rounded-lg px-2 py-1 text-[11px] font-semibold text-[var(--ink-secondary)] hover:bg-[var(--bg-canvas)] hover:text-[var(--ink-primary)]"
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
            <div key={n.id} className="rounded-xl bg-[var(--bg-canvas)] px-3 py-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-semibold text-[var(--ink-primary)]">{n.title}</span>
                <span className="tabular shrink-0 text-[11px] text-[var(--ink-muted)]">
                  {n.createdAt}
                </span>
              </div>
              <p className="mt-0.5 break-words text-xs text-[var(--ink-secondary)]">
                {n.message}
              </p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function PublicLayout({ children }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { pathname } = useLocation();
  const { currentUser } = useApp();
  const isHome = pathname === '/';
  const isDaftar = pathname === '/daftar';
  const hasValidRole =
    currentUser &&
    typeof currentUser.role === 'string' &&
    Object.prototype.hasOwnProperty.call(ROLE_META, currentUser.role);
  const dashboardPath = hasValidRole ? ROLE_META[currentUser.role].defaultRoute : null;

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  return (
    <div className="flex min-h-screen flex-col overflow-x-clip bg-[var(--bg-canvas)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-[var(--accent-primary)] focus:px-4 focus:py-2 text-[13px] font-semibold text-white"
      >
        Lewati ke konten
      </a>

      <header className="sticky top-0 z-30 border-b border-[var(--border-default)] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1140px] items-center justify-between gap-3 px-4 sm:px-6">
          <Link to="/" className="focus-ring flex min-w-0 items-center gap-2.5 rounded-xl">
            <BrandMark />
            <div className="min-w-0 leading-tight">
              <span className="font-display block truncate text-[15px] font-bold tracking-[-0.02em] text-[var(--ink-primary)]">
                RekrutAslab
              </span>
              <span className="block truncate text-[11px] font-medium text-[var(--ink-secondary)]">
                Lab System Development
              </span>
            </div>
          </Link>

          <nav aria-label="Navigasi publik" className="hidden items-center gap-2 md:flex">
            <Link
              to="/"
              className={`focus-ring inline-flex min-h-[40px] items-center rounded-xl px-3.5 text-[13px] font-semibold transition ${
                isHome
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-canvas)] hover:text-[var(--ink-primary)]'
              }`}
            >
              Beranda
            </Link>
            {!currentUser && (
              <Link
                to="/daftar"
                className={`focus-ring inline-flex min-h-[40px] items-center rounded-xl px-3.5 text-[13px] font-semibold transition ${
                  isDaftar
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-canvas)] hover:text-[var(--ink-primary)]'
                }`}
              >
                Pendaftaran
              </Link>
            )}
            <Link to={dashboardPath || '/login'} className="btn-primary">
              {dashboardPath ? 'Dashboard' : 'Masuk'}
            </Link>
          </nav>

          <button
            type="button"
            onClick={() => setDrawerOpen((o) => !o)}
            className="focus-ring inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--ink-primary)] hover:bg-[var(--bg-canvas)] md:hidden"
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
                className={`flex min-h-[40px] items-center rounded-xl px-3 text-[13px] font-semibold ${
                  isHome
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                    : 'text-[var(--ink-primary)] hover:bg-[var(--bg-canvas)]'
                }`}
              >
                Beranda
              </Link>
              {!currentUser && (
                <Link
                  to="/daftar"
                  onClick={() => setDrawerOpen(false)}
                  className={`flex min-h-[40px] items-center rounded-xl px-3 text-[13px] font-semibold ${
                    isDaftar
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                      : 'text-[var(--ink-primary)] hover:bg-[var(--bg-canvas)]'
                  }`}
                >
                  Pendaftaran
                </Link>
              )}
              <Link
                to={dashboardPath || '/login'}
                onClick={() => setDrawerOpen(false)}
                className="btn-primary w-full"
              >
                {dashboardPath ? 'Buka Dashboard' : 'Masuk'}
              </Link>
            </div>
          </nav>
        )}
      </header>

      <main id="main-content" className="flex-1">
        {children}
      </main>

      <footer className="border-t border-[var(--border-default)] bg-white px-4 py-4">
        <div className="mx-auto flex max-w-[1140px] flex-wrap items-center justify-center gap-2 text-center text-xs text-[var(--ink-secondary)]">
          <LabLogo className="h-4 w-4 shrink-0" />
          <span>© {new Date().getFullYear()} RekrutAslab · Laboratory of System Development</span>
        </div>
      </footer>
    </div>
  );
}

export function DashboardLayout({
  role,
  title,
  subtitle,
  headerRight,
  switcherMode = 'auto',
  children,
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const logoutRef = useRef(false);

  const {
    currentUser,
    loading,
    logout,
    periods,
    selectedPeriod,
    selectPeriod,
    semesters,
    selectedSemester,
    selectSemester,
    mySchedules,
    auditLogs,
    notifications,
    unreadNotifCount,
    markNotificationsRead,
    syncError,
    refreshWorkspace,
  } = useApp();

  const navigate = useNavigate();
  const { pathname } = useLocation();

  // Unread audit-log tracking: remember newest log timestamp the user has already opened
  const auditSeenKey = currentUser?.id ? `rekrutaslab_audit_seen_${currentUser.id}` : '';
  const [auditSeenMs, setAuditSeenMs] = useState(0);
  useEffect(() => {
    if (!auditSeenKey) {
      setAuditSeenMs(0);
      return;
    }
    try {
      setAuditSeenMs(Number(window.localStorage.getItem(auditSeenKey)) || 0);
    } catch {
      setAuditSeenMs(0);
    }
  }, [auditSeenKey]);
  const unreadAuditCount = (Array.isArray(auditLogs) ? auditLogs : []).filter((l) => {
    const ms = Date.parse(l?.timestamp || '');
    return Number.isFinite(ms) && ms > auditSeenMs;
  }).length;
  const openAudit = () => {
    const newest = (Array.isArray(auditLogs) ? auditLogs : []).reduce((max, l) => {
      const ms = Date.parse(l?.timestamp || '');
      return Number.isFinite(ms) && ms > max ? ms : max;
    }, auditSeenMs);
    if (newest > auditSeenMs && auditSeenKey) {
      try {
        window.localStorage.setItem(auditSeenKey, String(newest));
      } catch {
        // Ignore storage restriction
      }
      setAuditSeenMs(newest);
    }
    setAuditOpen(true);
  };
  const meta =
    typeof role === 'string' && Object.prototype.hasOwnProperty.call(ROLE_META, role)
      ? ROLE_META[role]
      : ROLE_META.mahasiswa;
  const canReadAudit = hasPermission(currentUser, 'audit:read');
  const canEditPersonalSchedule = role === 'mahasiswa' || role === 'koordinator';
  const effectiveSwitcher =
    switcherMode !== 'auto'
      ? switcherMode
      : role === 'kepala'
      ? 'semester'
      : role === 'koordinator'
      ? pathname === '/koordinator/dashboard' || pathname === '/koordinator/praktikum'
        ? 'none'
        : pathname === '/koordinator/jadwal'
        ? 'semester'
        : 'period'
      : 'none';
  const showPeriodSwitcher = effectiveSwitcher === 'period' && periods.length > 1;
  const showSemesterSwitcher = effectiveSwitcher === 'semester' && semesters.length > 1;

  // Close menus on route change
  useEffect(() => {
    setDrawerOpen(false);
    setNotifOpen(false);
  }, [pathname]);

  // Dismiss notification panel & mobile drawer via Escape
  useEffect(() => {
    if (!notifOpen && !drawerOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setNotifOpen(false);
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [notifOpen, drawerOpen]);

  const handleLogout = async () => {
    if (logoutRef.current || loggingOut) return;
    logoutRef.current = true;
    setLoggingOut(true);
    try {
      await logout();
      navigate('/login');
    } finally {
      logoutRef.current = false;
      setLoggingOut(false);
    }
  };

  const toggleNotif = () => {
    const next = !notifOpen;
    setNotifOpen(next);
    if (next) {
      setDrawerOpen(false);
      if (unreadNotifCount > 0) markNotificationsRead();
    }
  };

  return (
    <div className="min-h-screen overflow-x-clip bg-[var(--bg-canvas)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-[var(--accent-primary)] focus:px-4 focus:py-2 text-[13px] font-semibold text-white"
      >
        Lewati ke konten
      </a>

      {/* Fixed Desktop Sidebar — stays completely stationary while page content scrolls */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:w-[248px] lg:flex-col lg:justify-between lg:overflow-y-auto lg:border-r lg:border-[var(--border-default)] lg:bg-white lg:px-4 lg:py-5 print:hidden">
        <div>
          <Link to="/" className="focus-ring flex items-center gap-2.5 rounded-xl px-1 py-1">
            <BrandMark />
            <div className="min-w-0 leading-tight">
              <span className="font-display block truncate text-[15px] font-bold tracking-[-0.02em] text-[var(--ink-primary)]">
                RekrutAslab
              </span>
              <span className="block truncate text-[11px] font-medium text-[var(--ink-secondary)]">
                Lab System Development
              </span>
            </div>
          </Link>

          <nav aria-label={`Menu ${meta.footer}`} className="mt-6 flex flex-col gap-1">
            {Array.isArray(meta.sections) && meta.sections.length > 0
              ? meta.sections.map((section, idx) => (
                  <div key={section.title} className={idx > 0 ? 'mt-4 space-y-1' : 'space-y-1'}>
                    <p className="px-3 pb-1 text-[10.5px] font-bold uppercase tracking-[0.07em] text-[var(--ink-muted)]">
                      {section.title}
                    </p>
                    {section.items.map((item) => {
                      const Icon = item.icon;
                      return (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          className={({ isActive }) =>
                            `focus-ring flex min-h-[40px] items-center gap-2.5 rounded-xl px-3 text-[13px] transition duration-150 ${
                              isActive
                                ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-primary)]'
                                : 'font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-canvas)] hover:text-[var(--ink-primary)]'
                            }`
                          }
                        >
                          <Icon className="h-[17px] w-[17px] shrink-0" aria-hidden="true" />
                          <span className="truncate">{item.label}</span>
                        </NavLink>
                      );
                    })}
                  </div>
                ))
              : meta.menus.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      className={({ isActive }) =>
                        `focus-ring flex min-h-[40px] items-center gap-2.5 rounded-xl px-3 text-[13px] transition duration-150 ${
                          isActive
                            ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-primary)]'
                            : 'font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-canvas)] hover:text-[var(--ink-primary)]'
                        }`
                      }
                    >
                      <Icon className="h-[17px] w-[17px] shrink-0" aria-hidden="true" />
                      <span className="truncate">{item.label}</span>
                    </NavLink>
                  );
                })}
          </nav>

          {((meta.personalMenus || []).length > 0 || canEditPersonalSchedule || canReadAudit) && (
            <div className="mt-4 space-y-1 border-t border-[var(--border-default)] pt-3">
              {(meta.personalMenus || []).map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `focus-ring flex min-h-[40px] items-center gap-2.5 rounded-xl px-3 text-[13px] transition duration-150 ${
                        isActive
                          ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-primary)]'
                          : 'font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-canvas)] hover:text-[var(--ink-primary)]'
                      }`
                    }
                  >
                    <Icon className="h-[17px] w-[17px] shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                );
              })}

              {canEditPersonalSchedule && (
                <button
                  type="button"
                  onClick={() => setScheduleOpen(true)}
                  className="focus-ring flex min-h-[40px] w-full items-center justify-between rounded-xl px-3 text-[13px] font-medium text-[var(--ink-secondary)] transition hover:bg-[var(--bg-canvas)] hover:text-[var(--ink-primary)]"
                >
                  <span className="inline-flex min-w-0 items-center gap-2.5">
                    <BookOpen className="h-[17px] w-[17px] shrink-0 text-[var(--accent-primary)]" />
                    <span className="truncate">Jadwal Kuliah Saya</span>
                  </span>
                  <span className="tabular shrink-0 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-primary)]">
                    {mySchedules.length}
                  </span>
                </button>
              )}

              {canReadAudit && (
                <button
                  type="button"
                  onClick={() => openAudit()}
                  className="focus-ring flex min-h-[40px] w-full items-center justify-between rounded-xl px-3 text-[13px] font-medium text-[var(--ink-secondary)] transition hover:bg-[var(--bg-canvas)] hover:text-[var(--ink-primary)]"
                >
                  <span className="inline-flex min-w-0 items-center gap-2.5">
                    <ShieldCheck className="h-[17px] w-[17px] shrink-0 text-[var(--accent-primary)]" />
                    <span className="truncate">Audit Log</span>
                  </span>
                  {unreadAuditCount > 0 && (
                    <span className="tabular shrink-0 rounded-full bg-[var(--accent-primary)] px-2 py-0.5 text-[11px] font-semibold text-white">
                      {unreadAuditCount > 99 ? '99+' : unreadAuditCount}
                    </span>
                  )}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="space-y-2.5 border-t border-[var(--border-default)] pt-4">
          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            className="focus-ring flex w-full items-center gap-2.5 rounded-xl bg-[var(--bg-canvas)] p-2.5 text-left transition hover:bg-[var(--bg-subtle)]"
            title="Pengaturan akun, foto profil & password"
          >
            <Avatar
              name={currentUser?.nama || meta.footer}
              src={currentUser?.avatarUrl}
              tone="solid"
              size="md"
            />
            <div className="min-w-0 leading-tight">
              <p className="truncate text-xs font-bold text-[var(--ink-primary)]">
                {currentUser?.nama || meta.footer}
              </p>
              <p className="mt-0.5 truncate text-[11px] font-medium text-[var(--ink-secondary)]">
                {meta.footer}
              </p>
            </div>
          </button>

          <button
            type="button"
            disabled={loggingOut}
            onClick={handleLogout}
            className="focus-ring flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--status-danger-bg)] text-[13px] font-medium text-[var(--status-danger-fg)] transition hover:bg-[#FEE2E2] disabled:opacity-60"
          >
            <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
            {loggingOut ? 'Keluar…' : 'Logout'}
          </button>
        </div>
      </aside>

      {/* Main Column offset by fixed 248px sidebar on desktop */}
      <div className="flex min-h-screen min-w-0 flex-col lg:pl-[248px] print:pl-0">
        {/* Sticky Mobile & Tablet Topbar */}
        <header className="sticky top-0 z-30 border-b border-[var(--border-default)] bg-white/95 backdrop-blur-md lg:hidden print:hidden">
          <div className="flex h-[60px] items-center justify-between gap-3 px-4 sm:px-6">
            <Link to="/" className="focus-ring flex min-w-0 items-center gap-2.5 rounded-xl">
              <BrandMark />
              <div className="min-w-0 leading-tight">
                <span className="font-display block truncate text-[15px] font-bold tracking-[-0.02em] text-[var(--ink-primary)]">
                  RekrutAslab
                </span>
                <span className="hidden truncate text-[11px] font-medium text-[var(--ink-secondary)] sm:block">
                  Lab System Development
                </span>
              </div>
            </Link>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={toggleNotif}
                className="focus-ring relative inline-flex h-10 w-10 items-center justify-center rounded-xl text-[var(--ink-secondary)] hover:bg-[var(--bg-canvas)] hover:text-[var(--ink-primary)]"
                aria-label="Notifikasi"
                aria-expanded={notifOpen}
              >
                <Bell className="h-5 w-5" />
                {unreadNotifCount > 0 && (
                  <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[var(--accent-primary)]" />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setNotifOpen(false);
                  setDrawerOpen((o) => !o);
                }}
                className="focus-ring inline-flex h-10 w-10 items-center justify-center rounded-xl text-[var(--ink-primary)] hover:bg-[var(--bg-canvas)]"
                aria-label={drawerOpen ? 'Tutup menu' : 'Buka menu'}
                aria-expanded={drawerOpen}
              >
                {drawerOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
            </div>
          </div>

          {drawerOpen && (
            <nav className="max-h-[calc(100vh-60px)] space-y-1 overflow-y-auto border-t border-[var(--border-default)] bg-white px-4 py-3 sm:px-6">
              {Array.isArray(meta.sections) && meta.sections.length > 0
                ? meta.sections.map((section, idx) => (
                    <div key={section.title} className={idx > 0 ? 'mt-3 space-y-1' : 'space-y-1'}>
                      <p className="px-3 pb-0.5 text-[10.5px] font-bold uppercase tracking-[0.07em] text-[var(--ink-muted)]">
                        {section.title}
                      </p>
                      {section.items.map((item) => {
                        const Icon = item.icon;
                        return (
                          <NavLink
                            key={item.to}
                            to={item.to}
                            onClick={() => setDrawerOpen(false)}
                            className={({ isActive }) =>
                              `flex min-h-[42px] items-center gap-3 rounded-xl px-3 text-[13px] ${
                                isActive
                                  ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-primary)]'
                                  : 'font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-canvas)]'
                              }`
                            }
                          >
                            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                            <span>{item.label}</span>
                          </NavLink>
                        );
                      })}
                    </div>
                  ))
                : meta.menus.map((item) => {
                    const Icon = item.icon;
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        onClick={() => setDrawerOpen(false)}
                        className={({ isActive }) =>
                          `flex min-h-[42px] items-center gap-3 rounded-xl px-3 text-[13px] ${
                            isActive
                              ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-primary)]'
                              : 'font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-canvas)]'
                          }`
                        }
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{item.label}</span>
                      </NavLink>
                    );
                  })}

              {((meta.personalMenus || []).length > 0 ||
                canEditPersonalSchedule ||
                canReadAudit) && (
                <div className="my-2 border-t border-[var(--border-default)] pt-2 space-y-1">
                  {(meta.personalMenus || []).map((item) => {
                    const Icon = item.icon;
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        onClick={() => setDrawerOpen(false)}
                        className={({ isActive }) =>
                          `flex min-h-[42px] items-center gap-3 rounded-xl px-3 text-[13px] ${
                            isActive
                              ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-primary)]'
                              : 'font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-canvas)]'
                          }`
                        }
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{item.label}</span>
                      </NavLink>
                    );
                  })}

                  {canEditPersonalSchedule && (
                    <button
                      type="button"
                      onClick={() => {
                        setDrawerOpen(false);
                        setScheduleOpen(true);
                      }}
                      className="flex min-h-[42px] w-full items-center justify-between rounded-xl px-3 text-[13px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-canvas)]"
                    >
                      <span className="inline-flex items-center gap-3">
                        <BookOpen className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
                        Jadwal Kuliah Saya
                      </span>
                      <span className="tabular rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-semibold">
                        {mySchedules.length}
                      </span>
                    </button>
                  )}

                  {canReadAudit && (
                    <button
                      type="button"
                      onClick={() => {
                        setDrawerOpen(false);
                        openAudit();
                      }}
                      className="flex min-h-[42px] w-full items-center justify-between rounded-xl px-3 text-[13px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-canvas)]"
                    >
                      <span className="inline-flex items-center gap-3">
                        <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
                        Audit Log
                      </span>
                      {unreadAuditCount > 0 && (
                        <span className="tabular rounded-full bg-[var(--accent-primary)] px-2 py-0.5 text-[11px] font-semibold text-white">
                          {unreadAuditCount > 99 ? '99+' : unreadAuditCount}
                        </span>
                      )}
                    </button>
                  )}
                </div>
              )}

              <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-canvas)] p-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    setProfileOpen(true);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  <Avatar
                    name={currentUser?.nama || meta.footer}
                    src={currentUser?.avatarUrl}
                    tone="solid"
                    size="sm"
                  />
                  <div className="min-w-0 leading-tight">
                    <p className="truncate text-xs font-bold text-[var(--ink-primary)]">
                      {currentUser?.nama}
                    </p>
                    <p className="truncate text-[11px] text-[var(--ink-secondary)]">Edit profil</p>
                  </div>
                </button>
                <button
                  type="button"
                  disabled={loggingOut}
                  onClick={handleLogout}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg bg-[var(--status-danger-bg)] px-3 text-xs font-semibold text-[var(--status-danger-fg)] disabled:opacity-60"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  {loggingOut ? 'Keluar…' : 'Logout'}
                </button>
              </div>
            </nav>
          )}
        </header>

        {/* Backdrop to dismiss notification panel on outside click */}
        {notifOpen && (
          <div
            className="fixed inset-0 z-30 bg-transparent print:hidden"
            onClick={() => setNotifOpen(false)}
            aria-hidden="true"
          />
        )}

        {/* Mobile/Tablet Notification Popover anchored directly beneath sticky topbar */}
        {notifOpen && (
          <NotificationPanel
            notifications={notifications}
            onClose={() => setNotifOpen(false)}
            className="fixed left-4 right-4 top-[68px] z-40 sm:left-auto sm:right-6 sm:w-80 lg:hidden print:hidden"
          />
        )}

        <main
          id="main-content"
          className="mx-auto w-full max-w-[1140px] flex-1 px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-8"
        >
          {syncError && (
            <div
              role="alert"
              className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-3 text-xs font-semibold text-[var(--status-danger-fg)] print:hidden"
            >
              <span className="min-w-0 flex-1 break-words">{syncError}</span>
              <button
                type="button"
                onClick={() => refreshWorkspace()}
                className="btn-action shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Coba Lagi
              </button>
            </div>
          )}

          {/* Uniform Page Header */}
          <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0">
              <h1 className="text-[22px] font-bold leading-tight tracking-[-0.025em] text-[var(--ink-primary)] sm:text-[26px]">
                {title}
              </h1>
              {subtitle && (
                <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">{subtitle}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 print:hidden">
              {showPeriodSwitcher && (
                <div className="relative inline-flex max-w-full">
                  <select
                    aria-label="Pilih periode OR"
                    title={selectedPeriod?.nama || undefined}
                    disabled={loading}
                    value={selectedPeriod?.id || ''}
                    onChange={(e) => selectPeriod(e.target.value)}
                    className="input-field min-h-[40px] w-auto max-w-full cursor-pointer appearance-none py-2 pl-3.5 pr-9 text-[13px] font-semibold disabled:opacity-60 sm:max-w-[340px]"
                  >
                    {periods.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nama}
                        {p.isFinalized
                          ? ' — Selesai'
                          : p.status === 'Dibuka'
                          ? ' — Dibuka'
                          : ' — Ditutup'}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                    aria-hidden="true"
                  />
                </div>
              )}
              {showSemesterSwitcher && (
                <div className="relative inline-flex max-w-full">
                  <select
                    aria-label="Pilih semester praktikum"
                    title={selectedSemester?.nama || undefined}
                    disabled={loading}
                    value={selectedSemester?.id || ''}
                    onChange={(e) => selectSemester(e.target.value)}
                    className="input-field min-h-[40px] w-auto max-w-full cursor-pointer appearance-none py-2 pl-3.5 pr-9 text-[13px] font-semibold disabled:opacity-60 sm:max-w-[340px]"
                  >
                    {semesters.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.nama}
                        {s.isApproved
                          ? ' — Disahkan'
                          : s.approvalStatus === 'Perlu Revisi'
                          ? ' — Revisi'
                          : ' — Aktif'}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                    aria-hidden="true"
                  />
                </div>
              )}
              {headerRight}
              <div className="relative hidden lg:block">
                <button
                  type="button"
                  onClick={toggleNotif}
                  className="focus-ring relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border-default)] bg-white text-[var(--ink-secondary)] transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-canvas)] hover:text-[var(--ink-primary)]"
                  aria-label="Notifikasi"
                  aria-expanded={notifOpen}
                >
                  <Bell className="h-4 w-4" />
                  {unreadNotifCount > 0 && (
                    <span className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-[var(--accent-primary)]" />
                  )}
                </button>

                {notifOpen && (
                  <NotificationPanel
                    notifications={notifications}
                    onClose={() => setNotifOpen(false)}
                    className="absolute right-0 top-full z-40 mt-2 w-80"
                  />
                )}
              </div>
            </div>
          </div>

          {children}
        </main>
      </div>

      <ProfileModal open={profileOpen} onClose={() => setProfileOpen(false)} />
      {canEditPersonalSchedule && (
        <MyScheduleModal open={scheduleOpen} onClose={() => setScheduleOpen(false)} />
      )}
      {canReadAudit && (
        <AuditLogModal open={auditOpen} onClose={() => setAuditOpen(false)} logs={auditLogs} />
      )}
    </div>
  );
}
