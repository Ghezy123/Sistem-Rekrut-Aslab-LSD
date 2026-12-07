import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AppProvider, useApp } from './context/AppContext';
import { ROLE_META, LabLogo } from './components/Layout';
import { Toast } from './components/UI';
import ErrorBoundary from './components/ErrorBoundary';

import LandingPage from './pages/LandingPage';
import PublicPendaftaranPage from './pages/PublicPendaftaranPage';
import LoginPage from './pages/LoginPage';
import StatusSeleksiPage from './pages/mahasiswa/StatusSeleksiPage';
import PemilihanJadwalPage from './pages/mahasiswa/PemilihanJadwalPage';
import DashboardMasterPage from './pages/koordinator/DashboardMasterPage';
import PraktikumPage from './pages/koordinator/PraktikumPage';
import VerifikasiBerkasPage from './pages/koordinator/VerifikasiBerkasPage';
import WawancaraPage from './pages/koordinator/WawancaraPage';
import UpgradingPage from './pages/koordinator/UpgradingPage';
import InputNilaiPage from './pages/koordinator/InputNilaiPage';
import PengesahanJadwalPage from './pages/kepala/PengesahanJadwalPage';
import RekapHonorariumPage from './pages/kepala/RekapHonorariumPage';
import KelolaAkunPage from './pages/admin/KelolaAkunPage';

function SplashLoader() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[var(--bg-canvas)]">
      <LabLogo className="h-11 w-11 animate-pulse" />
      <p className="text-xs font-semibold text-[var(--ink-secondary)]">Memuat RekrutAslab…</p>
    </div>
  );
}

function hasKnownRole(role) {
  return typeof role === 'string' && Object.prototype.hasOwnProperty.call(ROLE_META, role);
}

function getSafeDefaultRoute(role) {
  return hasKnownRole(role) ? ROLE_META[role].defaultRoute : '/login';
}

function RequireRole({ role, children }) {
  const { currentUser, initializing } = useApp();
  if (initializing) return <SplashLoader />;
  if (!currentUser || !hasKnownRole(currentUser.role)) return <Navigate to="/login" replace />;
  if (currentUser.role !== role) {
    return <Navigate to={getSafeDefaultRoute(currentUser.role)} replace />;
  }
  return children;
}

function GuestOnly({ children }) {
  const { currentUser, initializing } = useApp();
  if (initializing) return <SplashLoader />;
  if (currentUser && hasKnownRole(currentUser.role)) {
    return <Navigate to={getSafeDefaultRoute(currentUser.role)} replace />;
  }
  return children;
}

function AppRoutes() {
  const { toast } = useApp();
  return (
    <>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route
          path="/daftar"
          element={
            <GuestOnly>
              <PublicPendaftaranPage />
            </GuestOnly>
          }
        />
        <Route
          path="/login"
          element={
            <GuestOnly>
              <LoginPage />
            </GuestOnly>
          }
        />

        {/* Mahasiswa / Asisten — pendaftaran dilakukan pra-login (/daftar) atau modal daftar ulang di Status Seleksi */}
        <Route
          path="/mahasiswa/pendaftaran"
          element={<Navigate to="/mahasiswa/status" replace />}
        />
        <Route
          path="/mahasiswa/status"
          element={
            <RequireRole role="mahasiswa">
              <StatusSeleksiPage />
            </RequireRole>
          }
        />
        <Route
          path="/mahasiswa/jadwal"
          element={
            <RequireRole role="mahasiswa">
              <PemilihanJadwalPage />
            </RequireRole>
          }
        />

        {/* Koordinator Lab */}
        <Route
          path="/koordinator/dashboard"
          element={
            <RequireRole role="koordinator">
              <DashboardMasterPage />
            </RequireRole>
          }
        />
        <Route
          path="/koordinator/verifikasi"
          element={
            <RequireRole role="koordinator">
              <VerifikasiBerkasPage />
            </RequireRole>
          }
        />
        <Route
          path="/koordinator/wawancara"
          element={
            <RequireRole role="koordinator">
              <WawancaraPage />
            </RequireRole>
          }
        />
        <Route
          path="/koordinator/upgrading"
          element={
            <RequireRole role="koordinator">
              <UpgradingPage />
            </RequireRole>
          }
        />
        <Route
          path="/koordinator/nilai"
          element={
            <RequireRole role="koordinator">
              <InputNilaiPage />
            </RequireRole>
          }
        />
        <Route
          path="/koordinator/praktikum"
          element={
            <RequireRole role="koordinator">
              <PraktikumPage />
            </RequireRole>
          }
        />
        <Route
          path="/koordinator/jadwal"
          element={
            <RequireRole role="koordinator">
              <PemilihanJadwalPage role="koordinator" />
            </RequireRole>
          }
        />

        {/* Kepala Laboratorium */}
        <Route
          path="/kepala/pengesahan"
          element={
            <RequireRole role="kepala">
              <PengesahanJadwalPage />
            </RequireRole>
          }
        />
        <Route
          path="/kepala/rekap"
          element={
            <RequireRole role="kepala">
              <RekapHonorariumPage />
            </RequireRole>
          }
        />

        {/* Admin */}
        <Route
          path="/admin/akun"
          element={
            <RequireRole role="admin">
              <KelolaAkunPage />
            </RequireRole>
          }
        />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toast toast={toast} />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </AppProvider>
    </ErrorBoundary>
  );
}
