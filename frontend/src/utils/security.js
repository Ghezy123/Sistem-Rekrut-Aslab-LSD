/**
 * Frontend Security & Validation Utilities (OWASP Top 10 / NIST CSF 2.0 / BugHunter patterns)
 * - Web Crypto SHA-256 salted password hashing + CSPRNG salt & ID generation
 * - Strict PDF magic-byte inspection (%PDF-1.x / %PDF-2.x) + path-traversal/reserved-name sanitization
 * - CSV formula injection neutralization (=, +, -, @, |, tab, CR incl. leading whitespace)
 * - Safe URL path checks, input sanitization, length bounding, and RBAC permission matrix
 */

export const MAX_PDF_BYTES = 5 * 1024 * 1024; // 5 MB
export const VALID_ROLES = ['mahasiswa', 'koordinator', 'kepala', 'admin'];
export const VALID_DAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
export const ID_WEEKDAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
export const VALID_DOC_TYPES = ['cv', 'transkrip'];

const HUMAN_NAME_RE = /^(?=(?:.*[\p{L}]){2,})[\p{L}\s.,'-]{2,80}$/u;
const UNAND_NIM_RE = /^\d{10}$/;
const VIRTUAL_ROOM_RE =
  /\b(online|zoom|google\s*meet|gmeet|discord|ms\s*teams|teams|daring|virtual|meet\.google)\b/i;

const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\s*\.|\s*$)/i;

/**
 * Cryptographically strong ID generator (avoids Date.now() collision bugs)
 */
export function generateId(prefix = 'id') {
  if (typeof window !== 'undefined' && window.crypto?.randomUUID) {
    return `${prefix}-${window.crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(8);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}-${Date.now()}-${hex}`;
}

/**
 * Cryptographically strong per-user salt (rotated on every password change/reset)
 */
export function generateSalt() {
  const bytes = new Uint8Array(16);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return generateId('salt');
}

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
  if (typeof password !== 'string' || !password || typeof expectedHash !== 'string' || !expectedHash) {
    return false;
  }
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
  if (typeof password !== 'string' || password.length < 8) {
    return 'Password minimal 8 karakter.';
  }
  if (password.length > 128) {
    return 'Password maksimal 128 karakter.';
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return 'Password wajib mengandung huruf dan angka.';
  }
  return '';
}

function stripLoneSurrogates(input) {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += input[i] + input[i + 1];
        i += 1;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      // Skip unpaired low surrogate
    } else {
      out += input[i];
    }
  }
  return out;
}

export function sanitizeText(value, maxLength = 120) {
  if (typeof value !== 'string') return '';
  const cleaned = stripLoneSurrogates(value)
    .replace(/[\u0000-\u001F\u007F-\u009F\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const codePoints = Array.from(cleaned);
  return codePoints.length > maxLength ? codePoints.slice(0, maxLength).join('').trim() : cleaned;
}

/**
 * Strip path traversal, null bytes, BiDi overrides, leading/trailing dots, non-ASCII spaces, and OS reserved names
 */
export function sanitizeFilename(name) {
  if (typeof name !== 'string' || !name.trim()) return 'dokumen.pdf';
  const stripped = name
    .replace(/[\u0000-\u001F\u007F-\u009F\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .split(/[\\/]/)
    .pop();
  let safe = (stripped || 'dokumen.pdf')
    .replace(/[^A-Za-z0-9_.\- ()]/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/ {2,}/g, ' ')
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '')
    .trim();
  if (!safe || safe.toLowerCase() === 'pdf') safe = 'dokumen.pdf';
  if (WINDOWS_RESERVED_RE.test(safe)) safe = `file_${safe}`;
  if (safe.length > 80) {
    const extMatch = safe.match(/\.(pdf|csv)$/i);
    const ext = extMatch ? extMatch[0].toLowerCase() : '';
    safe = `${safe.slice(0, 80 - ext.length).replace(/[.\s]+$/, '')}${ext}`;
  }
  return safe || 'dokumen.pdf';
}

export function formatFileSize(bytes) {
  const num = Number(bytes) || 0;
  if (num <= 0) return '0 B';
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${Math.max(1, Math.round(num / 1024))} KB`;
  return `${(num / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
}

export function isValidEmail(email) {
  if (typeof email !== 'string') return false;
  const clean = email.trim();
  if (clean.length > 100) return false;
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(clean);
}

export function isValidNimNip(code) {
  if (typeof code !== 'string') return false;
  return /^[A-Za-z0-9]{4,24}$/.test(code.trim());
}

export function isValidHumanName(name) {
  if (typeof name !== 'string') return false;
  const clean = name.trim();
  if (clean.length < 2 || clean.length > 80) return false;
  return HUMAN_NAME_RE.test(clean);
}

export function isValidUnandNim(nim) {
  return typeof nim === 'string' && UNAND_NIM_RE.test(nim.trim());
}

export function isValidUnandStudentEmail(email) {
  return isValidEmail(email) && email.trim().toLowerCase().endsWith('@student.unand.ac.id');
}

export function validateIdentityByRole(role, { nimNip = '', nama = '', email = '' }, opts = {}) {
  const cleanNama = sanitizeText(nama, 80);
  const cleanNim = sanitizeText(nimNip, 24);
  const rawEmail = typeof email === 'string' ? email.trim() : '';
  const cleanEmail = sanitizeText(rawEmail, 100).toLowerCase();

  if (!isValidHumanName(cleanNama)) {
    return 'Nama lengkap minimal 2 huruf dan hanya boleh berisi huruf, spasi, titik, koma, tanda kutip, atau strip.';
  }
  if (role === 'mahasiswa') {
    if (opts.allowLegacyNim ? !isValidNimNip(cleanNim) : !isValidUnandNim(cleanNim)) {
      return opts.allowLegacyNim
        ? 'NIM harus 4–24 karakter alfanumerik.'
        : 'NIM mahasiswa wajib tepat 10 digit angka.';
    }
    if (!isValidEmail(rawEmail) || !isValidEmail(cleanEmail) || rawEmail.toLowerCase() !== cleanEmail) {
      return 'Format email tidak valid.';
    }
    if (!opts.allowLegacyEmail && !isValidUnandStudentEmail(cleanEmail)) {
      return 'Email mahasiswa wajib menggunakan domain @student.unand.ac.id.';
    }
    return '';
  }
  if (!isValidNimNip(cleanNim)) {
    return 'NIM/NIP harus 4–24 karakter alfanumerik.';
  }
  if (!isValidEmail(rawEmail) || !isValidEmail(cleanEmail) || rawEmail.toLowerCase() !== cleanEmail) {
    return 'Format email tidak valid.';
  }
  return '';
}

export function getTodayIsoWib(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback below
  }
  return now.toISOString().slice(0, 10);
}

export function getNowWibParts(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    const rawH = parts.find((p) => p.type === 'hour')?.value || '00';
    const h = rawH === '24' ? '00' : rawH.padStart(2, '0');
    const min = (parts.find((p) => p.type === 'minute')?.value || '00').padStart(2, '0');
    if (y && m && d) return { date: `${y}-${m}-${d}`, time: `${h}:${min}` };
  } catch {
    // Fallback below (UTC+7 approximation)
  }
  const wib = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return {
    date: wib.toISOString().slice(0, 10),
    time: wib.toISOString().slice(11, 16),
  };
}

export function getSessionTimeState(tanggal, jamMulai, jamSelesai, isCompleted, now = new Date()) {
  if (isCompleted) {
    return { hasStarted: true, hasEnded: true, sessionStatus: 'Selesai' };
  }
  if (!tanggal || !isValidIsoDate(tanggal) || !isValidTime24(jamMulai) || !isValidTime24(jamSelesai)) {
    return { hasStarted: false, hasEnded: false, sessionStatus: 'Terjadwal' };
  }
  const { date, time } = getNowWibParts(now);
  const nowKey = `${date} ${time}`;
  const startKey = `${tanggal} ${jamMulai}`;
  const endKey = `${tanggal} ${jamSelesai}`;
  if (nowKey >= endKey) {
    return { hasStarted: true, hasEnded: true, sessionStatus: 'Menunggu Konfirmasi' };
  }
  if (nowKey >= startKey) {
    return { hasStarted: true, hasEnded: false, sessionStatus: 'Berlangsung' };
  }
  return { hasStarted: false, hasEnded: false, sessionStatus: 'Terjadwal' };
}

export function getCohortYearFromNim(nim) {
  if (typeof nim !== 'string') return null;
  const clean = nim.trim();
  if (!UNAND_NIM_RE.test(clean)) return null;
  const yy = Number(clean.slice(0, 2));
  if (!Number.isInteger(yy)) return null;
  return yy >= 90 ? 1900 + yy : 2000 + yy;
}

export function computeStudentSemester(nim, semesterNama) {
  const tahunMasuk = getCohortYearFromNim(nim);
  if (tahunMasuk === null || typeof semesterNama !== 'string') return null;
  const m = semesterNama
    .trim()
    .toLowerCase()
    .match(/^(ganjil|genap)\s+(\d{4})(?:\s*\/\s*\d{4})?$/);
  if (!m) return null;
  const tahunAwal = Number(m[2]);
  const offset = m[1] === 'ganjil' ? 1 : 2;
  return (tahunAwal - tahunMasuk) * 2 + offset;
}

export function getIndonesianDayFromIso(isoDate) {
  if (!isValidIsoDate(isoDate)) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  return ID_WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] || '';
}

export function formatIsoDateId(isoDate) {
  if (!isValidIsoDate(isoDate)) return isoDate || '—';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const hari = ID_WEEKDAYS[dt.getUTCDay()] || '';
  const label = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
  return hari ? `${hari}, ${label}` : label;
}

export function formatShortDateId(isoDate) {
  if (!isValidIsoDate(isoDate)) return isoDate || '—';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function isVirtualRoom(room) {
  return typeof room === 'string' && VIRTUAL_ROOM_RE.test(room.trim());
}

export function formatJamRangeWib(jamMulai, jamSelesai) {
  if (!jamMulai || !jamSelesai) return '';
  return `${jamMulai.replace(':', '.')}–${jamSelesai.replace(':', '.')} WIB`;
}

export function isValidRole(role) {
  return VALID_ROLES.includes(role);
}

export function isValidTime24(value) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):([0-5]\d)$/.test(value);
}

export function isValidIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Ensure remote API relative path cannot escape host (prevents SSRF / token leakage)
 */
export function isSafeApiPath(path) {
  if (typeof path !== 'string') return false;
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return false;
  if (/(^|\/)\.\.(\/|[?#]|$)/.test(path) || /%(?:2e|2f|5c)/i.test(path)) return false;
  if (/[\u0000-\u001F\u007F]/.test(path)) return false;
  return true;
}

/**
 * Inspect bytes of a File/Blob to confirm authentic %PDF-1.x / %PDF-2.x signature
 */
export async function hasValidPdfSignature(blobOrFile) {
  if (!blobOrFile || typeof blobOrFile.slice !== 'function' || blobOrFile.size < 8) {
    return false;
  }
  const headerBuf = await blobOrFile.slice(0, 8).arrayBuffer();
  const headerText = new TextDecoder('ascii', { fatal: false }).decode(new Uint8Array(headerBuf));
  return /^%PDF-[12]\.\d/.test(headerText);
}

/**
 * Validate uploaded PDF File (extension, double-extension danger check, MIME, bounds, magic bytes)
 */
export async function validatePdfFile(file) {
  if (!file) return { valid: false, error: 'Berkas wajib diunggah.' };
  const safeName = sanitizeFilename(file.name);
  const sizeLabel = formatFileSize(file.size);

  if (file.size === 0) {
    return { name: safeName, size: '0 B', valid: false, error: 'File kosong.' };
  }
  if (file.size > MAX_PDF_BYTES) {
    return { name: safeName, size: sizeLabel, valid: false, error: 'Ukuran melebihi 5 MB.' };
  }

  const lower = safeName.toLowerCase();
  const hasPdfExt = lower.endsWith('.pdf');
  const hasDangerousDoubleExt =
    /\.(php\d?|phtml|x?html?|svgz?|m?js|cjs|exe|bat|cmd|sh|ps1|vbs|dll|msi|jar|py|rb|pl|jsp|aspx?)\.pdf$/i.test(
      lower
    );
  const hasPdfMime =
    !file.type || file.type === 'application/pdf' || file.type === 'application/octet-stream';

  if (!hasPdfExt || !hasPdfMime) {
    return { name: safeName, size: sizeLabel, valid: false, error: 'Format harus PDF.' };
  }
  if (hasDangerousDoubleExt) {
    return { name: safeName, size: sizeLabel, valid: false, error: 'Nama file mengandung ekstensi ganda berbahaya.' };
  }

  try {
    const validSig = await hasValidPdfSignature(file);
    if (!validSig) {
      return {
        name: safeName,
        size: sizeLabel,
        valid: false,
        error: 'Header file bukan PDF valid (%PDF-1.x / 2.x).',
      };
    }
  } catch {
    return { name: safeName, size: sizeLabel, valid: false, error: 'Gagal memverifikasi isi file.' };
  }

  return { name: safeName, size: sizeLabel, valid: true, error: '' };
}

/**
 * Neutralize OWASP CSV / Spreadsheet Formula Injection (=, +, -, @, |, tab, CR incl. leading whitespace)
 */
export function escapeCsvCell(raw) {
  const str = String(raw ?? '').replace(/[\r\n\u2028\u2029]+/g, ' ');
  const safe = /^[\s]*[=+\-@\t\r|]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * Download text/CSV file with UTF-8 BOM and deferred blob revocation (safe across Safari/Firefox/mobile)
 */
export function downloadCsvFile(filename, csvLines) {
  const safeName = sanitizeFilename(filename.endsWith('.csv') ? filename : `${filename}.csv`);
  const content = `\uFEFF${csvLines.join('\r\n')}`;
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Defense-in-depth RBAC capability matrix (NFR-01 / OWASP A01)
 */
export const ROLE_PERMISSIONS = {
  mahasiswa: ['pendaftaran:submit', 'wawancara:confirm', 'jadwal:select'],
  koordinator: ['master:manage', 'berkas:verify', 'nilai:manage', 'jadwal:select'],
  kepala: ['pengesahan:manage', 'honorarium:manage', 'audit:read'],
  admin: ['users:manage', 'audit:read'],
};

export function hasPermission(user, permission) {
  if (!user || !isValidRole(user.role)) return false;
  return Boolean(ROLE_PERMISSIONS[user.role]?.includes(permission));
}
