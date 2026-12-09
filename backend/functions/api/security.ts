/**
 * RekrutAslab Backend Security, Crypto, Validation, & CORS Utilities
 * - RFC 8018 PBKDF2-HMAC-SHA256 (100,000 iterations, 16-byte CSPRNG salt, constant-time verify)
 * - 256-bit CSPRNG opaque bearer tokens stored as SHA-256 hex digests (server-side revocable)
 * - Bounded stream body reader (prevents chunked-transfer memory exhaustion DoS)
 * - PDF magic-byte (%PDF-1.x / %PDF-2.x) + trailing %%EOF check, double-ext blocking, 5 MB cap
 * - Trusted Cloudflare/proxy client IP extraction (anti X-Forwarded-For spoofing)
 * - Strict CORS echoing normalized allowlisted origins for credentials: 'include'
 */

export const MAX_PDF_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_AVATAR_MULTIPART_BYTES = 3 * 1024 * 1024; // 3 MB (2 MB avatar + multipart overhead)
export const MAX_JSON_BYTES = 512 * 1024; // 512 KB
export const MAX_MULTIPART_BYTES = 12 * 1024 * 1024; // 12 MB (2 x 5 MB PDFs + form metadata)
export const PBKDF2_ITERATIONS = 100_000;
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export const VALID_ROLES = ['mahasiswa', 'koordinator', 'kepala', 'admin'] as const;
export type UserRole = (typeof VALID_ROLES)[number];

export const VALID_DAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'] as const;
export const ID_WEEKDAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'] as const;
export const VALID_DOC_TYPES = ['cv', 'transkrip'] as const;
export const ALLOWED_BERKAS_STATUS_INPUT = ['Terverifikasi', 'Tidak Lolos'] as const;
export const ALLOWED_KELULUSAN = ['', 'Lulus', 'Tidak Lulus'] as const;
export const ALLOWED_PERIOD_STATUS = ['Dibuka', 'Ditutup'] as const;
export const ALLOWED_KONFIRMASI = ['Hadir', 'Reschedule'] as const;
export const ALLOWED_GRADE_FIELDS = [
  'nilaiWawancara',
  'nilaiLatihan',
  'nilaiTB',
  'statusKelulusan',
] as const;

const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\s*\.|\s*$)/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DANGEROUS_DOUBLE_EXT_RE =
  /\.(php\d?|phtml|x?html?|svgz?|m?js|cjs|exe|bat|cmd|sh|ps1|vbs|dll|msi|jar|py|rb|pl|jsp|aspx?)\.pdf$/i;
const DANGEROUS_IMAGE_EXT_RE =
  /\.(php\d?|phtml|x?html?|svgz?|m?js|cjs|exe|bat|cmd|sh|ps1|vbs|dll|msi|jar|py|rb|pl|jsp|aspx?)(\.(jpe?g|png|webp))?$/i;
const ALLOWED_AVATAR_UPLOAD_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/octet-stream',
]);
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const IPV6_RE = /^[0-9a-f:]{2,45}$/i;
const HUMAN_NAME_RE = /^(?=(?:.*[\p{L}]){2,})[\p{L}\s.,'-]{2,80}$/u;
const UNAND_NIM_RE = /^\d{10}$/;
const VIRTUAL_ROOM_RE =
  /\b(online|zoom|google\s*meet|gmeet|discord|ms\s*teams|teams|daring|virtual|meet\.google)\b/i;

// Constant-time dummy hash for non-existent accounts (mitigates timing-based enumeration)
const DUMMY_SALT = '00112233445566778899aabbccddeeff';
const DUMMY_HASH =
  'pbkdf2_sha256$100000$0000000000000000000000000000000000000000000000000000000000000000';

const encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
const asciiDecoder = new TextDecoder('ascii', { fatal: false });

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function constantTimeEqual(a: string, b: string): boolean {
  const lenA = a.length;
  const lenB = b.length;
  const maxLen = Math.max(lenA, lenB);
  let diff = lenA ^ lenB;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export function generateSaltHex(byteLength = 16): string {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

export function generateSessionToken(): string {
  const buf = new Uint8Array(32);
  crypto.getRandomValues(buf);
  return bytesToBase64Url(buf);
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return bytesToHex(new Uint8Array(digest));
}

/**
 * RFC 8018 PBKDF2-HMAC-SHA256 password hash: `pbkdf2_sha256$<iterations>$<64-char-hex>`
 */
export async function hashPasswordPbkdf2(
  password: string,
  saltHex: string,
  iterations = PBKDF2_ITERATIONS
): Promise<string> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: encoder.encode(saltHex),
      iterations,
    },
    baseKey,
    256
  );
  return `pbkdf2_sha256$${iterations}$${bytesToHex(new Uint8Array(derived))}`;
}

export async function verifyPasswordPbkdf2(
  password: string,
  storedHash: string,
  saltHex: string
): Promise<boolean> {
  if (!password || !storedHash || !saltHex) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2_sha256') return false;
  const iters = Number(parts[1]);
  if (!Number.isInteger(iters) || iters < 10_000 || iters > 600_000) return false;
  const computed = await hashPasswordPbkdf2(password, saltHex, iters);
  return constantTimeEqual(computed, storedHash);
}

export async function dummyPasswordVerify(password: string): Promise<void> {
  await verifyPasswordPbkdf2(password || 'dummy-check', DUMMY_HASH, DUMMY_SALT);
}

export function validatePasswordStrength(password: unknown): string {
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

function stripLoneSurrogates(input: string): string {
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

/**
 * Strip control/BiDi/angle-bracket chars & unpaired UTF-16 surrogates; slice by Unicode code points
 * so 4-byte emoji truncation never triggers PostgreSQL SQLSTATE 22P05.
 */
export function sanitizeText(value: unknown, maxLength = 120): string {
  if (typeof value !== 'string') return '';
  const cleaned = stripLoneSurrogates(value)
    .replace(/[\u0000-\u001F\u007F-\u009F\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const codePoints = Array.from(cleaned);
  return codePoints.length > maxLength ? codePoints.slice(0, maxLength).join('').trim() : cleaned;
}

/**
 * ASCII-safe filename sanitizer (avoids macOS \u202F / \u3000 non-Latin1 ByteString TypeError in Headers).
 */
export function sanitizeFilename(name: unknown): string {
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

export function toHeaderSafeFilename(name: string): string {
  return sanitizeFilename(name).replace(/[^\x20-\x7E]/g, '_').replace(/["\\;]/g, '_');
}

export function formatFileSize(bytes: number): string {
  const num = Number(bytes) || 0;
  if (num <= 0) return '0 B';
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${Math.max(1, Math.round(num / 1024))} KB`;
  return `${(num / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
}

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

export function isValidEmail(email: unknown): email is string {
  if (typeof email !== 'string') return false;
  const clean = email.trim();
  if (clean.length > 100) return false;
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(clean);
}

export function isValidNimNip(code: unknown): code is string {
  return typeof code === 'string' && /^[A-Za-z0-9]{4,24}$/.test(code.trim());
}

export function isValidHumanName(name: unknown): name is string {
  if (typeof name !== 'string') return false;
  const clean = name.trim();
  if (clean.length < 2 || clean.length > 80) return false;
  return HUMAN_NAME_RE.test(clean);
}

export function isValidUnandNim(nim: unknown): nim is string {
  return typeof nim === 'string' && UNAND_NIM_RE.test(nim.trim());
}

export function isValidUnandStudentEmail(email: unknown): email is string {
  return isValidEmail(email) && email.trim().toLowerCase().endsWith('@student.unand.ac.id');
}

export function validateIdentityByRole(
  role: UserRole,
  nimNip: string,
  nama: string,
  rawEmail: string,
  cleanEmail: string,
  opts: { allowLegacyNim?: boolean; allowLegacyEmail?: boolean } = {}
): string {
  if (!isValidHumanName(nama)) {
    return 'Nama lengkap minimal 2 huruf dan hanya boleh berisi huruf, spasi, titik, koma, tanda kutip, atau strip.';
  }
  if (role === 'mahasiswa') {
    if (opts.allowLegacyNim ? !isValidNimNip(nimNip) : !isValidUnandNim(nimNip)) {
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
  if (!isValidNimNip(nimNip)) {
    return 'NIM/NIP harus 4–24 karakter alfanumerik.';
  }
  if (!isValidEmail(rawEmail) || !isValidEmail(cleanEmail) || rawEmail.toLowerCase() !== cleanEmail) {
    return 'Format email tidak valid.';
  }
  return '';
}

export function getTodayIsoWib(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

export function getNowWibParts(now = new Date()): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  const rawH = parts.find((p) => p.type === 'hour')?.value || '00';
  const h = rawH === '24' ? '00' : rawH.padStart(2, '0');
  const min = (parts.find((p) => p.type === 'minute')?.value || '00').padStart(2, '0');
  return { date: `${y}-${m}-${d}`, time: `${h}:${min}` };
}

export function getSessionTimeState(
  tanggal: string | null,
  jamMulai: string,
  jamSelesai: string,
  isCompleted: boolean,
  now = new Date()
): {
  hasStarted: boolean;
  hasEnded: boolean;
  sessionStatus: 'Terjadwal' | 'Berlangsung' | 'Menunggu Konfirmasi' | 'Selesai';
} {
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

export function getCohortYearFromNim(nim: unknown): number | null {
  if (typeof nim !== 'string') return null;
  const clean = nim.trim();
  if (!UNAND_NIM_RE.test(clean)) return null;
  const yy = Number(clean.slice(0, 2));
  if (!Number.isInteger(yy)) return null;
  return yy >= 90 ? 1900 + yy : 2000 + yy;
}

export function computeStudentSemester(nim: unknown, semesterNama: unknown): number | null {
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

export function getIndonesianDayFromIso(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dayIdx = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return ID_WEEKDAYS[dayIdx] || '';
}

export function isVirtualRoom(room: string): boolean {
  if (typeof room !== 'string') return false;
  return VIRTUAL_ROOM_RE.test(room.trim());
}

export function normalizeRoomKey(room: string): string {
  return sanitizeText(room, 60).toLowerCase().replace(/\s+/g, ' ');
}

export function formatJamRangeWib(jamMulai: string, jamSelesai: string): string {
  return `${jamMulai.replace(':', '.')}–${jamSelesai.replace(':', '.')} WIB`;
}

export function isValidRole(role: unknown): role is UserRole {
  return typeof role === 'string' && (VALID_ROLES as readonly string[]).includes(role);
}

export function isValidDay(day: unknown): boolean {
  return typeof day === 'string' && (VALID_DAYS as readonly string[]).includes(day);
}

export function isValidTime24(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):([0-5]\d)$/.test(value);
}

export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Strict integer parser rejecting booleans, arrays, hex strings, floats, and whitespace-only strings.
 */
export function parseStrictInt(
  value: unknown,
  min: number,
  max: number,
  errorMessage: string
): number {
  let num: number;
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) throw new HttpError(errorMessage, 400);
    num = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^-?\d+$/.test(trimmed)) throw new HttpError(errorMessage, 400);
    num = Number(trimmed);
    if (!Number.isSafeInteger(num)) throw new HttpError(errorMessage, 400);
  } else {
    throw new HttpError(errorMessage, 400);
  }
  if (num < min || num > max) throw new HttpError(errorMessage, 400);
  return num;
}

export function timeToMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

export function isTimeOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function hasValidPdfBytes(bytes: Uint8Array): boolean {
  if (!bytes || bytes.byteLength < 8) return false;
  const header = asciiDecoder.decode(bytes.subarray(0, 8));
  return /^%PDF-[12]\.\d/.test(header);
}

export function hasPdfEofMarker(bytes: Uint8Array): boolean {
  if (!bytes || bytes.byteLength < 14) return false;
  const tailStart = Math.max(0, bytes.byteLength - 2048);
  const tail = asciiDecoder.decode(bytes.subarray(tailStart));
  return tail.includes('%%EOF');
}

export interface ValidatedPdf {
  bytes: Uint8Array;
  name: string;
  sizeBytes: number;
  sizeLabel: string;
}

export async function validateUploadedPdf(
  entry: FormDataEntryValue | null,
  label: string
): Promise<ValidatedPdf> {
  if (!(entry instanceof File)) {
    throw new HttpError(`${label}: Berkas PDF wajib diunggah.`, 400);
  }
  const safeName = sanitizeFilename(entry.name);
  if (entry.size <= 0) {
    throw new HttpError(`${label}: File kosong.`, 400);
  }
  if (entry.size > MAX_PDF_BYTES) {
    throw new HttpError(`${label}: Ukuran melebihi 5 MB.`, 400);
  }
  const lower = safeName.toLowerCase();
  if (!lower.endsWith('.pdf')) {
    throw new HttpError(`${label}: Format harus PDF.`, 400);
  }
  if (DANGEROUS_DOUBLE_EXT_RE.test(lower)) {
    throw new HttpError(`${label}: Nama file mengandung ekstensi ganda berbahaya.`, 400);
  }
  if (entry.type && entry.type !== 'application/pdf' && entry.type !== 'application/octet-stream') {
    throw new HttpError(`${label}: Format harus PDF.`, 400);
  }

  const bytes = new Uint8Array(await entry.arrayBuffer());
  if (bytes.byteLength <= 0 || bytes.byteLength > MAX_PDF_BYTES) {
    throw new HttpError(`${label}: Ukuran melebihi 5 MB.`, 400);
  }
  if (!hasValidPdfBytes(bytes)) {
    throw new HttpError(`${label}: Header file bukan PDF valid (%PDF-1.x / 2.x).`, 400);
  }
  if (!hasPdfEofMarker(bytes)) {
    throw new HttpError(`${label}: Struktur file PDF tidak lengkap atau rusak.`, 400);
  }

  return {
    bytes,
    name: safeName,
    sizeBytes: bytes.byteLength,
    sizeLabel: formatFileSize(bytes.byteLength),
  };
}

export interface DetectedImageFormat {
  ext: 'jpg' | 'png' | 'webp';
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
}

export function detectImageFormat(bytes: Uint8Array): DetectedImageFormat | null {
  if (!bytes || bytes.byteLength < 3) return null;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  // WebP: RIFF .... WEBP
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

export interface ValidatedAvatar {
  bytes: Uint8Array;
  ext: 'jpg' | 'png' | 'webp';
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  sizeLabel: string;
}

export async function validateUploadedAvatar(
  entry: FormDataEntryValue | null
): Promise<ValidatedAvatar> {
  if (!(entry instanceof File)) {
    throw new HttpError('File foto profil wajib diunggah.', 400);
  }
  if (entry.size <= 0) {
    throw new HttpError('File foto profil kosong.', 400);
  }
  if (entry.size > MAX_AVATAR_BYTES) {
    throw new HttpError('Ukuran foto profil melebihi batas 2 MB.', 400);
  }

  const rawName = (entry.name || 'avatar.webp').trim();
  const safeLower = sanitizeFilename(rawName).toLowerCase();
  if (DANGEROUS_IMAGE_EXT_RE.test(safeLower)) {
    throw new HttpError('Nama atau format file foto profil tidak diizinkan.', 400);
  }

  const clientMime = (entry.type || '').trim().toLowerCase();
  if (clientMime && !ALLOWED_AVATAR_UPLOAD_MIMES.has(clientMime)) {
    throw new HttpError('Format foto profil harus JPG, PNG, atau WebP.', 400);
  }

  const bytes = new Uint8Array(await entry.arrayBuffer());
  if (bytes.byteLength <= 0 || bytes.byteLength > MAX_AVATAR_BYTES) {
    throw new HttpError('Ukuran foto profil melebihi batas 2 MB.', 400);
  }

  const detected = detectImageFormat(bytes);
  if (!detected) {
    throw new HttpError('File bukan gambar JPG, PNG, atau WebP yang valid.', 400);
  }

  return {
    bytes,
    ext: detected.ext,
    mime: detected.mime,
    sizeBytes: bytes.byteLength,
    sizeLabel: formatFileSize(bytes.byteLength),
  };
}

export interface CleanScheduleItem {
  mataKuliah: string;
  hari: string;
  jamMulai: string;
  jamSelesai: string;
}

export function parseScheduleArray(
  input: unknown,
  opts: { allowEmpty?: boolean } = {}
): CleanScheduleItem[] {
  if (!Array.isArray(input)) {
    throw new HttpError('Format jadwal kuliah tidak valid.', 400);
  }
  if (!opts.allowEmpty && input.length === 0) {
    throw new HttpError('Minimal 1 jadwal kuliah wajib diisi.', 400);
  }
  if (input.length > 30) {
    throw new HttpError('Maksimal 30 baris jadwal kuliah.', 400);
  }

  const clean: CleanScheduleItem[] = input.map((row, idx) => {
    const obj = row && typeof row === 'object' ? (row as Record<string, unknown>) : {};
    const mk = sanitizeText(obj.mataKuliah, 80);
    if (!mk) throw new HttpError(`Mata kuliah baris ${idx + 1} belum diisi.`, 400);
    if (!isValidDay(obj.hari)) throw new HttpError(`Hari baris ${idx + 1} tidak valid.`, 400);
    if (!isValidTime24(obj.jamMulai) || !isValidTime24(obj.jamSelesai)) {
      throw new HttpError(`Format jam baris ${idx + 1} tidak valid.`, 400);
    }
    if (timeToMinutes(obj.jamMulai) >= timeToMinutes(obj.jamSelesai)) {
      throw new HttpError(`Jam selesai baris ${idx + 1} harus setelah jam mulai.`, 400);
    }
    return {
      mataKuliah: mk,
      hari: obj.hari as string,
      jamMulai: obj.jamMulai,
      jamSelesai: obj.jamSelesai,
    };
  });

  for (let i = 0; i < clean.length; i += 1) {
    for (let j = i + 1; j < clean.length; j += 1) {
      const a = clean[i];
      const b = clean[j];
      if (a.hari === b.hari && isTimeOverlap(a.jamMulai, a.jamSelesai, b.jamMulai, b.jamSelesai)) {
        throw new HttpError(`"${a.mataKuliah}" bentrok dengan "${b.mataKuliah}" (${a.hari}).`, 400);
      }
    }
  }
  return clean;
}

export function parseAndValidateSchedules(raw: FormDataEntryValue | null): CleanScheduleItem[] {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new HttpError('Minimal 1 jadwal kuliah wajib diisi.', 400);
  }
  if (raw.length > 64_000) {
    throw new HttpError('Data jadwal kuliah terlalu besar.', 400);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError('Format jadwal kuliah tidak valid.', 400);
  }
  return parseScheduleArray(parsed, { allowEmpty: false });
}

export function formatDateId(date = new Date()): string {
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  }).format(date);
}

export function formatTimeWib(isoOrDate: string | Date): string {
  const dt = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  }).format(dt);
}

function isPlausibleIp(candidate: string): boolean {
  if (!candidate || candidate.length > 45) return false;
  if (IPV4_RE.test(candidate)) {
    return candidate.split('.').every((oct) => {
      const n = Number(oct);
      return n >= 0 && n <= 255;
    });
  }
  return candidate.includes(':') && IPV6_RE.test(candidate);
}

/**
 * Trust Cloudflare's authoritative `cf-connecting-ip` first (Supabase Edge gateway)
 * instead of client-spoofable leftmost `x-forwarded-for`.
 */
export function getClientIp(req: Request): string {
  const cf = (req.headers.get('cf-connecting-ip') || '').trim();
  if (isPlausibleIp(cf)) return cf;

  const realIp = (req.headers.get('x-real-ip') || '').trim();
  if (isPlausibleIp(realIp)) return realIp;

  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const hops = xff.split(',').map((h) => h.trim()).filter(Boolean);
    for (let i = hops.length - 1; i >= 0; i -= 1) {
      if (isPlausibleIp(hops[i])) return hops[i];
    }
  }
  return 'unknown';
}

const LOCAL_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/i;
const DEFAULT_ALLOWED_ORIGINS = [
  'https://sistem-rekrut-aslab-lsd.vercel.app',
  'https://frontend-two-ochre-57.vercel.app',
];

function matchesConfiguredOrigin(origin: string, pattern: string): boolean {
  const clean = pattern.trim().replace(/\/+$/, '');
  if (!clean) return false;
  if (clean === origin) return true;
  if (clean.includes('*.')) {
    try {
      const reqUrl = new URL(origin);
      const [proto, hostPortPattern] = clean.split('://');
      if (!proto || !hostPortPattern || reqUrl.protocol !== `${proto}:`) return false;
      const [hostPattern, expectedPort = ''] = hostPortPattern.split(':');
      if (reqUrl.port !== expectedPort) return false;
      const suffix = hostPattern.replace(/^\*/, '');
      return reqUrl.hostname.endsWith(suffix) && reqUrl.hostname.length > suffix.length;
    } catch {
      return false;
    }
  }
  return false;
}

export function normalizeOrigin(origin: string | null): string {
  if (!origin) return '';
  return origin.trim().replace(/\/+$/, '');
}

export function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return true;
  const normalized = normalizeOrigin(origin);
  if (Deno.env.get('DISABLE_LOCAL_ORIGINS') !== 'true' && LOCAL_ORIGIN_RE.test(normalized)) {
    return true;
  }
  if (DEFAULT_ALLOWED_ORIGINS.includes(normalized)) return true;

  const configured = Deno.env.get('ALLOWED_ORIGINS') ?? '';
  if (!configured.trim()) return false;
  return configured
    .split(',')
    .some((entry: string) => matchesConfiguredOrigin(normalized, entry));
}

export function buildCorsAndSecurityHeaders(
  origin: string | null,
  extra: Record<string, string> = {}
): Headers {
  const h = new Headers({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Permitted-Cross-Domain-Policies': 'none',
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
    'Cache-Control': 'private, no-store',
    Vary: 'Origin',
    ...extra,
  });

  const normalized = normalizeOrigin(origin);
  if (normalized && isAllowedOrigin(normalized)) {
    h.set('Access-Control-Allow-Origin', normalized);
    h.set('Access-Control-Allow-Credentials', 'true');
    h.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    h.set(
      'Access-Control-Allow-Headers',
      'authorization, x-client-info, apikey, content-type, x-requested-with, accept'
    );
    h.set('Access-Control-Max-Age', '86400');
  }
  return h;
}

export class HttpError extends Error {
  status: number;
  details: unknown;
  retryAfter?: number;
  code?: string;

  constructor(
    message: string,
    status = 400,
    details: unknown = null,
    retryAfter?: number,
    code?: string
  ) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.details = details;
    this.retryAfter = retryAfter;
    this.code = code;
  }
}

/**
 * Stream-bounded request body reader (prevents chunked/missing Content-Length OOM DoS).
 */
export async function readBoundedBytes(
  req: Request,
  maxBytes: number,
  tooLargeMsg = 'Payload terlalu besar.'
): Promise<Uint8Array> {
  const rawCl = req.headers.get('content-length');
  if (rawCl !== null) {
    if (!/^\d+$/.test(rawCl.trim())) {
      throw new HttpError('Header Content-Length tidak valid.', 400);
    }
    const cl = Number(rawCl.trim());
    if (!Number.isSafeInteger(cl) || cl > maxBytes) {
      throw new HttpError(tooLargeMsg, 413);
    }
  }
  if (!req.body) return new Uint8Array(0);

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // Ignore cancel error
        }
        throw new HttpError(tooLargeMsg, 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  const bytes = await readBoundedBytes(req, MAX_JSON_BYTES, 'Payload terlalu besar.');
  if (bytes.byteLength === 0) return {};
  const text = utf8Decoder.decode(bytes);
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new HttpError('Body JSON harus berupa objek.', 400);
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError('Format JSON tidak valid.', 400);
  }
}

export const MAX_PRAKTIKUM_DOC_BYTES = 20 * 1024 * 1024;
export const MAX_PRAKTIKUM_DOC_MULTIPART_BYTES = 21 * 1024 * 1024;
export const MAX_OCR_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_OCR_MULTIPART_BYTES = 11 * 1024 * 1024;

export function normalizeCourseKey(kodeMk: unknown, mataKuliah: unknown): string {
  const kode = sanitizeText(kodeMk || '', 24).toLowerCase().replace(/\s+/g, ' ');
  const mk = sanitizeText(mataKuliah || '', 80).toLowerCase().replace(/\s+/g, ' ');
  return `${kode}::${mk}`;
}

export function validateApplicantNimSemester(
  nim: string,
  periodNama: unknown,
  periodStartDate: unknown
): string {
  const tahunMasuk = getCohortYearFromNim(nim);
  if (tahunMasuk === null) return '';

  let sem = computeStudentSemester(nim, periodNama);
  if (sem === null && typeof periodStartDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(periodStartDate)) {
    const yr = Number(periodStartDate.slice(0, 4));
    const mo = Number(periodStartDate.slice(5, 7));
    const tahunAwal = mo >= 8 ? yr : yr - 1;
    const offset = mo >= 8 || mo === 1 ? 1 : 2;
    sem = (tahunAwal - tahunMasuk) * 2 + offset;
  }

  if (sem !== null && (sem < 3 || sem > 5)) {
    return `Pendaftaran hanya dibuka untuk mahasiswa semester 3 hingga 5 (NIM Anda terdeteksi semester ${sem}).`;
  }
  return '';
}

export function validatePraktikumDocFile(
  fileName: string,
  bytes: Uint8Array
): { ok: true; ext: string; mime: string } | { ok: false; error: string } {
  if (!bytes || bytes.byteLength === 0) {
    return { ok: false, error: 'File dokumen kosong.' };
  }
  if (bytes.byteLength > MAX_PRAKTIKUM_DOC_BYTES) {
    return { ok: false, error: 'Ukuran dokumen melebihi batas maksimum 20 MB.' };
  }
  const cleanName = sanitizeText(fileName || 'dokumen', 160);
  if (DANGEROUS_DOUBLE_EXT_RE.test(cleanName)) {
    return { ok: false, error: 'Nama file mengandung ekstensi berbahaya.' };
  }
  const lower = cleanName.toLowerCase();

  // PDF: %PDF-1.x / 2.x + %%EOF
  if (lower.endsWith('.pdf')) {
    if (!hasValidPdfBytes(bytes)) {
      return { ok: false, error: 'Isi file bukan dokumen PDF yang valid.' };
    }
    return { ok: true, ext: 'pdf', mime: 'application/pdf' };
  }

  // DOCX / ZIP: PK\x03\x04
  const isPkZip =
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04;

  if (lower.endsWith('.docx')) {
    if (!isPkZip) {
      return { ok: false, error: 'Isi file bukan dokumen Word (.docx) yang valid.' };
    }
    return {
      ok: true,
      ext: 'docx',
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
  }
  if (lower.endsWith('.zip')) {
    if (!isPkZip) {
      return { ok: false, error: 'Isi file bukan arsip ZIP yang valid.' };
    }
    return { ok: true, ext: 'zip', mime: 'application/zip' };
  }

  // Legacy Word .doc: OLE2 compound header D0 CF 11 E0 A1 B1 1A E1
  if (lower.endsWith('.doc')) {
    const isOle2 =
      bytes.length >= 8 &&
      bytes[0] === 0xd0 &&
      bytes[1] === 0xcf &&
      bytes[2] === 0x11 &&
      bytes[3] === 0xe0 &&
      bytes[4] === 0xa1 &&
      bytes[5] === 0xb1 &&
      bytes[6] === 0x1a &&
      bytes[7] === 0xe1;
    if (!isOle2) {
      return { ok: false, error: 'Isi file bukan dokumen Word (.doc) yang valid.' };
    }
    return { ok: true, ext: 'doc', mime: 'application/msword' };
  }

  return { ok: false, error: 'Format file harus PDF, Word (.doc/.docx), atau ZIP.' };
}

