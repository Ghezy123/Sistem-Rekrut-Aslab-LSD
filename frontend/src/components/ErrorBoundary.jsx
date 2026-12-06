import React from 'react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, logoSrc: '/logo-lab.png' };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error) {
    if (import.meta.env.DEV) {
      // eslint-disable-next-line no-console
      console.error('ErrorBoundary caught:', error);
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] p-4 sm:p-6">
          <div className="card w-full max-w-md space-y-4 p-6 text-center sm:p-8">
            <img
              src={this.state.logoSrc}
              alt="Logo Laboratory of System Development"
              onError={() => {
                if (this.state.logoSrc !== '/logo-lab.svg') {
                  this.setState({ logoSrc: '/logo-lab.svg' });
                }
              }}
              className="mx-auto h-11 w-11 object-contain"
            />
            <h1 className="text-lg font-bold text-[var(--ink-primary)]">Halaman gagal dimuat</h1>
            <p className="text-[13px] text-[var(--ink-secondary)]">
              Terjadi kendala saat menampilkan halaman. Muat ulang untuk melanjutkan.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn-primary w-full"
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
