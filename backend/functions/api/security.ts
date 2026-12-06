/**
 * RekrutAslab Backend Security, Crypto, Validation, & CORS Utilities
 * - RFC 7914 PBKDF2-HMAC-SHA256 (100,000 iterations, 16-byte CSPRNG salt, constant-time verify)
 * - 256-bit CSPRNG opaque bearer tokens stored as SHA-256 hex digests (server-side revocable)
 * - PDF magic-byte inspection (%PDF-1.x / %PDF-2.x), double-extension blocking, 5 MB strict cap
 * - Strict CORS echoing allowlisted origins for credentials: 'include' compatibility
 */

export const MAX_PDF_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_JSON_BYTES = 512 * 1024; // 512 KB
export const MAX_MULTIPART_BYTES = 12 * 1024 * 1024; // 12 MB (2 x 5 MB PDFs + form metadata)
export const PBKDF2_ITERATIONS = 100_000;
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export const VALID_ROLES = ['mahasiswa', 'koordinator', 'kepala', 'admin'] as const;
export type UserRole = (typeof VALID_ROLES)[number];

export const VALID_DAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'] as const;
export const VALID_DOC_TYPES = ['cv', 'transkrip'] as const;
export const ALLOWED_BERKAS_STATUS = ['Menunggu Verifikasi', 'Terverifikasi', 'Tidak Lolos'] as const;
export const ALLOWED_KELULUSAN = ['', 'Lulus', 'Tidak Lulus'] as const;
export const ALLOWED_PERIOD_STATUS = ['Dibuka', 'Ditutup'] as const;
export const ALLOWED_KONFIRMASI = ['Hadir', 'Reschedule'] as const;
export const ALLOWED_GRADE_FIELDS = [
  'nilaiWawancara',
  'nilaiLatihan',
  'nilaiTB',
  'statusKelulusan',
] as const;

const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DANGEROUS_DOUBLE_EXT_RE =
  /\.(php|phtml|html?|svg|js|mjs|exe|bat|cmd|sh|ps1|jsp|asp|aspx)\.pdf$/i;

// Constant-time dummy hash for non-existent accounts (mitigates timing-based account enumeration)
const DUMMY_SALT = '00112233445566778899aabbccddeeff';
const DUMMY_HASH =
  'pbkdf2_sha256$100000$0000000000000000000000000000000000000000000000000000000000000000';

const encoder = new TextEncoder();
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
 * RFC 7914 PBKDF2-HMAC-SHA256 password hash: `pbkdf2_sha256$<iterations>$<64-char-hex>`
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

export function sanitizeText(value: unknown, maxLength = 120): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function sanitizeFilename(name: unknown): string {
  if (typeof name !== 'string' || !name.trim()) return 'dokumen.pdf';
  const stripped = name
    .replace(/[\u0000-\u001F\u007F\u202A-\u202E]/g, '')
    .split(/[\\/]/)
    .pop();
  let safe = (stripped || 'dokumen.pdf')
    .replace(/[^\w.\-\s()]/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^[.\s]+/, '')
    .trim();
  if (!safe || safe === '.pdf') safe = 'dokumen.pdf';
  if (WINDOWS_RESERVED_RE.test(safe)) safe = `file_${safe}`;
  if (safe.length > 80) {
    const ext = safe.toLowerCase().endsWith('.pdf') ? '.pdf' : '';
    safe = `${safe.slice(0, 80 - ext.length)}${ext}`;
  }
  return safe;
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
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean);
}

export function isValidNimNip(code: unknown): code is string {
  return typeof code === 'string' && /^[A-Za-z0-9]{4,24}$/.test(code.trim());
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

  return {
    bytes,
    name: safeName,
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
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new HttpError('Minimal 1 jadwal kuliah wajib diisi.', 400);
  }
  if (parsed.length > 30) {
    throw new HttpError('Maksimal 30 baris jadwal kuliah.', 400);
  }

  const clean: CleanScheduleItem[] = parsed.map((row, idx) => {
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

export function getClientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const cf = req.headers.get('cf-connecting-ip')?.trim();
  if (cf) return cf.slice(0, 64);
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp.slice(0, 64);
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
  // Support explicit wildcard subdomains such as `https://*.vercel.app`
  if (clean.includes('*.')) {
    try {
      const reqUrl = new URL(origin);
      const [proto, hostPattern] = clean.split('://');
      if (!proto || !hostPattern || reqUrl.protocol !== `${proto}:`) return false;
      const suffix = hostPattern.replace(/^\*/, '');
      return reqUrl.hostname.endsWith(suffix) && reqUrl.hostname.length > suffix.length;
    } catch {
      return false;
    }
  }
  return false;
}

export function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return true; // Non-browser request (curl/health probe)
  const normalized = origin.trim().replace(/\/+$/, '');
  if (LOCAL_ORIGIN_RE.test(normalized)) return true;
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
    'Cache-Control': 'private, no-store',
    Vary: 'Origin',
    ...extra,
  });

  if (origin && isAllowedOrigin(origin)) {
    h.set('Access-Control-Allow-Origin', origin);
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

  constructor(message: string, status = 400, details: unknown = null) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.details = details;
  }
}

export async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  const contentLength = Number(req.headers.get('content-length') || '0');
  if (contentLength > MAX_JSON_BYTES) {
    throw new HttpError('Payload terlalu besar.', 413);
  }
  const text = await req.text();
  if (!text.trim()) return {};
  if (text.length > MAX_JSON_BYTES) {
    throw new HttpError('Payload terlalu besar.', 413);
  }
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
