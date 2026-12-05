import React from 'react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, message: error?.message || 'Terjadi kesalahan aplikasi.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] p-6">
          <div className="card max-w-md space-y-4 p-8 text-center">
            <img
              src="/logo-lab.svg"
              alt="Laboratory of System Development"
              className="mx-auto h-12 w-auto"
            />
            <h1 className="font-display text-lg font-bold text-[var(--ink-primary)]">
              Halaman gagal dimuat
            </h1>
            <p className="text-xs text-[var(--ink-secondary)]">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn-primary w-full text-xs"
            >
              Muat Ulang
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
