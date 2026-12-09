import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  X,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Shield,
  Loader2,
  ChevronRight,
  CalendarDays,
} from 'lucide-react';
import { isSafeAvatarUrl, formatIsoDateId } from '../utils/security';

const WIB_DATE_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function getLogDateKey(item) {
  const ms = Date.parse(item?.timestamp || '');
  return Number.isFinite(ms) ? WIB_DATE_FMT.format(new Date(ms)) : '';
}

export function getInitials(name = '') {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'RA';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function Avatar({ name, src, tone = 'blue', size = 'md', className = '' }) {
  const [failedSrc, setFailedSrc] = useState('');

  const sizes = {
    sm: 'h-8 w-8 text-[11px]',
    md: 'h-9 w-9 text-xs',
    lg: 'h-10 w-10 text-[13px]',
    xl: 'h-14 w-14 text-base',
    '2xl': 'h-20 w-20 text-xl',
  };
  const tones = {
    solid: 'bg-[var(--accent-primary)] text-white',
    blue: 'bg-[var(--accent-soft)] text-[var(--accent-ink)]',
    slate: 'bg-[var(--bg-subtle)] text-[var(--ink-primary)]',
  };
  const showImg = Boolean(src) && isSafeAvatarUrl(src) && failedSrc !== src;

  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-bold leading-none ${
        sizes[size] || sizes.md
      } ${showImg ? 'bg-[var(--bg-subtle)] ring-1 ring-inset ring-black/10' : tones[tone] || tones.blue} ${className}`}
    >
      {showImg ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailedSrc(src)}
          className="h-full w-full select-none object-cover"
        />
      ) : (
        getInitials(name)
      )}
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
  'Siap Disahkan': { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[var(--status-success-fg)]' },
  Berlangsung: { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[var(--status-success-fg)]' },
  'Kepala Laboratorium': { pill: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]', dot: 'bg-[var(--status-success-fg)]' },
  'Menunggu Verifikasi': { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[var(--status-warn-fg)]' },
  'Menunggu Konfirmasi': { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[var(--status-warn-fg)]' },
  'Belum Selesai': { pill: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]', dot: 'bg-[var(--status-warn-fg)]' },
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
  'Kurang Kuota': { pill: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]', dot: 'bg-[var(--status-danger-fg)]' },
  'Smt tidak sesuai': { pill: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]', dot: 'bg-[var(--status-danger-fg)]' },
  'Sudah dipilih': { pill: 'bg-[var(--accent-soft)] text-[var(--accent-ink)]', dot: 'bg-[var(--accent-primary)]' },
  Terjadwal: { pill: 'bg-[var(--accent-soft)] text-[var(--accent-ink)]', dot: 'bg-[var(--accent-primary)]' },
  Dijadwalkan: { pill: 'bg-[var(--accent-soft)] text-[var(--accent-ink)]', dot: 'bg-[var(--accent-primary)]' },
  'Mahasiswa/Asisten': { pill: 'bg-[var(--accent-soft)] text-[var(--accent-ink)]', dot: 'bg-[var(--accent-primary)]' },
  Selesai: { pill: 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]', dot: 'bg-[var(--ink-secondary)]' },
  Penuh: { pill: 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]', dot: 'bg-[var(--ink-muted)]' },
  Admin: { pill: 'bg-[var(--bg-subtle)] text-[var(--ink-primary)]', dot: 'bg-[var(--ink-primary)]' },
};

const modalStack = [];
let savedBodyOverflow = '';

export function StatusBadge({ status, showDot = false, title, className = '' }) {
  const hasOwn = typeof status === 'string' && Object.prototype.hasOwnProperty.call(STATUS_STYLE, status);
  const token = hasOwn
    ? STATUS_STYLE[status]
    : {
        pill: 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]',
        dot: 'bg-[#475569]',
      };
  return (
    <span
      title={title || undefined}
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
export function QuotaProgressBar({ count = 0, min = 1, max = null }) {
  const safeMin = Math.max(1, Math.min(50, Math.round(Number(min) || 1)));
  const rawMax =
    max === null || max === undefined || max === '' ? null : Math.round(Number(max));
  const safeMax =
    rawMax !== null && Number.isFinite(rawMax) ? Math.max(safeMin, Math.min(50, rawMax)) : null;
  const safeCount = Math.max(0, Math.round(Number(count) || 0));
  const met = safeCount >= safeMin;
  const barMax = safeMax ?? safeMin;
  const pct = Math.min(100, Math.round((safeCount / barMax) * 100));
  const useSegments = barMax <= 10;
  const label =
    safeMax === null
      ? `${safeCount} / min. ${safeMin}`
      : safeMax === safeMin
      ? `${safeCount} / ${safeMin}`
      : `${safeCount} / ${safeMin}–${safeMax}`;
  const ariaLabel =
    safeMax === null
      ? `${safeCount} dari minimal ${safeMin} asisten`
      : safeMax === safeMin
      ? `${safeCount} dari ${safeMin} asisten`
      : `${safeCount} dari ${safeMin}–${safeMax} asisten`;

  return (
    <div
      className="w-full max-w-[140px] space-y-1.5"
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuenow={safeCount}
      aria-valuemin={0}
      aria-valuemax={barMax}
    >
      <p className="tabular text-xs font-semibold leading-none text-[var(--ink-primary)]">
        {label}
      </p>
      {useSegments ? (
        <div className="flex items-center gap-1">
          {Array.from({ length: barMax }).map((_, i) => (
            <span
              key={i}
              className={`h-1.5 flex-1 rounded-full ${
                i < Math.min(safeCount, barMax)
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

export function Modal({ open, onClose, title, size = 'md', stacked = false, children }) {
  const titleId = useId();
  const prevFocusRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const backdropDownRef = useRef(false);
  onCloseRef.current = onClose;
  const maxW = size === 'xl' ? 'max-w-4xl' : size === 'lg' ? 'max-w-2xl' : 'max-w-lg';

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
      className={`fixed inset-0 ${stacked ? 'z-[70]' : 'z-50'} flex items-center justify-center bg-[#0F172A]/45 p-3 backdrop-blur-[2px] sm:p-4`}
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
    <Modal open={open} onClose={busy ? () => {} : onClose} title={title} stacked>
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
  const [filterOpen, setFilterOpen] = useState(false);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  useEffect(() => {
    if (!open) {
      setFilterOpen(false);
      setDateFrom('');
      setDateTo('');
    }
  }, [open]);

  const safeLogs = useMemo(() => (Array.isArray(logs) ? logs : []), [logs]);
  const hasRange = Boolean(dateFrom || dateTo);

  // Normalise range (swap if user picked reversed dates)
  const rangeFrom = dateFrom && dateTo && dateFrom > dateTo ? dateTo : dateFrom;
  const rangeTo = dateFrom && dateTo && dateFrom > dateTo ? dateFrom : dateTo;

  const groups = useMemo(() => {
    const out = [];
    for (const item of safeLogs) {
      const key = getLogDateKey(item);
      if (rangeFrom && (!key || key < rangeFrom)) continue;
      if (rangeTo && (!key || key > rangeTo)) continue;
      const last = out[out.length - 1];
      if (last && last.key === key) last.items.push(item);
      else out.push({ key, items: [item] });
    }
    return out;
  }, [safeLogs, rangeFrom, rangeTo]);

  const shownCount = groups.reduce((n, g) => n + g.items.length, 0);

  const resetRange = () => {
    setDateFrom('');
    setDateTo('');
  };

  const rangeLabel = hasRange
    ? `${rangeFrom ? formatIsoDateId(rangeFrom).replace(/^[^,]+, /, '') : '…'} – ${
        rangeTo ? formatIsoDateId(rangeTo).replace(/^[^,]+, /, '') : '…'
      }`
    : '';

  return (
    <Modal open={open} onClose={onClose} title="Audit Log">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          {filterOpen ? (
            <>
              <input
                id="audit-from"
                type="date"
                aria-label="Dari tanggal"
                title="Dari tanggal"
                value={dateFrom}
                max={dateTo || undefined}
                onChange={(e) => setDateFrom(e.target.value)}
                className="input-field tabular h-8 w-[136px] px-2 py-0 text-xs"
              />
              <span className="text-[11px] text-[var(--ink-muted)]">–</span>
              <input
                id="audit-to"
                type="date"
                aria-label="Sampai tanggal"
                title="Sampai tanggal"
                value={dateTo}
                min={dateFrom || undefined}
                onChange={(e) => setDateTo(e.target.value)}
                className="input-field tabular h-8 w-[136px] px-2 py-0 text-xs"
              />
              {hasRange && (
                <button type="button" onClick={resetRange} className="btn-action h-8 px-2.5 text-xs">
                  Reset
                </button>
              )}
            </>
          ) : (
            hasRange && (
              <span className="tabular inline-flex max-w-full items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-ink)]">
                <span className="truncate">
                  {rangeLabel} · {shownCount} log
                </span>
                <button
                  type="button"
                  onClick={resetRange}
                  aria-label="Hapus filter tanggal"
                  className="focus-ring shrink-0 rounded-full"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            )
          )}
        </div>
        <button
          type="button"
          onClick={() => setFilterOpen((v) => !v)}
          aria-expanded={filterOpen}
          aria-label="Filter tanggal"
          title="Filter tanggal"
          className={`focus-ring inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition ${
            filterOpen || hasRange
              ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
              : 'border-[var(--border-default)] bg-white text-[var(--ink-secondary)] hover:bg-[var(--bg-canvas)]'
          }`}
        >
          <CalendarDays className="h-4 w-4" />
        </button>
      </div>

      <div className="max-h-[min(22rem,52vh)] space-y-2 overflow-y-auto pr-1">
        {safeLogs.length === 0 ? (
          <p className="py-8 text-center text-xs text-[var(--ink-secondary)]">Belum ada aktivitas.</p>
        ) : groups.length === 0 ? (
          <p className="py-8 text-center text-xs text-[var(--ink-secondary)]">
            Tidak ada aktivitas pada rentang tanggal ini.
          </p>
        ) : (
          groups.map((group) => (
            <section key={group.key || 'unknown'} className="space-y-2">
              <div className="sticky top-0 z-10 flex items-center gap-2 bg-white py-1">
                <span className="tabular shrink-0 text-[11px] font-bold text-[var(--ink-secondary)]">
                  {group.key ? formatIsoDateId(group.key) : 'Tanggal tidak diketahui'}
                </span>
                <span className="h-px flex-1 bg-[var(--border-default)]" aria-hidden="true" />
                <span className="tabular shrink-0 text-[11px] text-[var(--ink-muted)]">
                  {group.items.length} log
                </span>
              </div>
              {group.items.map((item) => (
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
              ))}
            </section>
          ))
        )}
      </div>
      <div className="mt-3 flex items-center justify-between border-t border-[var(--border-default)] pt-3">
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

const STAT_TILE_TONES = {
  blue: {
    grad: 'linear-gradient(135deg, #1D4ED8 0%, #3B82F6 100%)',
    label: '#1D4ED8',
  },
  amber: {
    grad: 'linear-gradient(135deg, #B45309 0%, #F59E0B 100%)',
    label: '#B45309',
  },
  green: {
    grad: 'linear-gradient(135deg, #15803D 0%, #22C55E 100%)',
    label: '#15803D',
  },
  red: {
    grad: 'linear-gradient(135deg, #B91C1C 0%, #EF4444 100%)',
    label: '#B91C1C',
  },
};

function StatTileGlyph({ name }) {
  const cls = 'h-8 w-8 xl:h-9 xl:w-9 text-white';
  switch (name) {
    case 'users':
      return (
        <svg viewBox="0 0 24 24" className={cls} fill="currentColor" aria-hidden="true">
          <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 2c-3.33 0-6 1.79-6 4v1.5A1.5 1.5 0 0 0 4.5 20h9a1.5 1.5 0 0 0 1.5-1.5V17c0-2.21-2.67-4-6-4Zm7.5-2a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm.25 2.1c-.46 0-.9.06-1.31.16A5.3 5.3 0 0 1 17 17v1.5c0 .54-.14 1.05-.4 1.5h3.15A1.25 1.25 0 0 0 21 18.75V17.5c0-2.18-1.97-4.4-4.25-4.4Z" />
        </svg>
      );
    case 'clock':
      return (
        <svg
          viewBox="0 0 24 24"
          className={cls}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.5V12l3.2 1.9" />
        </svg>
      );
    case 'grad':
      return (
        <svg viewBox="0 0 24 24" className={cls} fill="currentColor" aria-hidden="true">
          <path d="M12 3 1 8.5 12 14l9-4.5V16h2V8.5L12 3Zm-6 9.3V16c0 2.1 2.7 3.8 6 3.8s6-1.7 6-3.8v-3.7l-6 3-6-3Z" />
        </svg>
      );
    case 'check':
      return (
        <svg
          viewBox="0 0 24 24"
          className={cls}
          fill="none"
          stroke="currentColor"
          strokeWidth="3.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M4.5 12.8 9.6 18 19.5 6.8" />
        </svg>
      );
    case 'layers':
      return (
        <svg viewBox="0 0 24 24" className={cls} fill="currentColor" aria-hidden="true">
          <path d="M12 3 2.5 8 12 13l9.5-5L12 3Zm-7.6 8.3L2.5 12.3 12 17.3l9.5-5-1.9-1-7.6 4-7.6-4Zm0 4L2.5 16.3 12 21.3l9.5-5-1.9-1-7.6 4-7.6-4Z" />
        </svg>
      );
    case 'wallet':
      return (
        <svg viewBox="0 0 24 24" className={cls} fill="currentColor" aria-hidden="true">
          <path d="M4.5 5A2.5 2.5 0 0 0 2 7.5v9A2.5 2.5 0 0 0 4.5 19h14a2.5 2.5 0 0 0 2.5-2.5V15h-4.25a2.75 2.75 0 0 1 0-5.5H21V8.5A2.5 2.5 0 0 0 18.5 6H5.25a.75.75 0 0 1 0-1.5H18a1 1 0 0 0 0-2H4.5V5Zm12.25 6a1.25 1.25 0 1 0 0 2.5H22V11h-5.25Z" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24" className={cls} fill="currentColor" aria-hidden="true">
          <path d="M12 3.2c-.82 0-1.58.44-1.99 1.15L2.47 17.4c-.88 1.52.22 3.42 1.98 3.42h15.1c1.76 0 2.86-1.9 1.98-3.42L13.99 4.35A2.29 2.29 0 0 0 12 3.2Zm0 5.3c.62 0 1.12.5 1.12 1.12v4.1a1.12 1.12 0 1 1-2.24 0v-4.1c0-.62.5-1.12 1.12-1.12Zm0 9.6a1.3 1.3 0 1 1 0-2.6 1.3 1.3 0 0 1 0 2.6Z" />
        </svg>
      );
  }
}

export function StatTile({
  label,
  value,
  icon = 'alert',
  tone = 'blue',
  title,
  compactValue = false,
}) {
  const palette = STAT_TILE_TONES[tone] || STAT_TILE_TONES.blue;
  return (
    <div className="group flex min-w-0 items-center">
      <div
        className="relative z-10 flex h-[74px] w-[74px] shrink-0 items-center justify-center rounded-[16px] transition-transform duration-150 group-hover:-translate-y-0.5 xl:h-[82px] xl:w-[82px] print:shadow-none"
        style={{
          background: palette.grad,
          boxShadow: '0 6px 14px -4px rgba(15, 23, 42, 0.16), 0 2px 4px -1px rgba(15, 23, 42, 0.08)',
          WebkitPrintColorAdjust: 'exact',
          printColorAdjust: 'exact',
        }}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-[5px] rounded-[12px] border-[1.5px] border-white/75"
        />
        <StatTileGlyph name={icon} />
      </div>
      <div
        className="-ml-2 flex min-h-[62px] min-w-0 flex-1 flex-col justify-between rounded-r-[11px] border border-l-0 border-[var(--border-default)] bg-white py-2 pl-3.5 pr-3 xl:min-h-[68px] xl:pl-4 xl:pr-3.5 print:shadow-none"
        style={{ boxShadow: 'var(--shadow-surface)' }}
      >
        <p
          className="whitespace-pre-line text-[11.5px] font-semibold leading-[1.18] xl:text-[12px]"
          style={{ color: palette.label }}
        >
          {label}
        </p>
        <p
          className={`tabular mt-1 truncate text-right font-bold leading-none tracking-[-0.02em] text-[var(--ink-primary)] ${
            compactValue ? 'text-[16px] xl:text-[19px]' : 'text-[22px] xl:text-[24px]'
          }`}
          title={title || String(value)}
        >
          {value}
        </p>
      </div>
    </div>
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
              {[subtitle, periodName ? `Semester ${periodName}` : ''].filter(Boolean).join(' · ')}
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

export function AlertPopupModal({
  open,
  onClose,
  title = 'Peringatan',
  message = '',
  details = [],
  tone = 'warning',
  confirmLabel = 'Mengerti',
}) {
  const Icon = tone === 'danger' ? AlertCircle : AlertTriangle;
  const boxCls =
    tone === 'danger'
      ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]'
      : 'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]';

  return (
    <Modal open={open} onClose={onClose} title={title} stacked>
      <div className="space-y-3 text-xs">
        {message && (
          <div className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 font-semibold ${boxCls}`}>
            <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words leading-relaxed">{message}</span>
          </div>
        )}
        {Array.isArray(details) && details.length > 0 && (
          <ul className="max-h-48 space-y-1.5 overflow-y-auto rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3 text-[11px] text-[var(--ink-primary)]">
            {details.map((d, i) => (
              <li key={i} className="leading-relaxed">
                • {typeof d === 'string' ? d : d?.detail || d?.label || ''}
              </li>
            ))}
          </ul>
        )}
        <div className="modal-footer">
          <button type="button" onClick={onClose} className="btn-primary w-full sm:w-auto">
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
