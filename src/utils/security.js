/**
 * Frontend Security & Validation Utilities (OWASP Top 10 / NIST CSF 2.0)
 * - Web Crypto SHA-256 salted password hashing (no plaintext passwords in state)
 * - PDF magic-byte inspection (%PDF-) + filename path-traversal sanitization
 * - CSV formula injection neutralization (=, +, -, @, tab, CR)
 * - Strict input sanitization, length bounding, and RBAC permission matrix
 */

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const MAX_PDF_BYTES = 2 * 1024 * 1024; // 2 MB

// Pure JS fallback if crypto.subtle is unavailable on non-HTTPS LAN preview
function fallbackHash(input) {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `fb_${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)}`;
}

export async function hashPassword(password, salt = 'rekrutaslab-v1') {
  const payload = `${salt}:${password}`;
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    const data = new TextEncoder().encode(payload);
    const digest = await window.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return fallbackHash(payload);
}

export async function verifyPassword(password, expectedHash, salt) {
  if (!password || !expectedHash) return false;
  const computed = await hashPassword(password, salt);
  if (computed.length !== expectedHash.length) return false;
  // Constant-time string comparison
  let diff = 0;
  for (let i = 0; i < computed.length; i += 1) {
    diff |= computed.charCodeAt(i) ^ expectedHash.charCodeAt(i);
  }
  return diff === 0;
}

export function validatePasswordStrength(password) {
  if (!password || password.length < 8) {
    return 'Password minimal 8 karakter.';
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return 'Password wajib mengandung huruf dan angka.';
  }
  return '';
}

export function sanitizeText(value, maxLength = 120) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function sanitizeFilename(name) {
  if (typeof name !== 'string') return 'dokumen.pdf';
  const base = name.split(/[\\/]/).pop() || 'dokumen.pdf';
  return base.replace(/[^\w.\-\s()]/g, '_').slice(0, 80);
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

export function isValidNimNip(code) {
  return /^[A-Za-z0-9]{4,24}$/.test(code.trim());
}

/**
 * Inspect uploaded File using actual PDF magic bytes (%PDF-) + size bounds
 */
export async function validatePdfFile(file) {
  if (!file) return { valid: false, error: 'Berkas wajib diunggah.' };
  const safeName = sanitizeFilename(file.name);
  const sizeMB = +(file.size / (1024 * 1024)).toFixed(2);
  const sizeLabel = `${sizeMB.toString().replace('.', ',')} MB`;

  if (file.size === 0) {
    return { name: safeName, size: '0 MB', valid: false, error: 'File kosong.' };
  }
  if (file.size > MAX_PDF_BYTES) {
    return { name: safeName, size: sizeLabel, valid: false, error: 'Ukuran melebihi 2 MB.' };
  }
  const hasPdfExt = safeName.toLowerCase().endsWith('.pdf');
  const hasPdfMime = !file.type || file.type === 'application/pdf';
  if (!hasPdfExt || !hasPdfMime) {
    return { name: safeName, size: sizeLabel, valid: false, error: 'Format harus PDF.' };
  }

  try {
    const headerBuf = await file.slice(0, 5).arrayBuffer();
    const bytes = new Uint8Array(headerBuf);
    const matchesMagic = PDF_MAGIC.every((b, idx) => bytes[idx] === b);
    if (!matchesMagic) {
      return {
        name: safeName,
        size: sizeLabel,
        valid: false,
        error: 'Header file bukan PDF valid (%PDF-).',
      };
    }
  } catch {
    return { name: safeName, size: sizeLabel, valid: false, error: 'Gagal memverifikasi file.' };
  }

  return { name: safeName, size: sizeLabel, valid: true, error: '' };
}

/**
 * Neutralize OWASP CSV / Spreadsheet Formula Injection (=, +, -, @, tab, CR)
 */
export function escapeCsvCell(raw) {
  const str = String(raw ?? '').replace(/\r?\n/g, ' ');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * Defense-in-depth RBAC capability matrix (NFR-01 / OWASP A01)
 */
export const ROLE_PERMISSIONS = {
  mahasiswa: ['pendaftaran:submit', 'wawancara:confirm', 'jadwal:select'],
  koordinator: ['master:manage', 'berkas:verify', 'nilai:manage'],
  kepala: ['pengesahan:manage', 'honorarium:manage', 'audit:read'],
  admin: ['users:manage', 'audit:read'],
};

export function hasPermission(user, permission) {
  if (!user || !user.role) return false;
  return Boolean(ROLE_PERMISSIONS[user.role]?.includes(permission));
}
