/**
 * Real binary PDF storage powered by IndexedDB.
 * Stores authentic File/Blob bytes uploaded by users across page reloads
 * while the frontend runs standalone (before connecting VITE_API_BASE_URL).
 */

import { MAX_PDF_BYTES, formatFileSize, sanitizeFilename } from '../utils/security';

const DB_NAME = 'rekrutaslab_files_db';
const DB_VERSION = 1;
const STORE_NAME = 'berkas_pdf';

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('Penyimpanan file browser (IndexedDB) tidak tersedia.'));
      return;
    }
    let blocked = false;
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onblocked = () => {
      blocked = true;
      reject(new Error('Penyimpanan file sedang diblokir oleh tab lain. Tutup tab lain lalu coba lagi.'));
    };
    req.onsuccess = () => {
      if (blocked) {
        try {
          req.result.close();
        } catch {
          // Ignore close errors
        }
        return;
      }
      resolve(req.result);
    };
    req.onerror = () => reject(req.error || new Error('Gagal membuka penyimpanan file.'));
  });
}

function mapStorageError(err, fallback) {
  if (err?.name === 'QuotaExceededError') {
    return new Error('Kapasitas penyimpanan browser penuh. Hapus data browser lama lalu coba lagi.');
  }
  return err instanceof Error ? err : new Error(fallback);
}

export async function savePdfBlob(id, file, meta = {}) {
  if (!id || !file) throw new Error('File PDF tidak valid.');
  if (file.size <= 0 || file.size > MAX_PDF_BYTES) {
    throw new Error('Ukuran PDF harus antara 1 B hingga 5 MB.');
  }

  const buffer = await file.arrayBuffer();
  const db = await openDb();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
      fn(val);
    };

    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put({
        id,
        name: sanitizeFilename(meta.name || file.name),
        size: file.size,
        sizeLabel: meta.sizeLabel || formatFileSize(file.size),
        type: 'application/pdf',
        uploadedAt: new Date().toISOString(),
        buffer,
      });
      tx.oncomplete = () => finish(resolve, id);
      tx.onerror = () => finish(reject, mapStorageError(tx.error, 'Gagal menyimpan file PDF.'));
      tx.onabort = () => finish(reject, mapStorageError(tx.error, 'Penyimpanan file PDF dibatalkan.'));
    } catch (err) {
      finish(reject, mapStorageError(err, 'Gagal menyimpan file PDF.'));
    }
  });
}

export async function getPdfRecord(id) {
  if (!id || typeof id !== 'string') return null;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
      fn(val);
    };

    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => {
        const rec = req.result;
        if (!rec || !rec.buffer) return finish(resolve, null);
        const blob = new Blob([rec.buffer], { type: 'application/pdf' });
        return finish(resolve, {
          id: rec.id,
          name: rec.name,
          size: rec.size,
          sizeLabel: rec.sizeLabel,
          uploadedAt: rec.uploadedAt,
          blob,
        });
      };
      req.onerror = () => finish(reject, req.error || new Error('Gagal membaca file PDF.'));
      tx.onabort = () => finish(reject, tx.error || new Error('Pembacaan file PDF dibatalkan.'));
    } catch (err) {
      finish(reject, err);
    }
  });
}

export async function deletePdfBlob(id) {
  if (!id || typeof id !== 'string') return;
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, val) => {
        if (settled) return;
        settled = true;
        try {
          db.close();
        } catch {
          // Ignore
        }
        fn(val);
      };

      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => finish(resolve);
        tx.onerror = () => finish(reject, tx.error);
        tx.onabort = () => finish(reject, tx.error);
      } catch (err) {
        finish(reject, err);
      }
    });
  } catch {
    // Non-fatal cleanup error
  }
}
