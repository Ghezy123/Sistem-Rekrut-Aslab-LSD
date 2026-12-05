/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['var(--font-display)'],
        sans: ['var(--font-body)'],
        mono: ['var(--font-mono)'],
      },
      colors: {
        brand: {
          primary: 'var(--accent-primary)',
          hover: 'var(--accent-hover)',
          deep: 'var(--accent-deep)',
          soft: 'var(--accent-soft)',
          border: 'var(--accent-border)',
          ink: 'var(--accent-ink)',
        },
        navy: {
          DEFAULT: 'var(--bg-nav)',
          panel: 'var(--bg-nav-panel)',
          muted: 'var(--ink-on-dark-muted)',
        },
        surface: {
          page: 'var(--bg-canvas)',
          card: 'var(--bg-surface)',
          subtle: 'var(--bg-subtle)',
          border: 'var(--border-default)',
          strong: 'var(--border-strong)',
        },
        ink: {
          primary: 'var(--ink-primary)',
          secondary: 'var(--ink-secondary)',
        },
      },
    },
  },
  plugins: [],
};
