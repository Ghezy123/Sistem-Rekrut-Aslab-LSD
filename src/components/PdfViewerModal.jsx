import React, { useEffect, useState } from 'react';
import { Download, ExternalLink, AlertCircle, Loader2 } from 'lucide-react';
import { Modal } from './UI';
import { useApp } from '../context/AppContext';

/**
 * Real PDF Viewer Modal — renders authentic PDF File/Blob via blob: URL inside iframe.
 * Supports both unsaved File objects (during upload) and persisted files (Backend API / IndexedDB).
 */
export default function PdfViewerModal({ open, onClose, doc }) {
  const { loadPdfBlob } = useApp();
  const [blobUrl, setBlobUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !doc) return undefined;
    let active = true;
    let createdUrl = '';

    (async () => {
      setLoading(true);
      setError('');
      setBlobUrl('');
      try {
        let blob = doc.fileObj || null;
        if (!blob) {
          blob = await loadPdfBlob(doc.applicationId, doc.docType, doc.fileMeta);
        }
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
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

  const fileName = doc?.fileMeta?.name || doc?.fileObj?.name || 'dokumen.pdf';
  const fileSize = doc?.fileMeta?.size || '';

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={`${doc?.label || 'Dokumen PDF'}${doc?.owner ? ` · ${doc.owner}` : ''}`}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs">
          <div className="min-w-0">
            <p className="truncate font-semibold text-[var(--ink-primary)]">{fileName}</p>
            {fileSize && (
              <p className="font-mono tabular text-[11px] text-[var(--ink-secondary)]">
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
                className="btn-ghost-blue"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Tab Baru
              </a>
              <a href={blobUrl} download={fileName} className="btn-primary min-h-[38px] px-3 py-1.5 text-xs">
                <Download className="h-3.5 w-3.5" />
                Unduh
              </a>
            </div>
          )}
        </div>

        <div className="h-[65vh] overflow-hidden rounded-xl border border-[var(--border-default)] bg-[#EDF2F7]">
          {loading && (
            <div className="flex h-full items-center justify-center gap-2 text-xs text-[var(--ink-secondary)]">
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
      </div>
    </Modal>
  );
}
