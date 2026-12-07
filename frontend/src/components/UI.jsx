import React, { useEffect, useId, useRef, useState } from 'react';
import { X, CheckCircle2, AlertTriangle, AlertCircle, Shield, Loader2, ChevronRight } from 'lucide-react';

export function getInitials(name = '') {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'RA';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function Avatar({ name, tone = 'blue', size = 'md' }) {
  const sizes = {
    sm: 'h-8 w-8 text-[11px]',
    md: 'h-9 w-9 text-xs',
    lg: 'h-10 w-10 text-[13px]',
  };
  const tones = {
    solid: 'bg-[var(--accent-primary)] text-white',
    blue: 'bg-[var(--accent-soft)] text-[var(--accent-ink)]',
    slate: 'bg-[var(--bg-subtle)] text-[var(--ink-primary)]',
  };
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-bold leading-none ${sizes[size]} ${tones[tone]}`}
    >
      {getInitials(name)}
    </span>
  );
}

const STATUS_STYLE = {
  Aktif: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[var(--status-success-fg)]' },
  'Aslab Aktif': { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[var(--status-success-fg)]' },
  Nonaktif: { pill: 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]', dot: 'bg-[var(--ink-muted)]' },
  Override: { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[var(--status-warn-fg)]' },
  Pending: { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[var(--status-warn-fg)]' },
  'Menunggu Aktivasi': { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[var(--status-warn-fg)]' },
  Terverifikasi: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[var(--status-success-fg)]' },
  Lolos: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[var(--status-success-fg)]' },
  Lulus: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[var(--status-success-fg)]' },
  Hadir: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[var(--status-success-fg)]' },
  Dibuka: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[var(--status-success-fg)]' },
  Tersedia: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[var(--status-success-fg)]' },
  Memenuhi: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[var(--status-success-fg)]' },
  Disahkan: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[var(--status-success-fg)]' },
  Diumumkan: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[var(--status-success-fg)]' },
  'Siap Sertifikat': { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[var(--status-success-fg)]' },
  'Kepala Laboratorium': { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[var(--status-success-fg)]' },
  'Menunggu Verifikasi': { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[var(--status-warn-fg)]' },
  Menunggu: { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[var(--status-warn-fg)]' },
  Reschedule: { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[var(--status-warn-fg)]' },
  'Menunggu Pengesahan': { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[var(--status-warn-fg)]' },
  Ditutup: { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[var(--status-warn-fg)]' },
  'Perlu perhatian': { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[var(--status-warn-fg)]' },
  'Perlu Revisi': { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[var(--status-warn-fg)]' },
  Draf: { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[var(--status-warn-fg)]' },
  'Koordinator Lab': { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[var(--status-warn-fg)]' },
  'Bentrok kuliah': { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[var(--status-warn-fg)]' },
  'Tidak Lolos': { pill: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]', dot: 'bg-[var(--status-danger-fg)]' },
  'Tidak Lulus': { pill: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]', dot: 'bg-[var(--status-danger-fg)]' },
  'Bentrok jadwal': { pill: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]', dot: 'bg-[var(--status-danger-fg)]' },
  'Sudah dipilih': { pill: 'bg-[var(--accent-soft)] text-[var(--accent-ink)]', dot: 'bg-[var(--accent-primary)]' },
  Dijadwalkan: { pill: 'bg-[var(--accent-soft)] text-[var(--accent-ink)]', dot: 'bg-[var(--accent-primary)]' },
  'Mahasiswa/Asisten': { pill: 'bg-[var(--accent-soft)] text-[var(--accent-ink)]', dot: 'bg-[var(--accent-primary)]' },
  Selesai: { pill: 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]', dot: 'bg-[var(--ink-secondary)]' },
  Admin: { pill: 'bg-[var(--bg-subtle)] text-[var(--ink-primary)]', dot: 'bg-[var(--ink-primary)]' },
};

const modalStack = [];
let savedBodyOverflow = '';

export function StatusBadge({ status, showDot = false, className = '' }) {
  const hasOwn = typeof status === 'string' && Object.prototype.hasOwnProperty.call(STATUS_STYLE, status);
  const token = hasOwn
    ? STATUS_STYLE[status]
    : {
        pill: 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]',
        dot: 'bg-[#475569]',
      };
  return (
    <span
      className={`inline-flex min-h-[26px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-medium leading-none ${token.pill} ${className}`}
    >
      {showDot && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${token.dot}`} aria-hidden="true" />}
      <span>{status}</span>
    </span>
  );
}

/**
 * Safe, bounded progress bar (prevents DOM DoS & horizontal overflow if min > 6)
 */
export function QuotaProgressBar({ count = 0, min = 6 }) {
  const safeMin = Math.max(1, Math.min(50, Math.round(Number(min) || 6)));
  const safeCount = Math.max(0, Math.round(Number(count) || 0));
  const met = safeCount >= safeMin;
  const pct = Math.min(100, Math.round((safeCount / safeMin) * 100));
  const useSegments = safeMin <= 10;

  return (
    <div
      className="w-full max-w-[140px] space-y-1.5"
      role="progressbar"
      aria-label={`${safeCount} dari minimal ${safeMin} asisten`}
      aria-valuenow={safeCount}
      aria-valuemin={0}
      aria-valuemax={safeMin}
    >
      <p className="tabular text-xs font-semibold leading-none text-[var(--ink-primary)]">
        {safeCount} / min. {safeMin}
      </p>
      {useSegments ? (
        <div className="flex items-center gap-1">
          {Array.from({ length: safeMin }).map((_, i) => (
            <span
              key={i}
              className={`h-1.5 flex-1 rounded-full ${
                i < Math.min(safeCount, safeMin)
                  ? met
                    ? 'bg-[#157347]'
                    : 'bg-[var(--accent-primary)]'
                  : 'bg-[#E2E8F0]'
              }`}
            />
          ))}
        </div>
      ) : (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
          <div
            className={`h-full rounded-full transition-all ${
              met ? 'bg-[#157347]' : 'bg-[var(--accent-primary)]'
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
    </div>
  );
}

export function EmptyState({ title, description, action }) {
  return (
    <div className="card flex flex-col items-center justify-center px-6 py-12 text-center">
      <p className="text-sm font-bold text-[var(--ink-primary)]">{title}</p>
      {description && (
        <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[var(--ink-secondary)]">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function LoadingSpinner({ label = 'Memuat…' }) {
  return (
    <div className="flex min-h-[200px] items-center justify-center gap-2 text-xs font-medium text-[var(--ink-secondary)]">
      <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-primary)]" />
      <span>{label}</span>
    </div>
  );
}

export function Modal({ open, onClose, title, size = 'md', children }) {
  const titleId = useId();
  const prevFocusRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const backdropDownRef = useRef(false);
  onCloseRef.current = onClose;
  const maxW = size === 'xl' ? 'max-w-4xl' : 'max-w-lg';

  useEffect(() => {
    if (!open) return undefined;
    prevFocusRef.current = document.activeElement;
    const token = {};
    if (modalStack.length === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    modalStack.push(token);

    const onKeyDown = (e) => {
      if (e.key === 'Escape' && modalStack[modalStack.length - 1] === token) {
        e.stopPropagation();
        onCloseRef.current?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      const idx = modalStack.lastIndexOf(token);
      if (idx !== -1) modalStack.splice(idx, 1);
      if (modalStack.length === 0) {
        document.body.style.overflow = savedBodyOverflow;
      }
      const prev = prevFocusRef.current;
      if (prev && prev.isConnected && typeof prev.focus === 'function') {
        prev.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-3 backdrop-blur-[2px] sm:p-4"
      onMouseDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropDownRef.current && e.target === e.currentTarget) {
          onCloseRef.current?.();
        }
        backdropDownRef.current = false;
      }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        className={`flex max-h-[90vh] w-full ${maxW} flex-col overflow-hidden rounded-2xl border border-[var(--border-default)] bg-white shadow-elevated`}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-default)] px-5 py-3.5 sm:px-6">
          <h3 id={titleId} className="truncate text-[15px] font-semibold text-[var(--ink-primary)]">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="focus-ring -mr-1.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--ink-secondary)] transition hover:bg-[var(--bg-canvas)] hover:text-[var(--ink-primary)]"
            aria-label="Tutup"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4 sm:px-6 sm:py-5">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Hapus',
  tone = 'danger',
}) {
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    if (!open) {
      busyRef.current = false;
      setBusy(false);
    }
  }, [open]);

  const handleClick = async () => {
    if (busyRef.current || busy) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title={title}>
      <p className="text-[13px] leading-relaxed text-[var(--ink-secondary)]">{message}</p>
      <div className="modal-footer mt-5">
        <button type="button" onClick={onClose} disabled={busy} className="btn-outline w-full sm:w-auto">
          Batal
        </button>
        <button
          type="button"
          onClick={handleClick}
          disabled={busy}
          className={`${tone === 'primary' ? 'btn-primary' : 'btn-danger-solid'} w-full sm:w-auto`}
        >
          {busy ? 'Memproses…' : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function AuditLogModal({ open, onClose, logs = [] }) {
  const safeLogs = Array.isArray(logs) ? logs : [];
  return (
    <Modal open={open} onClose={onClose} title="Audit Log">
      <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
        {safeLogs.length === 0 ? (
          <p className="py-8 text-center text-xs text-[var(--ink-secondary)]">Belum ada aktivitas.</p>
        ) : (
          safeLogs.map((item) => (
            <div
              key={item.id}
              className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--ink-primary)]">{item.action}</span>
                <span className="tabular shrink-0 text-[11px] text-[var(--ink-muted)]">
                  {item.time}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-[var(--ink-secondary)]">{item.user}</p>
              <p className="tabular mt-1 break-words text-[11px] font-medium text-[var(--ink-primary)]">
                {item.oldValue} → {item.newValue}
              </p>
            </div>
          ))
        )}
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-[var(--border-default)] pt-4">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--ink-secondary)]">
          <Shield className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
          Terkunci
        </span>
        <button type="button" onClick={onClose} className="btn-action">
          Tutup
        </button>
      </div>
    </Modal>
  );
}

export function RevisionBadge({
  note,
  periodName = '',
  title = 'Catatan Revisi',
  subtitle = 'Dari Kepala Lab',
  onClear,
  clearing = false,
  className = '',
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!note) setOpen(false);
  }, [note, periodName]);

  if (!note) return null;

  const handleClear = async () => {
    if (!onClear || clearing) return;
    const ok = await onClear();
    if (ok !== false) setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Lihat catatan revisi"
        className={`focus-ring inline-flex min-h-[28px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-2.5 py-1 text-[11px] font-medium leading-none text-[var(--status-warn-fg)] transition hover:brightness-95 ${className}`}
      >
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-warn-fg)]"
          aria-hidden="true"
        />
        <span>Perlu Revisi</span>
        <ChevronRight className="h-3 w-3 opacity-75" aria-hidden="true" />
      </button>

      <Modal open={open} onClose={() => !clearing && setOpen(false)} title={title}>
        <div className="space-y-4">
          {(subtitle || periodName) && (
            <p className="text-xs text-[var(--ink-muted)]">
              {[subtitle, periodName ? `Periode ${periodName}` : ''].filter(Boolean).join(' · ')}
            </p>
          )}
          <div className="whitespace-pre-wrap break-words rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] px-4 py-3.5 text-[13px] leading-relaxed text-[var(--ink-primary)]">
            {note}
          </div>
          <div className="modal-footer">
            {onClear && (
              <button
                type="button"
                onClick={handleClear}
                disabled={clearing}
                className="btn-danger-outline-lg"
              >
                {clearing ? 'Membatalkan…' : 'Batalkan Revisi'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setOpen(false)}
              disabled={clearing}
              className="btn-outline"
            >
              Tutup
            </button>
          </div>
        </div>
      </Modal>
    </>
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
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 right-4 z-50 sm:left-auto sm:right-4 sm:w-full sm:max-w-sm print:hidden"
    >
      <div
        className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-[13px] font-semibold shadow-elevated ${styles}`}
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-words">{toast.message}</span>
      </div>
    </div>
  );
}
