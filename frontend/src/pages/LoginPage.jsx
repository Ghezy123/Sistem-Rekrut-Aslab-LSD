import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import { PublicLayout, ROLE_META, BrandMark } from '../components/Layout';
import { useApp } from '../context/AppContext';

export default function LoginPage() {
  const { login } = useApp();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submittingRef.current || submitting) return;
    if (!identifier.trim() || !password) {
      setError('NIM/Email dan kata sandi wajib diisi.');
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setError('');
    try {
      const res = await login({ identifier, password });
      if (!mountedRef.current) return;
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const role = res.user?.role;
      const target =
        typeof role === 'string' && Object.prototype.hasOwnProperty.call(ROLE_META, role)
          ? ROLE_META[role].defaultRoute
          : '/';
      navigate(target, { replace: true });
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  };

  return (
    <PublicLayout>
      <div className="flex min-h-[calc(100vh-124px)] items-center justify-center px-4 py-8 sm:py-10">
        <div className="card w-full max-w-[400px] p-6 sm:p-7">
          <div className="flex items-center gap-3">
            <BrandMark size="lg" />
            <div className="min-w-0 leading-tight">
              <h1 className="text-lg font-extrabold text-[var(--ink-primary)]">Masuk Akun</h1>
              <p className="mt-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                Lab System Development
              </p>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-5 flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-danger-fg)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
            <div>
              <label
                htmlFor="login-identifier"
                className="mb-1.5 block text-xs font-semibold text-[var(--ink-primary)]"
              >
                NIM / Email
              </label>
              <input
                id="login-identifier"
                type="text"
                autoComplete="username"
                maxLength={100}
                disabled={submitting}
                value={identifier}
                onChange={(e) => {
                  setIdentifier(e.target.value);
                  if (error) setError('');
                }}
                placeholder="Masukkan NIM atau email"
                className="input-field"
                required
              />
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="mb-1.5 block text-xs font-semibold text-[var(--ink-primary)]"
              >
                Kata Sandi
              </label>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPass ? 'text' : 'password'}
                  autoComplete="current-password"
                  maxLength={128}
                  disabled={submitting}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Masukkan kata sandi"
                  className="input-field pr-16"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPass((s) => !s)}
                  className="focus-ring absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-primary)] hover:bg-[var(--accent-soft)]"
                  aria-label={showPass ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                >
                  {showPass ? 'Tutup' : 'Lihat'}
                </button>
              </div>
            </div>

            <button type="submit" disabled={submitting} className="btn-primary mt-1 w-full">
              {submitting ? 'Memverifikasi…' : 'Masuk'}
            </button>
          </form>

          <p className="mt-5 text-center text-xs text-[var(--ink-secondary)]">
            Belum punya akun?{' '}
            <Link to="/daftar" className="font-semibold text-[var(--accent-primary)] hover:underline">
              Daftar sekarang
            </Link>
          </p>
        </div>
      </div>
    </PublicLayout>
  );
}
