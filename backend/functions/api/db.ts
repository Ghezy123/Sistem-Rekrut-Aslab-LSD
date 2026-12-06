/**
 * RekrutAslab Supabase Admin Client, Error Mapper, & DTO Serializers
 * - Reads SUPABASE_SECRET_KEYS['default'] (2026 key model) with fallback to legacy SUPABASE_SERVICE_ROLE_KEY
 * - Maps snake_case 3NF PostgreSQL rows to exact camelCase JSON objects expected by React frontend
 * - Never exposes password_hash, password_salt, raw storage paths, or internal SQL errors
 */

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.95.0';
import { formatTimeWib, HttpError, isValidUuid, sanitizeText, type UserRole } from './security.ts';

export const STORAGE_BUCKET = 'berkas-pdf';

export const DEFAULT_APPROVAL = {
  status: 'Menunggu Pengesahan',
  tanggal: null as string | null,
  catatanRevisi: '',
  disahkanOleh: null as string | null,
};

export const DEFAULT_HONOR = {
  tarifPerJam: 50000,
  pertemuanPerSemester: 16,
};

export interface AuthUser {
  id: string;
  nimNip: string;
  nama: string;
  email: string;
  role: UserRole;
  status: 'Aktif' | 'Pending';
}

let cachedClient: SupabaseClient | null = null;

function resolveAdminKey(): string {
  const rawSecrets = Deno.env.get('SUPABASE_SECRET_KEYS');
  if (rawSecrets) {
    try {
      const parsed = JSON.parse(rawSecrets) as Record<string, unknown>;
      if (typeof parsed?.default === 'string' && parsed.default) {
        return parsed.default;
      }
      const first = Object.values(parsed).find((v) => typeof v === 'string' && v.length > 0);
      if (typeof first === 'string') return first;
    } catch {
      // Fallback below
    }
  }
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  throw new Error('Server misconfiguration: missing Supabase secret key.');
}

export function getAdminClient(): SupabaseClient {
  if (cachedClient) return cachedClient;
  const url = Deno.env.get('SUPABASE_URL');
  if (!url) throw new Error('Server misconfiguration: missing SUPABASE_URL.');
  cachedClient = createClient(url, resolveAdminKey(), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return cachedClient;
}

export function throwPgError(err: { code?: string; message?: string } | null): never {
  if (!err) throw new HttpError('Terjadi kesalahan pada server.', 500);
  const code = err.code || '';
  const msg = err.message || '';

  // Custom business rule errors raised explicitly by our PL/pgSQL RPCs / triggers
  if (code === 'P0001') throw new HttpError(msg, 422);
  if (code === 'P0002') throw new HttpError(msg, 404);
  if (code === '42501') throw new HttpError(msg || 'Akses ditolak untuk peran Anda.', 403);
  if (code === '23505') {
    if (msg.includes('sudah')) throw new HttpError(msg, 409);
    if (msg.includes('users_nim_nip') || msg.includes('users_email')) {
      throw new HttpError('NIM/NIP atau email sudah terdaftar.', 409);
    }
    if (msg.includes('periods_nama')) {
      throw new HttpError('Nama periode sudah ada.', 409);
    }
    if (msg.includes('periods_single_open')) {
      throw new HttpError('Hanya 1 periode yang dapat dibuka bersamaan.', 409);
    }
    if (msg.includes('classes_period_mk_kelas')) {
      throw new HttpError('Mata kuliah dan kelas tersebut sudah terdaftar pada periode ini.', 409);
    }
    if (msg.includes('applications_user_period')) {
      throw new HttpError('Anda sudah mendaftar pada periode ini.', 409);
    }
    throw new HttpError('Data duplikat terdeteksi.', 409);
  }
  if (code === '23503') {
    throw new HttpError('Data masih terhubung dengan entitas lain dan tidak dapat dihapus.', 409);
  }
  if (code === '22P02') {
    throw new HttpError('Format parameter atau ID tidak valid.', 400);
  }
  if (code === '23514') {
    throw new HttpError('Data melanggar batas validasi yang diizinkan.', 400);
  }

  console.error('[DB_ERROR]', code, msg);
  throw new HttpError('Terjadi kesalahan saat memproses data.', 500);
}

/* ---------------- RATE LIMITING ---------------- */
export async function enforceRateLimit(
  db: SupabaseClient,
  key: string,
  limit: number,
  windowSeconds: number,
  errorPrefix: string
): Promise<void> {
  const { data, error } = await db.rpc('check_rate_limit', {
    p_key: key,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) {
    console.error('[RATE_LIMIT_ERR]', error.message);
    return; // Fail-open only on transient DB hiccup
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (row && row.allowed === false) {
    const wait = Number(row.retry_after_seconds) || windowSeconds;
    throw new HttpError(`${errorPrefix} Coba ${wait} detik lagi.`, 429);
  }
}

/* ---------------- DTO MAPPERS ---------------- */
// deno-lint-ignore no-explicit-any
export function mapUser(row: any): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: row.id,
    nimNip: row.nim_nip,
    nama: row.nama,
    email: row.email,
    role: row.role,
    status: row.status === 'Pending' ? 'Pending' : 'Aktif',
  };
  if (row.pending_period_id) out.pendingPeriodId = row.pending_period_id;
  const periodObj = Array.isArray(row.pending_period) ? row.pending_period[0] : row.pending_period;
  if (periodObj?.nama) out.pendingPeriodNama = periodObj.nama;
  if (row.tanggal_daftar) out.tanggalDaftar = row.tanggal_daftar;
  return out;
}

// deno-lint-ignore no-explicit-any
export function mapPeriod(row: any, approvedSet?: Set<string>): Record<string, unknown> {
  const approvalRel = Array.isArray(row.period_approvals)
    ? row.period_approvals[0]
    : row.period_approvals;
  const isApproved = approvedSet
    ? approvedSet.has(row.id)
    : approvalRel?.status === 'Disahkan';

  return {
    id: row.id,
    nama: row.nama,
    label: row.label,
    tanggalMulai: String(row.tanggal_mulai || '').slice(0, 10),
    tanggalTutup: String(row.tanggal_tutup || '').slice(0, 10),
    tanggalTutupAwal: row.tanggal_tutup_awal
      ? String(row.tanggal_tutup_awal).slice(0, 10)
      : undefined,
    extendedCount: Number(row.extended_count) || 0,
    catatanPerpanjangan: row.catatan_perpanjangan || '',
    status: row.status,
    isApproved: Boolean(isApproved),
  };
}

// deno-lint-ignore no-explicit-any
export function mapClass(row: any): Record<string, unknown> {
  const rawAssistants = Array.isArray(row.class_assistants) ? [...row.class_assistants] : [];
  rawAssistants.sort((a, b) =>
    String(a?.assigned_at || '').localeCompare(String(b?.assigned_at || ''))
  );
  const asisten = rawAssistants
    // deno-lint-ignore no-explicit-any
    .map((ca: any) => {
      const u = Array.isArray(ca.users) ? ca.users[0] : ca.users;
      if (!u) return null;
      return {
        id: u.id,
        nim: u.nim_nip,
        nama: u.nama,
      };
    })
    .filter(Boolean);

  return {
    id: row.id,
    periodeId: row.periode_id,
    kodeMk: row.kode_mk || '',
    mataKuliah: row.mata_kuliah,
    kelas: row.kelas,
    hari: row.hari,
    jamMulai: row.jam_mulai,
    jamSelesai: row.jam_selesai,
    lokasi: row.lokasi,
    minAsisten: Number(row.min_asisten) || 6,
    asisten,
  };
}

// deno-lint-ignore no-explicit-any
export function mapApplication(row: any): Record<string, unknown> {
  const u = Array.isArray(row.users) ? row.users[0] : row.users;
  const p = Array.isArray(row.periods) ? row.periods[0] : row.periods;
  const rawSchedules = Array.isArray(row.student_schedules) ? row.student_schedules : [];

  return {
    id: row.id,
    userId: row.user_id,
    nim: u?.nim_nip || '',
    nama: u?.nama || '',
    email: u?.email || '',
    periodeId: row.periode_id,
    periodeNama: p?.nama || '',
    statusBerkas: row.status_berkas,
    catatanBerkas: row.catatan_berkas || '',
    cvFile: {
      id: `${row.id}-cv`,
      name: row.cv_file_name,
      size: row.cv_size_label,
      mime: 'application/pdf',
      uploadedAt: row.cv_uploaded_at,
    },
    transkripFile: {
      id: `${row.id}-transkrip`,
      name: row.transkrip_file_name,
      size: row.transkrip_size_label,
      mime: 'application/pdf',
      uploadedAt: row.transkrip_uploaded_at,
    },
    // deno-lint-ignore no-explicit-any
    jadwalKuliah: rawSchedules.map((s: any) => ({
      id: s.id,
      mataKuliah: s.mata_kuliah,
      hari: s.hari,
      jamMulai: s.jam_mulai,
      jamSelesai: s.jam_selesai,
    })),
    wawancara: row.wawancara ?? null,
    upgrading: row.upgrading ?? null,
    nilaiWawancara: row.nilai_wawancara === null || row.nilai_wawancara === undefined ? '' : Number(row.nilai_wawancara),
    nilaiLatihan: row.nilai_latihan === null || row.nilai_latihan === undefined ? '' : Number(row.nilai_latihan),
    nilaiTB: row.nilai_tb === null || row.nilai_tb === undefined ? '' : Number(row.nilai_tb),
    statusKelulusan: row.status_kelulusan || '',
    lastAnnouncedStatus: row.last_announced_status || '',
    diumumkan: Boolean(row.diumumkan),
    tanggalDaftar: row.tanggal_daftar,
  };
}

// deno-lint-ignore no-explicit-any
export function mapApproval(row: any): Record<string, unknown> {
  if (!row) return { ...DEFAULT_APPROVAL };
  return {
    status: row.status || 'Menunggu Pengesahan',
    tanggal: row.tanggal ?? null,
    catatanRevisi: row.catatan_revisi || '',
    disahkanOleh: row.disahkan_oleh ?? null,
  };
}

// deno-lint-ignore no-explicit-any
export function mapHonor(row: any): Record<string, unknown> {
  if (!row) return { ...DEFAULT_HONOR };
  return {
    tarifPerJam: Number(row.tarif_per_jam) || DEFAULT_HONOR.tarifPerJam,
    pertemuanPerSemester: Number(row.pertemuan_per_semester) || DEFAULT_HONOR.pertemuanPerSemester,
  };
}

// deno-lint-ignore no-explicit-any
export function mapAuditLog(row: any): Record<string, unknown> {
  return {
    id: row.id,
    timestamp: row.created_at,
    time: formatTimeWib(row.created_at),
    user: row.actor_name,
    role: row.actor_role,
    action: row.action,
    oldValue: row.old_value || '—',
    newValue: row.new_value || '—',
  };
}

/* ---------------- SHARED QUERIES ---------------- */
export const CLASS_SELECT = `
  id, periode_id, kode_mk, mata_kuliah, kelas, hari, jam_mulai, jam_selesai, lokasi, min_asisten, created_at,
  class_assistants (
    assigned_at,
    users ( id, nim_nip, nama )
  )
`;

export const APPLICATION_SELECT = `
  id, user_id, periode_id, status_berkas, catatan_berkas,
  cv_file_name, cv_size_label, cv_uploaded_at,
  transkrip_file_name, transkrip_size_label, transkrip_uploaded_at,
  wawancara, upgrading, nilai_wawancara, nilai_latihan, nilai_tb,
  status_kelulusan, last_announced_status, diumumkan, tanggal_daftar, created_at,
  users!inner ( id, nim_nip, nama, email, status ),
  periods ( id, nama ),
  student_schedules ( id, mata_kuliah, hari, jam_mulai, jam_selesai )
`;

export async function resolvePeriodId(
  db: SupabaseClient,
  requestedId: string | null | undefined,
  forceActiveOnly = false
): Promise<string | null> {
  if (!forceActiveOnly && requestedId && isValidUuid(requestedId)) {
    const { data } = await db
      .from('periods')
      .select('id')
      .eq('id', requestedId.trim())
      .maybeSingle();
    if (data?.id) return data.id;
  }

  const { data: openPeriod } = await db
    .from('periods')
    .select('id')
    .eq('status', 'Dibuka')
    .maybeSingle();
  if (openPeriod?.id) return openPeriod.id;

  const { data: latest } = await db
    .from('periods')
    .select('id')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return latest?.id ?? null;
}

export async function isPeriodApproved(db: SupabaseClient, periodeId: string): Promise<boolean> {
  const { data } = await db
    .from('period_approvals')
    .select('status')
    .eq('periode_id', periodeId)
    .maybeSingle();
  return data?.status === 'Disahkan';
}

export async function fetchPeriodById(db: SupabaseClient, id: string): Promise<Record<string, unknown>> {
  const { data, error } = await db
    .from('periods')
    .select('*, period_approvals ( status )')
    .eq('id', id)
    .single();
  if (error || !data) throwPgError(error);
  return mapPeriod(data);
}

export async function fetchClassById(db: SupabaseClient, id: string): Promise<Record<string, unknown>> {
  const { data, error } = await db
    .from('classes')
    .select(CLASS_SELECT)
    .eq('id', id)
    .single();
  if (error || !data) throwPgError(error);
  return mapClass(data);
}

export async function fetchApplicationById(
  db: SupabaseClient,
  id: string
): Promise<Record<string, unknown>> {
  const { data, error } = await db
    .from('applications')
    .select(APPLICATION_SELECT)
    .eq('id', id)
    .single();
  if (error || !data) throwPgError(error);
  return mapApplication(data);
}

export async function pushAudit(
  db: SupabaseClient,
  actor: { id?: string | null; nama: string; role: string },
  action: string,
  oldValue: string,
  newValue: string
): Promise<void> {
  const { error } = await db.from('audit_logs').insert({
    actor_user_id: actor.id ?? null,
    actor_name: sanitizeText(actor.nama || 'Sistem', 80) || 'Sistem',
    actor_role: sanitizeText(actor.role || 'system', 24) || 'system',
    action: sanitizeText(action, 80),
    old_value: sanitizeText(oldValue || '—', 200) || '—',
    new_value: sanitizeText(newValue || '—', 200) || '—',
  });
  if (error) console.error('[AUDIT_ERR]', error.message);
}

export async function pushNotification(
  db: SupabaseClient,
  targetUserId: string | null,
  targetRole: UserRole | null,
  title: string,
  message: string
): Promise<void> {
  const { error } = await db.from('notifications').insert({
    target_user_id: targetUserId,
    target_role: targetRole,
    title: sanitizeText(title, 80),
    message: sanitizeText(message, 200),
  });
  if (error) console.error('[NOTIF_ERR]', error.message);
}

export async function removeStoragePaths(db: SupabaseClient, paths: string[]): Promise<void> {
  const clean = paths.filter((p) => typeof p === 'string' && p.length > 0);
  if (clean.length === 0) return;
  const { error } = await db.storage.from(STORAGE_BUCKET).remove(clean);
  if (error) console.error('[STORAGE_CLEANUP_ERR]', error.message);
}
