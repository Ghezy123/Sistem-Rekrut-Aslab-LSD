import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { PublicLayout, LabLogo } from '../components/Layout';

const STEPS = [
  { num: '01', title: 'Daftar', desc: 'Isi jadwal kuliah & unggah PDF.' },
  { num: '02', title: 'Verifikasi', desc: 'Cek kelengkapan CV & transkrip.' },
  { num: '03', title: 'Seleksi', desc: 'Wawancara, upgrading & tugas besar.' },
  { num: '04', title: 'Penjadwalan', desc: 'Pilih kelas tanpa bentrok.' },
];

export default function LandingPage() {
  return (
    <PublicLayout>
      <div className="mx-auto max-w-[1120px] px-4 py-8 sm:px-6">
        {/* Hero */}
        <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#1E40AF] to-[#1D63ED] p-7 text-white sm:p-12">
          <div className="relative z-10 grid items-center gap-8 lg:grid-cols-[1.25fr_0.75fr]">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-3 py-1 font-display text-[11px] font-bold uppercase tracking-[0.08em]">
                Laboratory of System Development
              </span>

              <h1 className="mt-4 font-display text-3xl font-extrabold leading-[1.12] tracking-[-0.03em] sm:text-5xl">
                Rekrutmen Asisten Laboratorium
              </h1>

              <p className="mt-3 max-w-md text-sm text-white/90 sm:text-base">
                Portal terpadu pendaftaran, seleksi, hingga penjadwalan asisten praktikum.
              </p>

              <div className="mt-7 flex flex-col gap-3 sm:flex-row">
                <Link
                  to="/login"
                  className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-semibold text-[#1D63ED] transition hover:bg-[#EEF4FF]"
                >
                  Daftar Sekarang
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link
                  to="/login"
                  className="inline-flex min-h-[46px] items-center justify-center rounded-xl border border-white/35 bg-white/10 px-5 py-3 text-sm font-semibold text-white transition hover:bg-white/20"
                >
                  Masuk Akun
                </Link>
              </div>
            </div>

            {/* Official Lab Logo inside Orbit */}
            <div className="relative hidden h-[260px] items-center justify-center lg:flex">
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
              <div className="relative flex h-28 w-28 items-center justify-center rounded-3xl bg-white p-5 shadow-elevated">
                <LabLogo className="h-full w-full" />
              </div>
            </div>
          </div>
        </section>

        {/* 4 Steps */}
        <section className="mt-10 pb-6">
          <p className="section-eyebrow">Alur Seleksi</p>
          <h2 className="mt-1 font-display text-2xl font-extrabold text-[var(--ink-primary)]">
            Empat Tahap Utama
          </h2>

          <ol className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s) => (
              <li key={s.num} className="card flex items-start gap-3.5 p-5 lg:flex-col">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] font-mono text-xs font-bold text-[var(--accent-primary)]">
                  {s.num}
                </span>
                <div>
                  <h3 className="font-display text-sm font-bold text-[var(--ink-primary)]">
                    {s.title}
                  </h3>
                  <p className="mt-1 text-xs text-[var(--ink-secondary)]">{s.desc}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </PublicLayout>
  );
}
