/**
 * Real binary PDF storage powered by IndexedDB.
 * Stores authentic File/Blob bytes uploaded by users across page reloads
 * while the frontend runs standalone (before connecting VITE_API_BASE_URL).
 */

const DB_NAME = 'rekrutaslab_files_db';
const DB_VERSION = 1;
const STORE_NAME = 'berkas_pdf';

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB tidak tersedia di browser ini.'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Gagal membuka IndexedDB.'));
  });
}

export async function savePdfBlob(id, file, meta = {}) {
  const db = await openDb();
  const buffer = await file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put({
      id,
      name: meta.name || file.name,
      size: file.size,
      sizeLabel: meta.sizeLabel || `${(file.size / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`,
      type: 'application/pdf',
      uploadedAt: new Date().toISOString(),
      buffer,
    });
    tx.oncomplete = () => {
      db.close();
      resolve(id);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Gagal menyimpan file PDF.'));
    };
  });
}

export async function getPdfRecord(id) {
  if (!id) return null;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => {
      db.close();
      const rec = req.result;
      if (!rec) return resolve(null);
      const blob = new Blob([rec.buffer], { type: 'application/pdf' });
      resolve({
        id: rec.id,
        name: rec.name,
        size: rec.size,
        sizeLabel: rec.sizeLabel,
        uploadedAt: rec.uploadedAt,
        blob,
      });
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('Gagal membaca file PDF.'));
    };
  });
}

export async function deletePdfBlob(id) {
  if (!id) return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}
