import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Calendar } from 'lucide-react';
import { PublicLayout, LabLogo, ROLE_META } from '../components/Layout';
import { StatusBadge } from '../components/UI';
import { useApp } from '../context/AppContext';
import { formatShortDateId } from '../utils/security';

const STEPS = [
  { num: '01', title: 'Pendaftaran', desc: 'Isi biodata, jadwal kuliah & unggah PDF.' },
  { num: '02', title: 'Aktivasi & Berkas', desc: 'Aktivasi akun Admin & verifikasi berkas.' },
  { num: '03', title: 'Wawancara', desc: 'Penjadwalan & konfirmasi sesi wawancara.' },
  { num: '04', title: 'Magang & Upgrading', desc: 'Pelatihan, latihan & tugas besar.' },
];

export default function LandingPage() {
  const { currentUser, initializing, publicPeriod, refreshPublicPeriod } = useApp();
  const hasKnownRole =
    currentUser &&
    typeof currentUser.role === 'string' &&
    Object.prototype.hasOwnProperty.call(ROLE_META, currentUser.role);
  const dashboardPath = hasKnownRole ? ROLE_META[currentUser.role].defaultRoute : null;
  const isPeriodOpen = publicPeriod?.status === 'Dibuka';
  const isKnownClosed = !initializing && publicPeriod && !isPeriodOpen;

  useEffect(() => {
    refreshPublicPeriod();
  }, [refreshPublicPeriod]);

  return (
    <PublicLayout>
      <div className="mx-auto max-w-[1140px] px-4 py-6 sm:px-6 sm:py-8">
        {/* Hero */}
        <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#1E40AF] to-[#1D63ED] p-6 text-white sm:p-10 lg:p-12">
          <div className="relative z-10 grid items-center gap-8 lg:grid-cols-[1.25fr_0.75fr]">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white p-1.5 shadow-surface lg:hidden">
                  <LabLogo className="h-full w-full" />
                </span>
                <span className="inline-flex items-center rounded-full border border-white/25 bg-white/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.08em]">
                  Laboratory of System Development
                </span>
              </div>

              <h1 className="mt-4 text-[28px] font-extrabold leading-[1.15] tracking-[-0.03em] sm:text-[40px] lg:text-[44px]">
                Rekrutmen Asisten Laboratorium
              </h1>

              <div className="mt-6 flex flex-col gap-2.5 sm:mt-7 sm:flex-row sm:items-center">
                {initializing ? (
                  <span className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-white/25 bg-white/10 px-5 py-2.5 text-[13px] font-semibold text-white/90">
                    Memeriksa status…
                  </span>
                ) : dashboardPath ? (
                  <Link
                    to={dashboardPath}
                    className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-white px-5 py-2.5 text-[13px] font-semibold text-[#1D63ED] transition hover:bg-[#EEF4FF]"
                  >
                    Buka Dashboard
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                ) : (
                  <>
                    <Link
                      to="/daftar"
                      className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-[13px] font-semibold transition ${
                        isKnownClosed
                          ? 'border border-white/30 bg-white/15 text-white/90 hover:bg-white/25'
                          : 'bg-white text-[#1D63ED] hover:bg-[#EEF4FF]'
                      }`}
                    >
                      {isKnownClosed ? 'Info Pendaftaran' : 'Daftar Sekarang'}
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                    <Link
                      to="/login"
                      className={`inline-flex min-h-[42px] items-center justify-center rounded-xl px-5 py-2.5 text-[13px] font-semibold transition ${
                        isKnownClosed
                          ? 'bg-white text-[#1D63ED] hover:bg-[#EEF4FF]'
                          : 'border border-white/35 bg-white/10 text-white hover:bg-white/20'
                      }`}
                    >
                      Masuk Akun
                    </Link>
                  </>
                )}
              </div>
            </div>

            {/* Official Lab Logo inside Orbit */}
            <div className="relative hidden h-[220px] items-center justify-center lg:flex">
              <svg viewBox="0 0 320 260" className="absolute inset-0 h-full w-full" aria-hidden="true">
                <circle cx="160" cy="130" r="68" fill="none" stroke="rgba(255,255,255,0.22)" />
                <circle cx="160" cy="130" r="98" fill="none" stroke="rgba(255,255,255,0.16)" />
                <circle cx="160" cy="130" r="126" fill="none" stroke="rgba(255,255,255,0.12)" />
                <line x1="20" y1="130" x2="300" y2="130" stroke="rgba(255,255,255,0.12)" />
                <line x1="160" y1="6" x2="160" y2="254" stroke="rgba(255,255,255,0.12)" />
                <circle cx="62" cy="130" r="3.5" fill="#FFFFFF" />
                <circle cx="160" cy="32" r="3.5" fill="#FFFFFF" />
                <circle cx="258" cy="130" r="3.5" fill="#FFFFFF" />
                <circle cx="160" cy="228" r="3.5" fill="#FFFFFF" />
              </svg>
              <div className="relative flex h-24 w-24 items-center justify-center rounded-3xl bg-white p-4 shadow-elevated">
                <LabLogo className="h-full w-full" />
              </div>
            </div>
          </div>
        </section>

        {/* Period Date Bar */}
        {publicPeriod && (
          <section className="card mt-5 flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <StatusBadge status={isPeriodOpen ? 'Dibuka' : 'Ditutup'} showDot />
              <span className="min-w-0 break-words text-[13px] font-bold text-[var(--ink-primary)]">
                Periode {publicPeriod.nama}
              </span>
            </div>
            <span className="tabular inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--ink-secondary)]">
              <Calendar className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
              {formatShortDateId(publicPeriod.tanggalMulai)} s.d. {formatShortDateId(publicPeriod.tanggalTutup)}
            </span>
          </section>
        )}

        {/* 4 OR Steps */}
        <section className="mt-6 pb-4">
          <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s) => (
              <li key={s.num} className="card flex h-full items-start gap-3 p-4">
                <span className="tabular mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-xs font-bold text-[var(--accent-primary)]">
                  {s.num}
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-bold leading-snug text-[var(--ink-primary)]">
                    {s.title}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--ink-secondary)]">
                    {s.desc}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </PublicLayout>
  );
}
