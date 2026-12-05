import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { PublicLayout, LabLogo, ROLE_META } from '../components/Layout';
import { useApp } from '../context/AppContext';

const STEPS = [
  { num: '01', title: 'Daftar', desc: 'Isi jadwal kuliah & unggah PDF.' },
  { num: '02', title: 'Verifikasi', desc: 'Cek kelengkapan CV & transkrip.' },
  { num: '03', title: 'Seleksi', desc: 'Wawancara, upgrading & tugas besar.' },
  { num: '04', title: 'Penjadwalan', desc: 'Pilih kelas tanpa bentrok.' },
];

export default function LandingPage() {
  const { currentUser } = useApp();
  const dashboardPath = currentUser && ROLE_META[currentUser.role]?.defaultRoute;

  return (
    <PublicLayout>
      <div className="mx-auto max-w-[1120px] px-4 py-6 sm:px-6 sm:py-8">
        {/* Hero */}
        <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#1E40AF] to-[#1D63ED] p-6 text-white sm:p-10 lg:p-12">
          <div className="relative z-10 grid items-center gap-8 lg:grid-cols-[1.25fr_0.75fr]">
            <div>
              <div className="flex items-center gap-2.5">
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

              <p className="mt-3 max-w-md text-sm leading-relaxed text-white/90 sm:text-[15px]">
                Portal terpadu pendaftaran, seleksi, hingga penjadwalan asisten praktikum.
              </p>

              <div className="mt-6 flex flex-col gap-2.5 sm:mt-7 sm:flex-row sm:items-center">
                {dashboardPath ? (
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
                      to="/login"
                      className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-white px-5 py-2.5 text-[13px] font-semibold text-[#1D63ED] transition hover:bg-[#EEF4FF]"
                    >
                      Daftar Sekarang
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                    <Link
                      to="/login"
                      className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-white/35 bg-white/10 px-5 py-2.5 text-[13px] font-semibold text-white transition hover:bg-white/20"
                    >
                      Masuk Akun
                    </Link>
                  </>
                )}
              </div>
            </div>

            {/* Official Lab Logo inside Orbit */}
            <div className="relative hidden h-[240px] items-center justify-center lg:flex">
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

        {/* 4 Steps */}
        <section className="mt-8 pb-4 sm:mt-10">
          <p className="section-eyebrow">Alur Seleksi</p>
          <h2 className="mt-1 text-xl font-extrabold text-[var(--ink-primary)] sm:text-[22px]">
            Empat Tahap Utama
          </h2>

          <ol className="mt-4 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s) => (
              <li
                key={s.num}
                className="card flex h-full items-start gap-3.5 p-4 sm:p-5 lg:flex-col"
              >
                <span className="tabular inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-xs font-bold text-[var(--accent-primary)]">
                  {s.num}
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[var(--ink-primary)]">{s.title}</h3>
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
