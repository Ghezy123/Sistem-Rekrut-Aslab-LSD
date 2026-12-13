import React, { useEffect, useState } from 'react';
import { Download, ExternalLink, AlertCircle, Loader2, FileArchive, FileText } from 'lucide-react';
import { Modal } from './UI';
import { useApp } from '../context/AppContext';
import { sanitizeFilename } from '../utils/security';

function formatBytesShort(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Parse ZIP Central Directory entries (handles data descriptors / streaming ZIPs & DOCX reliably).
 */
function parseZipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8', { fatal: false });
  // Locate End of Central Directory (0x06054b50) searching backwards from end (max 65KB comment)
  const minPos = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minPos; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return [];
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const entries = [];
  let pos = cdOffset;
  for (let i = 0; i < totalEntries && pos + 46 <= bytes.length; i += 1) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;
    const compression = view.getUint16(pos + 10, true);
    const compSize = view.getUint32(pos + 20, true);
    const uncompSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    entries.push({ name, compression, compSize, uncompSize, localHeaderOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function extractZipEntryText(bytes, entry) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lh = entry.localHeaderOffset;
  if (lh + 30 > bytes.length || view.getUint32(lh, true) !== 0x04034b50) {
    throw new Error('Header berkas tidak valid.');
  }
  const nameLen = view.getUint16(lh + 26, true);
  const extraLen = view.getUint16(lh + 28, true);
  const dataStart = lh + 30 + nameLen + extraLen;
  const payload = bytes.subarray(dataStart, dataStart + entry.compSize);
  const decoder = new TextDecoder('utf-8', { fatal: false });
  if (entry.compression === 0) {
    return decoder.decode(payload);
  }
  if (entry.compression === 8 && typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    await writer.write(new Uint8Array(payload));
    await writer.close();
    const outBuf = await new Response(ds.readable).arrayBuffer();
    return decoder.decode(outBuf);
  }
  throw new Error('Metode kompresi dokumen tidak didukung browser ini.');
}

function parseDocxBlocks(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const body = doc.getElementsByTagNameNS('*', 'body')[0];
  if (!body) return [];
  const blocks = [];

  const getParagraphText = (pEl) => {
    const texts = pEl.getElementsByTagNameNS('*', 't');
    let out = '';
    for (let i = 0; i < texts.length; i += 1) {
      out += texts[i].textContent || '';
    }
    return out.trim();
  };

  for (let i = 0; i < body.childNodes.length; i += 1) {
    const node = body.childNodes[i];
    if (node.nodeType !== 1) continue;
    const localName = node.localName || node.nodeName.split(':').pop();
    if (localName === 'p') {
      const text = getParagraphText(node);
      if (!text) continue;
      const pStyleEl = node.getElementsByTagNameNS('*', 'pStyle')[0];
      const styleVal = (pStyleEl?.getAttribute('w:val') || pStyleEl?.getAttribute('val') || '').toLowerCase();
      const isHeading = styleVal.includes('heading') || styleVal.includes('title');
      blocks.push({ type: isHeading ? 'heading' : 'paragraph', text });
    } else if (localName === 'tbl') {
      const rows = [];
      const trNodes = node.getElementsByTagNameNS('*', 'tr');
      for (let r = 0; r < trNodes.length; r += 1) {
        const tcNodes = trNodes[r].getElementsByTagNameNS('*', 'tc');
        const cells = [];
        for (let c = 0; c < tcNodes.length; c += 1) {
          const ps = tcNodes[c].getElementsByTagNameNS('*', 'p');
          const cellLines = [];
          for (let k = 0; k < ps.length; k += 1) {
            const pt = getParagraphText(ps[k]);
            if (pt) cellLines.push(pt);
          }
          cells.push(cellLines.join('\n'));
        }
        if (cells.some((x) => x)) rows.push(cells);
      }
      if (rows.length > 0) blocks.push({ type: 'table', rows });
    }
  }
  return blocks;
}

function detectDocKind(doc, blob, fileName) {
  const mime = String(doc?.mimeType || blob?.type || '').toLowerCase();
  const lower = String(fileName || '').toLowerCase();
  if (mime === 'application/pdf' || lower.endsWith('.pdf')) return 'pdf';
  if (
    mime.includes('wordprocessingml') ||
    lower.endsWith('.docx')
  ) {
    return 'docx';
  }
  if (mime.includes('zip') || lower.endsWith('.zip')) return 'zip';
  return 'other';
}

/**
 * Document Viewer Modal — supports PDF (iframe), Word .docx (structured preview),
 * and ZIP (archive file listing) with download support.
 */
export default function PdfViewerModal({ open, onClose, doc, stacked = false }) {
  const { loadPdfBlob } = useApp();
  const [blobUrl, setBlobUrl] = useState('');
  const [docKind, setDocKind] = useState('pdf');
  const [docxBlocks, setDocxBlocks] = useState([]);
  const [zipFiles, setZipFiles] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const fileName = sanitizeFilename(doc?.fileMeta?.name || doc?.fileObj?.name || 'dokumen.pdf');
  const fileSize = doc?.fileMeta?.size || '';

  useEffect(() => {
    if (!open || !doc) {
      setBlobUrl('');
      setDocKind('pdf');
      setDocxBlocks([]);
      setZipFiles([]);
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
      setDocxBlocks([]);
      setZipFiles([]);
      try {
        let blob = doc.fileObj || null;
        if (!blob && typeof doc.loadBlob === 'function') {
          blob = await doc.loadBlob();
        } else if (!blob) {
          blob = await loadPdfBlob(doc.applicationId, doc.docType, doc.fileMeta);
        }
        if (!active) return;

        const kind = detectDocKind(doc, blob, fileName);
        setDocKind(kind);

        if (kind === 'pdf') {
          const pdfBlob =
            blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' });
          createdUrl = URL.createObjectURL(pdfBlob);
          setBlobUrl(createdUrl);
        } else if (kind === 'docx') {
          createdUrl = URL.createObjectURL(blob);
          setBlobUrl(createdUrl);
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const entries = parseZipEntries(bytes);
          const docXmlEntry = entries.find((e) => e.name === 'word/document.xml');
          if (!docXmlEntry) {
            throw new Error('Isi dokumen Word tidak dapat dibaca. Silakan unduh untuk membuka.');
          }
          const xmlText = await extractZipEntryText(bytes, docXmlEntry);
          if (!active) return;
          setDocxBlocks(parseDocxBlocks(xmlText));
        } else if (kind === 'zip') {
          createdUrl = URL.createObjectURL(blob);
          setBlobUrl(createdUrl);
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const entries = parseZipEntries(bytes).filter((e) => !e.name.endsWith('/'));
          if (!active) return;
          setZipFiles(entries);
        } else {
          createdUrl = URL.createObjectURL(blob);
          setBlobUrl(createdUrl);
        }
      } catch (err) {
        if (active) setError(err?.message || 'Gagal membuka dokumen.');
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [open, doc, fileName, loadPdfBlob]);

  const kindBadge =
    docKind === 'pdf'
      ? 'PDF'
      : docKind === 'docx'
      ? 'Word (.docx)'
      : docKind === 'zip'
      ? 'Arsip ZIP'
      : 'Dokumen';

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      stacked={stacked || Boolean(doc?.stacked)}
      title={`${doc?.label || 'Dokumen'}${doc?.owner ? ` · ${doc.owner}` : ''}`}
    >
      <div className="space-y-3">
        <div className="flex flex-col gap-2.5 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-[var(--ink-primary)]">{fileName}</p>
            <p className="tabular text-[11px] font-medium text-[var(--ink-secondary)]">
              {kindBadge}
              {fileSize ? ` · ${fileSize}` : ''}
            </p>
          </div>
          {blobUrl && (
            <div className="flex items-center gap-2">
              {docKind === 'pdf' && (
                <a
                  href={blobUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-ghost-blue flex-1 sm:flex-none"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Tab Baru
                </a>
              )}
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
              <span>Memuat dokumen…</span>
            </div>
          )}
          {!loading && error && (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-[var(--status-danger-fg)]">
              <AlertCircle className="h-6 w-6" />
              <p className="font-semibold">{error}</p>
            </div>
          )}
          {!loading && !error && blobUrl && docKind === 'pdf' && (
            <iframe
              title={`Pratinjau ${fileName}`}
              src={blobUrl}
              className="h-full w-full border-0"
            />
          )}
          {!loading && !error && docKind === 'docx' && (
            <div className="h-full overflow-y-auto p-3 sm:p-5">
              <div className="mx-auto max-w-3xl space-y-3 rounded-xl border border-[var(--border-default)] bg-white p-5 text-xs leading-relaxed text-[var(--ink-primary)] shadow-sm sm:p-7">
                {docxBlocks.length === 0 ? (
                  <p className="py-8 text-center text-[var(--ink-secondary)]">
                    Dokumen tidak memiliki teks yang dapat ditampilkan. Silakan klik{' '}
                    <strong>Unduh</strong> untuk membuka di Microsoft Word.
                  </p>
                ) : (
                  docxBlocks.map((blk, idx) => {
                    if (blk.type === 'heading') {
                      return (
                        <h4
                          key={idx}
                          className="pt-2 text-sm font-bold text-[var(--ink-primary)]"
                        >
                          {blk.text}
                        </h4>
                      );
                    }
                    if (blk.type === 'table') {
                      return (
                        <div
                          key={idx}
                          className="overflow-x-auto rounded-lg border border-[var(--border-default)]"
                        >
                          <table className="w-full border-collapse text-left text-[11px]">
                            <tbody>
                              {blk.rows.map((row, rIdx) => (
                                <tr
                                  key={rIdx}
                                  className={
                                    rIdx === 0
                                      ? 'bg-[var(--bg-canvas)] font-semibold'
                                      : 'border-t border-[var(--border-default)]'
                                  }
                                >
                                  {row.map((cell, cIdx) => (
                                    <td
                                      key={cIdx}
                                      className="border-r border-[var(--border-default)] px-2.5 py-1.5 align-top whitespace-pre-line last:border-r-0"
                                    >
                                      {cell}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      );
                    }
                    return (
                      <p key={idx} className="whitespace-pre-line text-[var(--ink-primary)]">
                        {blk.text}
                      </p>
                    );
                  })
                )}
              </div>
            </div>
          )}
          {!loading && !error && docKind === 'zip' && (
            <div className="h-full overflow-y-auto p-4 sm:p-6">
              <div className="mx-auto max-w-2xl rounded-xl border border-[var(--border-default)] bg-white p-4">
                <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-[var(--ink-primary)]">
                  <FileArchive className="h-4 w-4 text-[var(--accent-primary)]" />
                  <span>Isi Arsip ZIP ({zipFiles.length} berkas)</span>
                </div>
                {zipFiles.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[var(--ink-secondary)]">
                    Arsip ZIP kosong atau tidak dapat dibaca.
                  </p>
                ) : (
                  <ul className="divide-y divide-[var(--border-default)] text-xs">
                    {zipFiles.map((entry, idx) => (
                      <li key={idx} className="flex items-center justify-between gap-3 py-2">
                        <span className="flex min-w-0 items-center gap-2 truncate text-[var(--ink-primary)]">
                          <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
                          <span className="truncate">{entry.name}</span>
                        </span>
                        <span className="tabular shrink-0 text-[11px] text-[var(--ink-secondary)]">
                          {formatBytesShort(entry.uncompSize)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
          {!loading && !error && docKind === 'other' && (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-[var(--ink-secondary)]">
              <FileText className="h-7 w-7 text-[var(--ink-muted)]" />
              <p className="font-semibold text-[var(--ink-primary)]">
                Pratinjau langsung belum tersedia untuk format file ini.
              </p>
              <p>Silakan klik tombol Unduh di atas untuk membuka dokumen.</p>
            </div>
          )}
        </div>

        {blobUrl && docKind === 'pdf' && (
          <p className="text-center text-[11px] text-[var(--ink-muted)] sm:hidden">
            Jika pratinjau tidak tampil di browser HP, ketuk <strong>Tab Baru</strong> atau{' '}
            <strong>Unduh</strong>.
          </p>
        )}
      </div>
    </Modal>
  );
}
