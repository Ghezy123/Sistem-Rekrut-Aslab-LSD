import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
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

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!identifier.trim() || !password) {
      setError('NIM/Email dan kata sandi wajib diisi.');
      return;
    }
    setSubmitting(true);
    setError('');
    const res = await login({ identifier, password });
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    navigate(ROLE_META[res.user.role].defaultRoute, { replace: true });
  };

  return (
    <PublicLayout>
      <div className="flex min-h-[calc(100vh-140px)] items-center justify-center px-4 py-10">
        <div className="card w-full max-w-[420px] p-6 sm:p-8">
          <div className="flex items-center gap-3">
            <BrandMark size="lg" />
            <div>
              <h1 className="font-display text-xl font-extrabold text-[var(--ink-primary)]">
                Masuk Akun
              </h1>
              <p className="text-xs text-[var(--ink-secondary)]">Lab System Development</p>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-5 flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-medium text-[var(--status-danger-fg)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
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
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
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
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="input-field pr-20"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPass((s) => !s)}
                  className="focus-ring absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-primary)] hover:bg-[var(--accent-soft)]"
                >
                  {showPass ? 'Tutup' : 'Lihat'}
                </button>
              </div>
            </div>

            <button type="submit" disabled={submitting} className="btn-primary mt-2 w-full">
              {submitting ? 'Memverifikasi…' : 'Masuk'}
            </button>
          </form>

          <p className="mt-5 text-center text-xs text-[var(--ink-secondary)]">
            Peran diarahkan otomatis sesuai akun dari Admin.
          </p>
        </div>
      </div>
    </PublicLayout>
  );
}
