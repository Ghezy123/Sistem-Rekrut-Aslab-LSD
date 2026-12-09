import React, { useEffect, useState } from 'react';
import { Download, ExternalLink, AlertCircle, Loader2 } from 'lucide-react';
import { Modal } from './UI';
import { useApp } from '../context/AppContext';
import { sanitizeFilename } from '../utils/security';

/**
 * Real PDF Viewer Modal — renders authentic PDF File/Blob via blob: URL inside iframe.
 * Supports both unsaved File objects (during upload) and persisted files (Backend API / IndexedDB).
 */
export default function PdfViewerModal({ open, onClose, doc, stacked = false }) {
  const { loadPdfBlob } = useApp();
  const [blobUrl, setBlobUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !doc) {
      setBlobUrl('');
      setError('');
      setLoading(false);
      return undefined;
    }
    let active = true;
    let createdUrl = '';

    (async () => {
      setLoading(true);
      setError('');
      setBlobUrl('');
      try {
        let blob = doc.fileObj || null;
        if (!blob && typeof doc.loadBlob === 'function') {
          blob = await doc.loadBlob();
        } else if (!blob) {
          blob = await loadPdfBlob(doc.applicationId, doc.docType, doc.fileMeta);
        }
        if (!active) return;
        const pdfBlob =
          blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' });
        createdUrl = URL.createObjectURL(pdfBlob);
        setBlobUrl(createdUrl);
      } catch (err) {
        if (active) setError(err?.message || 'Gagal membuka file PDF.');
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [open, doc, loadPdfBlob]);

  const fileName = sanitizeFilename(doc?.fileMeta?.name || doc?.fileObj?.name || 'dokumen.pdf');
  const fileSize = doc?.fileMeta?.size || '';

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      stacked={stacked || Boolean(doc?.stacked)}
      title={`${doc?.label || 'Dokumen PDF'}${doc?.owner ? ` · ${doc.owner}` : ''}`}
    >
      <div className="space-y-3">
        <div className="flex flex-col gap-2.5 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-[var(--ink-primary)]">{fileName}</p>
            {fileSize && (
              <p className="tabular text-[11px] font-medium text-[var(--ink-secondary)]">
                PDF · {fileSize}
              </p>
            )}
          </div>
          {blobUrl && (
            <div className="flex items-center gap-2">
              <a
                href={blobUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-ghost-blue flex-1 sm:flex-none"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Tab Baru
              </a>
              <a
                href={blobUrl}
                download={fileName}
                className="btn-primary-sm flex-1 sm:flex-none"
              >
                <Download className="h-3.5 w-3.5" />
                Unduh
              </a>
            </div>
          )}
        </div>

        <div className="h-[54vh] overflow-hidden rounded-xl border border-[var(--border-default)] bg-[#EDF2F7] sm:h-[64vh]">
          {loading && (
            <div className="flex h-full items-center justify-center gap-2 text-xs font-medium text-[var(--ink-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-primary)]" />
              <span>Memuat PDF…</span>
            </div>
          )}
          {!loading && error && (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-[var(--status-danger-fg)]">
              <AlertCircle className="h-6 w-6" />
              <p className="font-semibold">{error}</p>
            </div>
          )}
          {!loading && !error && blobUrl && (
            <iframe
              title={`Pratinjau ${fileName}`}
              src={blobUrl}
              className="h-full w-full border-0"
            />
          )}
        </div>

        {blobUrl && (
          <p className="text-center text-[11px] text-[var(--ink-muted)] sm:hidden">
            Jika pratinjau tidak tampil di browser HP, ketuk <strong>Tab Baru</strong> atau{' '}
            <strong>Unduh</strong>.
          </p>
        )}
      </div>
    </Modal>
  );
}
