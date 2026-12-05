import React, { useEffect, useId } from 'react';
import { X, CheckCircle2, AlertTriangle, AlertCircle, Shield, Loader2 } from 'lucide-react';

export function getInitials(name = '') {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'RA';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function Avatar({ name, tone = 'blue', size = 'md' }) {
  const sizes = {
    sm: 'h-8 w-8 text-[11px]',
    md: 'h-9 w-9 text-xs',
    lg: 'h-10 w-10 text-sm',
  };
  const tones = {
    solid: 'bg-[var(--accent-primary)] text-white',
    blue: 'bg-[var(--accent-soft)] text-[var(--accent-ink)]',
    slate: 'bg-[var(--bg-subtle)] text-[var(--ink-primary)]',
  };
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-display font-bold ${sizes[size]} ${tones[tone]}`}
    >
      {getInitials(name)}
    </span>
  );
}

const STATUS_STYLE = {
  Terverifikasi: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[#157347]' },
  Lolos: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[#157347]' },
  Lulus: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[#157347]' },
  Hadir: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[#157347]' },
  Dibuka: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[#157347]' },
  Tersedia: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[#157347]' },
  Disahkan: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[#157347]' },
  Diumumkan: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[#157347]' },
  'Siap Sertifikat': { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[#157347]' },
  'Kepala Laboratorium': { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[#157347]' },
  'Menunggu Verifikasi': { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[#C27803]' },
  Menunggu: { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[#C27803]' },
  Reschedule: { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[#C27803]' },
  'Menunggu Pengesahan': { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[#C27803]' },
  Ditutup: { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[#C27803]' },
  'Perlu perhatian': { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[#C27803]' },
  'Perlu Revisi': { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[#C27803]' },
  Draf: { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[#C27803]' },
  'Koordinator Lab': { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[#C27803]' },
  'Tidak Lolos': { pill: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]', dot: 'bg-[#DC2626]' },
  'Tidak Lulus': { pill: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]', dot: 'bg-[#DC2626]' },
  'Bentrok kuliah': { pill: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]', dot: 'bg-[#DC2626]' },
  'Bentrok jadwal': { pill: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]', dot: 'bg-[#DC2626]' },
  'Sudah dipilih': { pill: 'bg-[var(--accent-soft)] text-[var(--accent-ink)]', dot: 'bg-[#1D63ED]' },
  Dijadwalkan: { pill: 'bg-[var(--accent-soft)] text-[var(--accent-ink)]', dot: 'bg-[#1D63ED]' },
  'Mahasiswa/Asisten': { pill: 'bg-[var(--accent-soft)] text-[var(--accent-ink)]', dot: 'bg-[#1D63ED]' },
  Selesai: { pill: 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]', dot: 'bg-[#5B6B82]' },
  Admin: { pill: 'bg-[var(--bg-subtle)] text-[var(--ink-primary)]', dot: 'bg-[#0F172A]' },
};

export function StatusBadge({ status, showDot = false, className = '' }) {
  const token = STATUS_STYLE[status] || {
    pill: 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]',
    dot: 'bg-[#5B6B82]',
  };
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${token.pill} ${className}`}
    >
      {showDot && <span className={`h-1.5 w-1.5 rounded-full ${token.dot}`} aria-hidden="true" />}
      <span>{status}</span>
    </span>
  );
}

export function QuotaProgressBar({ count, min = 6 }) {
  const filled = Math.min(count, min);
  const met = count >= min;
  return (
    <div
      className="space-y-1.5"
      role="progressbar"
      aria-label={`${count} dari minimal ${min} asisten`}
      aria-valuenow={count}
      aria-valuemin={0}
      aria-valuemax={min}
    >
      <p className="font-mono tabular text-xs font-semibold text-[var(--ink-primary)]">
        {count} / min. {min}
      </p>
      <div className="flex gap-1">
        {Array.from({ length: min }).map((_, i) => (
          <span
            key={i}
            className={`h-1.5 w-4 rounded-full ${
              i < filled ? (met ? 'bg-[#157347]' : 'bg-[var(--accent-primary)]') : 'bg-[#E2E8F0]'
            }`}
          />
        ))}
      </div>
    </div>
  );
}

export function EmptyState({ title, description, action }) {
  return (
    <div className="card flex flex-col items-center justify-center px-6 py-12 text-center">
      <p className="font-display text-sm font-bold text-[var(--ink-primary)]">{title}</p>
      {description && <p className="mt-1 text-xs text-[var(--ink-secondary)]">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function LoadingSpinner({ label = 'Memuat…' }) {
  return (
    <div className="flex min-h-[200px] items-center justify-center gap-2 text-xs text-[var(--ink-secondary)]">
      <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-primary)]" />
      <span>{label}</span>
    </div>
  );
}

export function Modal({ open, onClose, title, size = 'md', children }) {
  const titleId = useId();
  const maxW = size === 'xl' ? 'max-w-4xl' : 'max-w-lg';

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${maxW} rounded-2xl border border-[var(--border-default)] bg-white p-5 shadow-elevated sm:p-6`}
      >
        <div className="mb-4 flex items-center justify-between gap-3 border-b border-[var(--border-default)] pb-3">
          <h3 id={titleId} className="truncate font-display text-base font-bold text-[var(--ink-primary)]">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="focus-ring -mr-2 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--ink-secondary)] transition hover:bg-[var(--bg-canvas)] hover:text-[var(--ink-primary)]"
            aria-label="Tutup"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ConfirmModal({ open, onClose, onConfirm, title, message, confirmLabel = 'Hapus' }) {
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <p className="text-sm text-[var(--ink-secondary)]">{message}</p>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-outline text-xs">
          Batal
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="focus-ring inline-flex min-h-[42px] items-center justify-center rounded-xl bg-[var(--status-danger-fg)] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#B91C1C]"
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function AuditLogModal({ open, onClose, logs }) {
  return (
    <Modal open={open} onClose={onClose} title="Audit Log">
      <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
        {logs.length === 0 ? (
          <p className="py-6 text-center text-xs text-[var(--ink-secondary)]">Belum ada aktivitas.</p>
        ) : (
          logs.map((item) => (
            <div
              key={item.id}
              className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--ink-primary)]">{item.action}</span>
                <span className="font-mono tabular text-[11px] text-[var(--ink-secondary)]">
                  {item.time}
                </span>
              </div>
              <p className="mt-0.5 text-[var(--ink-secondary)]">{item.user}</p>
              <p className="mt-1 break-words font-mono text-[11px] text-[var(--ink-primary)]">
                {item.oldValue} → {item.newValue}
              </p>
            </div>
          ))
        )}
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-[var(--border-default)] pt-3">
        <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--ink-secondary)]">
          <Shield className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
          Terkunci
        </span>
        <button type="button" onClick={onClose} className="btn-outline min-h-[38px] py-1.5 text-xs">
          Tutup
        </button>
      </div>
    </Modal>
  );
}

export function Toast({ toast }) {
  if (!toast) return null;
  const styles =
    toast.type === 'error'
      ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]'
      : toast.type === 'warning'
      ? 'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]'
      : 'border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]';
  const Icon =
    toast.type === 'error'
      ? AlertCircle
      : toast.type === 'warning'
      ? AlertTriangle
      : CheckCircle2;

  return (
    <div role="status" aria-live="polite" className="fixed bottom-4 right-4 z-50 max-w-sm">
      <div
        className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium shadow-elevated ${styles}`}
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{toast.message}</span>
      </div>
    </div>
  );
}
