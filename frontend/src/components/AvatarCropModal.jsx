import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Minus, Plus, RotateCcw } from 'lucide-react';
import { Modal } from './UI';
import { MAX_AVATAR_BYTES } from '../utils/security';

const VIEWPORT = 248;
const OUTPUT_SIZE = 512;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.02;

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function getBounds(natW, natH, zoom) {
  if (!natW || !natH) {
    return { scale: 1, dispW: VIEWPORT, dispH: VIEWPORT, maxX: 0, maxY: 0 };
  }
  const baseScale = VIEWPORT / Math.min(natW, natH);
  const scale = baseScale * zoom;
  const dispW = natW * scale;
  const dispH = natH * scale;
  return {
    scale,
    dispW,
    dispH,
    maxX: Math.max(0, (dispW - VIEWPORT) / 2),
    maxY: Math.max(0, (dispH - VIEWPORT) / 2),
  };
}

function getInitialOffset(natW, natH) {
  if (!natW || !natH) return { x: 0, y: 0 };
  const { maxY } = getBounds(natW, natH, 1);
  // Slight upward framing bias for portrait photos so heads aren't clipped by default
  const y = natH > natW ? Math.min(maxY, maxY * 0.4) : 0;
  return { x: 0, y };
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob || null), type, quality);
    } catch {
      resolve(null);
    }
  });
}

export default function AvatarCropModal({ open, file, onClose, onConfirm, busy = false }) {
  const [objectUrl, setObjectUrl] = useState('');
  const [natural, setNatural] = useState({ w: 0, h: 0 });
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  const imgRef = useRef(null);
  const dragRef = useRef({ active: false, pointerId: null, startX: 0, startY: 0, baseX: 0, baseY: 0 });

  useEffect(() => {
    if (!open || !file) {
      setObjectUrl('');
      setNatural({ w: 0, h: 0 });
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setDragging(false);
      setExporting(false);
      setError('');
      return undefined;
    }

    const url = URL.createObjectURL(file);
    setObjectUrl(url);
    setNatural({ w: 0, h: 0 });
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setError('');
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [open, file]);

  const applyZoom = useCallback(
    (nextRaw) => {
      if (!natural.w || !natural.h) return;
      const nextZoom = clamp(Number(nextRaw) || 1, MIN_ZOOM, MAX_ZOOM);
      setZoom((prevZoom) => {
        const ratio = prevZoom > 0 ? nextZoom / prevZoom : 1;
        const bounds = getBounds(natural.w, natural.h, nextZoom);
        setOffset((prev) => ({
          x: clamp(prev.x * ratio, -bounds.maxX, bounds.maxX),
          y: clamp(prev.y * ratio, -bounds.maxY, bounds.maxY),
        }));
        return nextZoom;
      });
    },
    [natural.w, natural.h]
  );

  const handleImageLoad = (e) => {
    const el = e.currentTarget;
    const w = el.naturalWidth || 0;
    const h = el.naturalHeight || 0;
    if (!w || !h) {
      setError('Dimensi gambar tidak valid.');
      return;
    }
    setNatural({ w, h });
    setZoom(1);
    setOffset(getInitialOffset(w, h));
    setError('');
  };

  const handleImageError = () => {
    setError('Gambar tidak dapat dibaca. Coba pilih file JPG, PNG, atau WebP lain.');
  };

  const handleReset = () => {
    if (!natural.w || !natural.h) return;
    setZoom(1);
    setOffset(getInitialOffset(natural.w, natural.h));
  };

  const handlePointerDown = (e) => {
    if (!natural.w || busy || exporting) return;
    e.preventDefault();
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      baseX: offset.x,
      baseY: offset.y,
    };
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture restriction
    }
  };

  const handlePointerMove = (e) => {
    const d = dragRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;
    const bounds = getBounds(natural.w, natural.h, zoom);
    const nextX = clamp(d.baseX + (e.clientX - d.startX), -bounds.maxX, bounds.maxX);
    const nextY = clamp(d.baseY + (e.clientY - d.startY), -bounds.maxY, bounds.maxY);
    setOffset({ x: nextX, y: nextY });
  };

  const endDrag = (e) => {
    const d = dragRef.current;
    if (!d.active || (e && d.pointerId !== e.pointerId)) return;
    dragRef.current.active = false;
    dragRef.current.pointerId = null;
    setDragging(false);
    try {
      e?.currentTarget?.releasePointerCapture?.(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const handleWheel = (e) => {
    if (!natural.w || busy || exporting) return;
    const delta = e.deltaY < 0 ? 0.12 : -0.12;
    applyZoom(zoom + delta);
  };

  const handleSave = async () => {
    const imgEl = imgRef.current;
    if (!imgEl || !natural.w || !natural.h || busy || exporting) return;
    setExporting(true);
    setError('');
    try {
      const { dispW, dispH } = getBounds(natural.w, natural.h, zoom);
      const left = (VIEWPORT - dispW) / 2 + offset.x;
      const top = (VIEWPORT - dispH) / 2 + offset.y;
      const outRatio = OUTPUT_SIZE / VIEWPORT;

      const canvas = document.createElement('canvas');
      canvas.width = OUTPUT_SIZE;
      canvas.height = OUTPUT_SIZE;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Browser tidak mendukung pemrosesan gambar.');

      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        imgEl,
        left * outRatio,
        top * outRatio,
        dispW * outRatio,
        dispH * outRatio
      );

      let blob = await canvasToBlob(canvas, 'image/webp', 0.86);
      if (!blob || blob.type !== 'image/webp') {
        blob = await canvasToBlob(canvas, 'image/jpeg', 0.88);
      }
      if (blob && blob.size > MAX_AVATAR_BYTES) {
        const retryType = blob.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
        blob = await canvasToBlob(canvas, retryType, 0.72);
      }
      if (!blob) throw new Error('Gagal memproses foto profil.');
      if (blob.size > MAX_AVATAR_BYTES) {
        throw new Error('Hasil kompresi foto masih melebihi 2 MB. Coba gambar lain.');
      }

      const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
      const outFile = new File([blob], `avatar.${ext}`, { type: blob.type });
      await onConfirm(outFile);
    } catch (err) {
      setError(err?.message || 'Gagal memotong foto profil.');
    } finally {
      setExporting(false);
    }
  };

  const bounds = getBounds(natural.w, natural.h, zoom);
  const left = (VIEWPORT - bounds.dispW) / 2 + offset.x;
  const top = (VIEWPORT - bounds.dispH) / 2 + offset.y;
  const isWorking = busy || exporting;
  const ready = Boolean(objectUrl && natural.w && natural.h && !error);

  return (
    <Modal open={open} onClose={isWorking ? () => {} : onClose} title="Sesuaikan Foto Profil">
      <div className="space-y-4">
        <p className="text-center text-xs text-[var(--ink-secondary)]">
          Geser foto untuk mengatur posisi wajah dan perbesar jika perlu.
        </p>

        <div className="flex justify-center">
          <div
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onWheel={handleWheel}
            style={{ width: VIEWPORT, height: VIEWPORT }}
            className={`relative overflow-hidden rounded-2xl bg-[#0F172A] touch-none select-none ${
              ready ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-default'
            }`}
          >
            {objectUrl && !error && (
              <img
                ref={imgRef}
                src={objectUrl}
                alt="Pratinjau foto profil"
                onLoad={handleImageLoad}
                onError={handleImageError}
                draggable={false}
                style={
                  natural.w
                    ? {
                        position: 'absolute',
                        left: `${left}px`,
                        top: `${top}px`,
                        width: `${bounds.dispW}px`,
                        height: `${bounds.dispH}px`,
                        maxWidth: 'none',
                        maxHeight: 'none',
                      }
                    : { opacity: 0, position: 'absolute', pointerEvents: 'none' }
                }
              />
            )}

            {!natural.w && !error && (
              <div className="flex h-full w-full items-center justify-center text-white/80">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            )}

            {/* Circular cutout mask */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-full border-2 border-white/95"
              style={{ boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.58)' }}
            />

            {/* Subtle alignment guide while dragging */}
            {dragging && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full opacity-40"
              >
                <div className="absolute inset-x-0 top-1/3 h-px bg-white/80" />
                <div className="absolute inset-x-0 top-2/3 h-px bg-white/80" />
                <div className="absolute inset-y-0 left-1/3 w-px bg-white/80" />
                <div className="absolute inset-y-0 left-2/3 w-px bg-white/80" />
              </div>
            )}
          </div>
        </div>

        {/* Zoom controls */}
        <div className="mx-auto flex max-w-[290px] items-center gap-2">
          <button
            type="button"
            onClick={() => applyZoom(zoom - 0.15)}
            disabled={!ready || isWorking || zoom <= MIN_ZOOM}
            className="focus-ring inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-default)] bg-white text-[var(--ink-secondary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-40"
            aria-label="Perkecil"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <input
            type="range"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step={ZOOM_STEP}
            value={zoom}
            disabled={!ready || isWorking}
            onChange={(e) => applyZoom(e.target.value)}
            aria-label="Perbesar foto"
            className="h-1.5 flex-1 cursor-pointer accent-[var(--accent-primary)] disabled:opacity-40"
          />
          <button
            type="button"
            onClick={() => applyZoom(zoom + 0.15)}
            disabled={!ready || isWorking || zoom >= MAX_ZOOM}
            className="focus-ring inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-default)] bg-white text-[var(--ink-secondary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-40"
            aria-label="Perbesar"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleReset}
            disabled={!ready || isWorking}
            title="Reset posisi"
            className="focus-ring inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-default)] bg-white text-[var(--ink-secondary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-40"
            aria-label="Reset posisi foto"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>

        {error && (
          <div className="rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs font-medium text-[var(--status-danger-fg)]">
            {error}
          </div>
        )}

        <div className="modal-footer pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={isWorking}
            className="btn-outline w-full sm:w-auto"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={!ready || isWorking}
            className="btn-primary w-full sm:w-auto"
          >
            {isWorking ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Menyimpan…
              </>
            ) : (
              'Simpan Foto'
            )}
          </button>
        </div>
      </div>
    </Modal>
  );
}
