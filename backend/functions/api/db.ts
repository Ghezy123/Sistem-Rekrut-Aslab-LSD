/**
 * RekrutAslab Supabase Admin Client, Error Mapper, & DTO Serializers
 * - Reads SUPABASE_SECRET_KEYS['default'] (2026 key model) with fallback to legacy SUPABASE_SERVICE_ROLE_KEY
 * - Maps snake_case 3NF PostgreSQL rows to exact camelCase JSON objects expected by React frontend
 * - Masks unannounced draft grades & statusKelulusan on student-facing responses (OWASP API3)
 * - Fail-closed error handling on approval checks & explicit periodeId lookups
 */

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.95.0';
import {
  formatJamRangeWib,
  formatTimeWib,
  getIndonesianDayFromIso,
  getSessionTimeState,
  getTodayIsoWib,
  HttpError,
  isValidUuid,
  sanitizeText,
  type UserRole,
} from './security.ts';

export const STORAGE_BUCKET = 'berkas-pdf';
export const AVATAR_BUCKET = 'avatars';
export const PRAKTIKUM_DOCS_BUCKET = 'praktikum-docs';
export const AVATAR_SIGNED_TTL_SECONDS = 3600;

export const DEFAULT_APPROVAL = {
  status: 'Menunggu Pengesahan',
  tanggal: null as string | null,
  catatanRevisi: '',
  disahkanOleh: null as string | null,
};

export const DEFAULT_HONOR = {
  tarifPerSks: 50000,
  tarifPerPertemuan: 50000,
  tarifPerJam: 50000,
  pertemuanPerSemester: 1,
};

export interface AuthUser {
  id: string;
  nimNip: string;
  nama: string;
  email: string;
  role: UserRole;
  status: 'Aktif' | 'Pending' | 'Nonaktif';
  isAslab: boolean;
}

export interface MappedSchedule {
  id: string;
  mataKuliah: string;
  hari: string;
  jamMulai: string;
  jamSelesai: string;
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

  if (code === 'P0001') {
    if (msg.startsWith('[OVERRIDE_REQUIRED]')) {
      throw new HttpError(
        msg.slice('[OVERRIDE_REQUIRED]'.length).trim(),
        422,
        null,
        undefined,
        'OVERRIDE_REASON_REQUIRED'
      );
    }
    throw new HttpError(msg, 422);
  }
  if (code === 'P0002' || code === 'PGRST116') {
    throw new HttpError(code === 'P0002' ? msg : 'Data tidak ditemukan.', 404);
  }
  if (code === '42501') throw new HttpError(msg || 'Akses ditolak untuk peran Anda.', 403);
  if (code === '40P01' || code === '40001' || code === '55P03') {
    throw new HttpError('Konflik transaksi bersamaan. Silakan ulangi.', 409);
  }
  if (code === '23505') {
    if (msg.includes('sudah') || msg.includes('duplikat')) throw new HttpError(msg, 409);
    if (msg.includes('users_nim_nip') || msg.includes('users_email')) {
      throw new HttpError('NIM/NIP atau email sudah terdaftar.', 409);
    }
    if (msg.includes('periods_nama')) {
      throw new HttpError('Nama periode OR sudah ada.', 409);
    }
    if (msg.includes('semesters_nama')) {
      throw new HttpError('Nama semester sudah ada.', 409);
    }
    if (msg.includes('periods_single_open')) {
      throw new HttpError('Hanya 1 periode OR yang dapat dibuka bersamaan.', 409);
    }
    if (msg.includes('classes_period_mk_kelas') || msg.includes('classes_semester_session')) {
      throw new HttpError('Jadwal praktikum pada tanggal dan jam tersebut sudah terdaftar.', 409);
    }
    if (msg.includes('applications_user_period')) {
      throw new HttpError('Anda sudah mendaftar pada periode OR ini.', 409);
    }
    throw new HttpError('Data duplikat terdeteksi.', 409);
  }
  if (code === '23503') {
    throw new HttpError('Data masih terhubung dengan entitas lain dan tidak dapat dihapus.', 409);
  }
  if (code === '22P02' || code === '22P05') {
    throw new HttpError('Format karakter, parameter, atau ID tidak valid.', 400);
  }
  if (code === '23514') {
    throw new HttpError('Data melanggar batas validasi yang diizinkan.', 400);
  }

  console.error('[DB_ERROR]', code, msg);
  throw new HttpError('Terjadi kesalahan saat memproses data.', 500);
}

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
    return;
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (row && row.allowed === false) {
    const wait = Math.max(1, Number(row.retry_after_seconds) || windowSeconds);
    throw new HttpError(`${errorPrefix} Coba ${wait} detik lagi.`, 429, null, wait);
  }
}

// deno-lint-ignore no-explicit-any
export function mapUser(
  row: any,
  aslabIdSet?: Set<string>,
  avatarMap?: Map<string, string>
): Record<string, unknown> {
  const status =
    row.status === 'Pending'
      ? 'Pending'
      : row.status === 'Nonaktif'
      ? 'Nonaktif'
      : 'Aktif';
  const isAslab = aslabIdSet
    ? aslabIdSet.has(row.id)
    : status === 'Aktif' && (row.role === 'koordinator' || Boolean(row.is_direct_aslab));

  const out: Record<string, unknown> = {
    id: row.id,
    nimNip: row.nim_nip,
    nama: row.nama,
    email: row.email,
    role: row.role,
    status,
    isAslab,
    avatarUrl:
      typeof row.avatar_path === 'string' && row.avatar_path && avatarMap
        ? avatarMap.get(row.avatar_path) || null
        : null,
  };
  if (row.pending_period_id) out.pendingPeriodId = row.pending_period_id;
  const periodObj = Array.isArray(row.pending_period) ? row.pending_period[0] : row.pending_period;
  if (periodObj?.nama) out.pendingPeriodNama = periodObj.nama;
  if (row.tanggal_daftar) out.tanggalDaftar = row.tanggal_daftar;
  if (row.schedules_updated_at) out.schedulesUpdatedAt = row.schedules_updated_at;
  if (row.schedules_change_reason) out.schedulesChangeReason = row.schedules_change_reason;
  return out;
}

// deno-lint-ignore no-explicit-any
export function mapPeriod(row: any): Record<string, unknown> {
  const isFinalized = Boolean(row.is_finalized);
  const tanggalTutup = String(row.tanggal_tutup || '').slice(0, 10);
  const effectiveStatus = isFinalized
    ? 'Ditutup'
    : row.status === 'Dibuka' && tanggalTutup && tanggalTutup < getTodayIsoWib()
    ? 'Ditutup'
    : row.status;

  return {
    id: row.id,
    nama: row.nama,
    label: row.label,
    tanggalMulai: String(row.tanggal_mulai || '').slice(0, 10),
    tanggalTutup,
    tanggalTutupAwal: row.tanggal_tutup_awal
      ? String(row.tanggal_tutup_awal).slice(0, 10)
      : undefined,
    extendedCount: Number(row.extended_count) || 0,
    catatanPerpanjangan: row.catatan_perpanjangan || '',
    status: effectiveStatus,
    isFinalized,
    finalizedAt: row.finalized_at || null,
  };
}

// deno-lint-ignore no-explicit-any
export function mapSemester(
  row: any,
  opts: { approvedSet?: Set<string>; maskRevision?: boolean } = {}
): Record<string, unknown> {
  const approvalRel = Array.isArray(row.semester_approvals)
    ? row.semester_approvals[0]
    : row.semester_approvals;
  const rawStatus = String(approvalRel?.status || 'Menunggu Pengesahan');
  const isApproved = opts.approvedSet
    ? opts.approvedSet.has(row.id)
    : rawStatus === 'Disahkan';
  const approvalStatus =
    opts.maskRevision && rawStatus === 'Perlu Revisi' ? 'Menunggu Pengesahan' : rawStatus;

  return {
    id: row.id,
    nama: row.nama,
    tanggalMulai: row.tanggal_mulai ? String(row.tanggal_mulai).slice(0, 10) : null,
    tanggalSelesai: row.tanggal_selesai ? String(row.tanggal_selesai).slice(0, 10) : null,
    approvalStatus,
    isApproved: Boolean(isApproved),
  };
}

// deno-lint-ignore no-explicit-any
export function mapClass(row: any, avatarMap?: Map<string, string>): Record<string, unknown> {
  const sks = Math.max(1, Math.min(6, Number(row.sks) || 2));
  const minAsisten = Math.max(1, Math.min(50, Number(row.min_asisten) || 1));
  const maxAsisten =
    row.max_asisten !== null && row.max_asisten !== undefined ? Number(row.max_asisten) : null;
  const semesterMatkul =
    row.semester_matkul !== null && row.semester_matkul !== undefined
      ? Number(row.semester_matkul)
      : null;
  const tanggal = row.tanggal ? String(row.tanggal).slice(0, 10) : null;
  const isCompleted = Boolean(row.is_completed);
  const timing = getSessionTimeState(tanggal, row.jam_mulai, row.jam_selesai, isCompleted);

  const rawAssistants = Array.isArray(row.class_assistants) ? [...row.class_assistants] : [];
  rawAssistants.sort((a, b) =>
    String(a?.assigned_at || '').localeCompare(String(b?.assigned_at || ''))
  );
  const asisten = rawAssistants
    // deno-lint-ignore no-explicit-any
    .map((ca: any) => {
      const u = Array.isArray(ca.users) ? ca.users[0] : ca.users;
      if (!u) return null;
      const hasOverride = ca.sks_aktual !== null && ca.sks_aktual !== undefined;
      const sksAktual = hasOverride
        ? Math.max(1, Math.min(sks, Number(ca.sks_aktual) || sks))
        : sks;
      return {
        id: u.id,
        nim: u.nim_nip,
        nama: u.nama,
        role: u.role || 'mahasiswa',
        status: u.status || 'Aktif',
        avatarUrl:
          typeof u.avatar_path === 'string' && u.avatar_path && avatarMap
            ? avatarMap.get(u.avatar_path) || null
            : null,
        conflictReason: ca.conflict_reason || '',
        sksAktual,
        isCustomSks: hasOverride && sksAktual !== sks,
      };
    })
    .filter(Boolean);

  return {
    id: row.id,
    semesterId: row.semester_id,
    kodeMk: row.kode_mk || '',
    mataKuliah: row.mata_kuliah,
    kelas: row.kelas,
    tanggal,
    hari: row.hari,
    jamMulai: row.jam_mulai,
    jamSelesai: row.jam_selesai,
    lokasi: row.lokasi,
    minAsisten,
    maxAsisten,
    sks,
    semesterMatkul,
    isCompleted,
    completedAt: row.completed_at || null,
    hasStarted: timing.hasStarted,
    hasEnded: timing.hasEnded,
    sessionStatus: timing.sessionStatus,
    asisten,
  };
}

export interface MapApplicationOptions {
  maskUnannounced?: boolean;
  isFinalizedPeriod?: boolean;
  includeInternalFeedback?: boolean;
  liveSchedulesByUser?: Map<string, MappedSchedule[]>;
  avatarMap?: Map<string, string>;
}

// deno-lint-ignore no-explicit-any
export function mapApplication(row: any, opts: MapApplicationOptions = {}): Record<string, unknown> {
  const u = Array.isArray(row.users) ? row.users[0] : row.users;
  const p = Array.isArray(row.periods) ? row.periods[0] : row.periods;
  const rawSchedules = Array.isArray(row.student_schedules) ? row.student_schedules : [];
  const announced = Boolean(row.diumumkan);
  const hideDraft = Boolean(opts.maskUnannounced) && !announced;

  const nilaiOrEmpty = (v: unknown) =>
    hideDraft || v === null || v === undefined ? '' : Number(v);

  const visibleStatusKelulusan = hideDraft
    ? row.status_berkas === 'Tidak Lolos'
      ? 'Tidak Lulus'
      : ''
    : row.status_kelulusan || '';

  const liveScheds =
    !opts.isFinalizedPeriod && opts.liveSchedulesByUser?.has(row.user_id)
      ? opts.liveSchedulesByUser.get(row.user_id)!
      : null;

  const jadwalKuliah = liveScheds
    ? liveScheds
    : // deno-lint-ignore no-explicit-any
      rawSchedules.map((s: any) => ({
        id: s.id,
        mataKuliah: s.mata_kuliah,
        hari: s.hari,
        jamMulai: s.jam_mulai,
        jamSelesai: s.jam_selesai,
      }));

  const rawInitial = Array.isArray(row.initial_schedules) ? row.initial_schedules : [];
  const rawScores = Array.isArray(row.application_scores) ? row.application_scores : [];
  const scores: Record<string, number> = {};
  if (!hideDraft) {
    // deno-lint-ignore no-explicit-any
    for (const sc of rawScores as any[]) {
      if (sc?.criterion_id && sc.nilai !== null && sc.nilai !== undefined) {
        const n = Number(sc.nilai);
        if (Number.isFinite(n)) scores[String(sc.criterion_id)] = n;
      }
    }
  }

  return {
    id: row.id,
    userId: row.user_id,
    nim: u?.nim_nip || '',
    nama: u?.nama || '',
    email: u?.email || '',
    avatarUrl:
      typeof u?.avatar_path === 'string' && u.avatar_path && opts.avatarMap
        ? opts.avatarMap.get(u.avatar_path) || null
        : null,
    ownerStatus: u?.status || 'Aktif',
    periodeId: row.periode_id,
    periodeNama: p?.nama || '',
    statusBerkas: row.status_berkas,
    catatanBerkas: row.catatan_berkas || '',
    ...(opts.includeInternalFeedback
      ? {
          feedbackBerkas: row.feedback_berkas || '',
          feedbackWawancara: row.feedback_wawancara || '',
        }
      : {}),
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
    jadwalKuliah,
    jadwalAwal: rawInitial,
    jadwalUpdatedAt: u?.schedules_updated_at || null,
    jadwalChangeReason: u?.schedules_change_reason || '',
    wawancara: row.wawancara ?? null,
    upgrading: row.upgrading ?? null,
    nilaiWawancara: nilaiOrEmpty(row.nilai_wawancara),
    nilaiLatihan: nilaiOrEmpty(row.nilai_latihan),
    nilaiTB: nilaiOrEmpty(row.nilai_tb),
    scores,
    statusKelulusan: visibleStatusKelulusan,
    ...(opts.maskUnannounced ? {} : { lastAnnouncedStatus: row.last_announced_status || '' }),
    diumumkan: announced,
    tanggalDaftar: row.tanggal_daftar,
  };
}

// deno-lint-ignore no-explicit-any
export function mapUpgradingSchedule(row: any): Record<string, unknown> {
  const tanggal = String(row.tanggal || '').slice(0, 10);
  const jamMulai = String(row.jam_mulai || '');
  const jamSelesai = String(row.jam_selesai || '');
  return {
    id: row.id,
    periodeId: row.periode_id,
    judul: row.judul || 'Upgrading & Magang',
    tanggal,
    hari: getIndonesianDayFromIso(tanggal),
    jamMulai,
    jamSelesai,
    jam: jamMulai && jamSelesai ? formatJamRangeWib(jamMulai, jamSelesai) : '',
    ruang: row.ruang || 'Lab System Development',
    catatan: row.catatan || '',
    overrideReason: row.override_reason || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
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
  const tarif =
    Number(row.tarif_per_sks ?? row.tarif_per_pertemuan ?? row.tarif_per_jam) ||
    DEFAULT_HONOR.tarifPerSks;
  return {
    tarifPerSks: tarif,
    tarifPerPertemuan: tarif,
    tarifPerJam: tarif,
    pertemuanPerSemester: Number(row.pertemuan_per_semester) || 1,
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

export const CLASS_SELECT = `
  id, semester_id, kode_mk, mata_kuliah, kelas, tanggal, hari, jam_mulai, jam_selesai, lokasi,
  min_asisten, max_asisten, sks, semester_matkul, is_completed, completed_at, created_at,
  class_assistants (
    assigned_at,
    conflict_reason,
    sks_aktual,
    users ( id, nim_nip, nama, role, status, avatar_path )
  )
`;

export const APPLICATION_SELECT = `
  id, user_id, periode_id, status_berkas, catatan_berkas, feedback_berkas, feedback_wawancara, initial_schedules,
  cv_file_name, cv_size_label, cv_uploaded_at,
  transkrip_file_name, transkrip_size_label, transkrip_uploaded_at,
  wawancara, upgrading, nilai_wawancara, nilai_latihan, nilai_tb,
  status_kelulusan, last_announced_status, diumumkan, tanggal_daftar, created_at,
  users!inner ( id, nim_nip, nama, email, role, status, avatar_path, schedules_updated_at, schedules_change_reason ),
  periods ( id, nama ),
  student_schedules ( id, mata_kuliah, hari, jam_mulai, jam_selesai ),
  application_scores ( criterion_id, nilai )
`;

// deno-lint-ignore no-explicit-any
export function mapCriterion(row: any): Record<string, unknown> {
  return {
    id: row.id,
    periodeId: row.periode_id,
    kode: row.kode,
    nama: row.nama,
    tipe: row.tipe === 'cost' ? 'cost' : 'benefit',
    bobot: Number(row.bobot) || 0,
    nilaiMaks: Number(row.nilai_maks) || 100,
    urutan: Number(row.urutan) || 1,
  };
}

export async function isSingleUserAslab(db: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await db.rpc('is_user_aslab', { p_user_id: userId });
  if (error) throwPgError(error);
  return Boolean(data);
}

export async function computeAslabIds(
  db: SupabaseClient,
  userRows?: Array<{ id: string; role: string; status: string; is_direct_aslab?: boolean }>
): Promise<Set<string>> {
  let rows = userRows;
  if (!rows) {
    const { data, error } = await db
      .from('users')
      .select('id, role, status, is_direct_aslab')
      .eq('status', 'Aktif')
      .in('role', ['mahasiswa', 'koordinator'])
      .limit(1000);
    if (error) throwPgError(error);
    rows = data || [];
  }

  const out = new Set<string>();
  const checkStudentIds: string[] = [];
  for (const r of rows) {
    if (r.status !== 'Aktif') continue;
    if (r.role === 'koordinator') {
      out.add(r.id);
    } else if (r.role === 'mahasiswa') {
      if (r.is_direct_aslab) out.add(r.id);
      else checkStudentIds.push(r.id);
    }
  }

  if (checkStudentIds.length > 0) {
    const { data: passedApps, error: pErr } = await db
      .from('applications')
      .select('user_id')
      .in('user_id', checkStudentIds)
      .eq('status_berkas', 'Terverifikasi')
      .eq('diumumkan', true)
      .eq('status_kelulusan', 'Lulus')
      .limit(1000);
    if (pErr) throwPgError(pErr);
    for (const a of passedApps || []) {
      if (a.user_id) out.add(a.user_id);
    }
  }
  return out;
}

export async function fetchUserSchedulesMap(
  db: SupabaseClient,
  userIds: string[]
): Promise<Map<string, MappedSchedule[]>> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  const map = new Map<string, MappedSchedule[]>();
  if (uniqueIds.length === 0) return map;

  const { data, error } = await db
    .from('user_schedules')
    .select('id, user_id, mata_kuliah, hari, jam_mulai, jam_selesai')
    .in('user_id', uniqueIds)
    .order('jam_mulai', { ascending: true })
    .limit(5000);
  if (error) throwPgError(error);

  for (const row of data || []) {
    const list = map.get(row.user_id) || [];
    list.push({
      id: row.id,
      mataKuliah: row.mata_kuliah,
      hari: row.hari,
      jamMulai: row.jam_mulai,
      jamSelesai: row.jam_selesai,
    });
    map.set(row.user_id, list);
  }
  return map;
}

/**
 * Strict period resolution:
 * - When an explicit `requestedId` is supplied (and `!forceActiveOnly`), never silently fall back
 *   to another period if invalid or deleted (prevents mutating/exporting the wrong period).
 */
export async function resolvePeriodId(
  db: SupabaseClient,
  requestedId: string | null | undefined,
  forceActiveOnly = false
): Promise<string | null> {
  const trimmed = typeof requestedId === 'string' ? requestedId.trim() : '';
  if (!forceActiveOnly && trimmed) {
    if (!isValidUuid(trimmed)) {
      throw new HttpError('ID periode tidak valid.', 400);
    }
    const { data, error } = await db
      .from('periods')
      .select('id')
      .eq('id', trimmed)
      .maybeSingle();
    if (error) throwPgError(error);
    if (!data?.id) throw new HttpError('Periode tidak ditemukan.', 404);
    return data.id;
  }

  const { data: openPeriod, error: openErr } = await db
    .from('periods')
    .select('id')
    .eq('status', 'Dibuka')
    .eq('is_finalized', false)
    .gte('tanggal_tutup', getTodayIsoWib())
    .maybeSingle();
  if (openErr) throwPgError(openErr);
  if (openPeriod?.id) return openPeriod.id;

  const { data: activeUnfinalized, error: unfErr } = await db
    .from('periods')
    .select('id')
    .eq('is_finalized', false)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (unfErr) throwPgError(unfErr);
  if (activeUnfinalized?.id) return activeUnfinalized.id;

  const { data: latest, error: latestErr } = await db
    .from('periods')
    .select('id')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latestErr) throwPgError(latestErr);
  return latest?.id ?? null;
}

export async function resolveSemesterId(
  db: SupabaseClient,
  requestedId: string | null | undefined,
  forceActiveOnly = false
): Promise<string | null> {
  const trimmed = typeof requestedId === 'string' ? requestedId.trim() : '';
  if (!forceActiveOnly && trimmed) {
    if (!isValidUuid(trimmed)) {
      throw new HttpError('ID semester tidak valid.', 400);
    }
    const { data, error } = await db
      .from('semesters')
      .select('id')
      .eq('id', trimmed)
      .maybeSingle();
    if (error) throwPgError(error);
    if (!data?.id) throw new HttpError('Semester tidak ditemukan.', 404);
    return data.id;
  }

  const { data: rows, error } = await db
    .from('semesters')
    .select('id, created_at, semester_approvals ( status )')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throwPgError(error);
  if (!rows || rows.length === 0) return null;

  // deno-lint-ignore no-explicit-any
  const unapproved = (rows as any[]).find((r) => {
    const rel = Array.isArray(r.semester_approvals)
      ? r.semester_approvals[0]
      : r.semester_approvals;
    return rel?.status !== 'Disahkan';
  });
  return unapproved?.id ?? rows[0]?.id ?? null;
}

export async function isPeriodFinalized(db: SupabaseClient, periodeId: string): Promise<boolean> {
  const { data, error } = await db
    .from('periods')
    .select('is_finalized')
    .eq('id', periodeId)
    .maybeSingle();
  if (error) throwPgError(error);
  return Boolean(data?.is_finalized);
}

export async function fetchFinalizedPeriodIdSet(db: SupabaseClient): Promise<Set<string>> {
  const { data, error } = await db
    .from('periods')
    .select('id')
    .eq('is_finalized', true);
  if (error) throwPgError(error);
  return new Set((data || []).map((r: { id: string }) => r.id));
}

export async function isSemesterApproved(db: SupabaseClient, semesterId: string): Promise<boolean> {
  const { data, error } = await db
    .from('semester_approvals')
    .select('status')
    .eq('semester_id', semesterId)
    .maybeSingle();
  if (error) throwPgError(error);
  return data?.status === 'Disahkan';
}

export async function fetchApprovedSemesterIdSet(db: SupabaseClient): Promise<Set<string>> {
  const { data, error } = await db
    .from('semester_approvals')
    .select('semester_id')
    .eq('status', 'Disahkan');
  if (error) throwPgError(error);
  return new Set((data || []).map((r: { semester_id: string }) => r.semester_id));
}

/**
 * Returns IDs of semesters whose classes should be considered active for physical room
 * and interviewer teaching overlap checks: all unapproved semesters + the newest semester.
 */
export async function fetchActiveSemesterIds(db: SupabaseClient): Promise<string[]> {
  const { data: rows, error } = await db
    .from('semesters')
    .select('id, created_at, semester_approvals ( status )')
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throwPgError(error);
  if (!rows || rows.length === 0) return [];
  const ids = new Set<string>([rows[0].id]);
  // deno-lint-ignore no-explicit-any
  for (const r of rows as any[]) {
    const rel = Array.isArray(r.semester_approvals)
      ? r.semester_approvals[0]
      : r.semester_approvals;
    if (rel?.status !== 'Disahkan') ids.add(r.id);
  }
  return Array.from(ids);
}

export async function fetchPeriodById(db: SupabaseClient, id: string): Promise<Record<string, unknown>> {
  const { data, error } = await db
    .from('periods')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throwPgError(error);
  if (!data) throw new HttpError('Periode OR tidak ditemukan.', 404);
  return mapPeriod(data);
}

export async function fetchSemesterById(
  db: SupabaseClient,
  id: string
): Promise<Record<string, unknown>> {
  const { data, error } = await db
    .from('semesters')
    .select('*, semester_approvals ( status )')
    .eq('id', id)
    .maybeSingle();
  if (error) throwPgError(error);
  if (!data) throw new HttpError('Semester tidak ditemukan.', 404);
  return mapSemester(data);
}

export async function fetchClassById(db: SupabaseClient, id: string): Promise<Record<string, unknown>> {
  const { data, error } = await db
    .from('classes')
    .select(CLASS_SELECT)
    .eq('id', id)
    .maybeSingle();
  if (error) throwPgError(error);
  if (!data) throw new HttpError('Kelas tidak ditemukan.', 404);
  const avatarMap = await resolveAvatarUrlMap(db, collectClassAvatarPaths([data]));
  return mapClass(data, avatarMap);
}

export async function fetchApplicationById(
  db: SupabaseClient,
  id: string,
  opts: MapApplicationOptions = {}
): Promise<Record<string, unknown>> {
  const { data, error } = await db
    .from('applications')
    .select(APPLICATION_SELECT)
    .eq('id', id)
    .maybeSingle();
  if (error) throwPgError(error);
  if (!data) throw new HttpError('Data pendaftaran tidak ditemukan.', 404);
  const avatarMap =
    opts.avatarMap ?? (await resolveAvatarUrlMap(db, collectApplicationAvatarPaths([data])));
  return mapApplication(data, { ...opts, avatarMap });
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

export async function removeAvatarPaths(
  db: SupabaseClient,
  paths: Array<string | null | undefined>
): Promise<void> {
  const clean = Array.from(
    new Set(paths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0))
  );
  if (clean.length === 0) return;
  const { error } = await db.storage.from(AVATAR_BUCKET).remove(clean);
  if (error) console.error('[AVATAR_CLEANUP_ERR]', error.message);
}

export async function resolveAvatarUrlMap(
  db: SupabaseClient,
  paths: Array<string | null | undefined>
): Promise<Map<string, string>> {
  const unique = Array.from(
    new Set(
      paths
        .filter((p): p is string => typeof p === 'string')
        .map((p) => p.trim())
        .filter((p) => p.length > 0)
    )
  );
  const map = new Map<string, string>();
  if (unique.length === 0) return map;

  const CHUNK_SIZE = 100;
  for (let i = 0; i < unique.length; i += CHUNK_SIZE) {
    const chunk = unique.slice(i, i + CHUNK_SIZE);
    try {
      const { data, error } = await db.storage
        .from(AVATAR_BUCKET)
        .createSignedUrls(chunk, AVATAR_SIGNED_TTL_SECONDS);
      if (error) {
        console.error('[AVATAR_SIGN_ERR]', error.message);
        continue;
      }
      for (const item of data || []) {
        if (item?.path && item?.signedUrl && !item?.error) {
          map.set(item.path, item.signedUrl);
        }
      }
    } catch (err) {
      console.error('[AVATAR_SIGN_ERR]', err instanceof Error ? err.message : String(err));
    }
  }
  return map;
}

// deno-lint-ignore no-explicit-any
export function collectClassAvatarPaths(rows: any[]): string[] {
  const paths: string[] = [];
  for (const row of rows || []) {
    const rawAssistants = Array.isArray(row?.class_assistants) ? row.class_assistants : [];
    for (const ca of rawAssistants) {
      const u = Array.isArray(ca?.users) ? ca.users[0] : ca?.users;
      if (typeof u?.avatar_path === 'string' && u.avatar_path) {
        paths.push(u.avatar_path);
      }
    }
  }
  return paths;
}

// deno-lint-ignore no-explicit-any
export function collectApplicationAvatarPaths(rows: any[]): string[] {
  const paths: string[] = [];
  for (const row of rows || []) {
    const u = Array.isArray(row?.users) ? row.users[0] : row?.users;
    if (typeof u?.avatar_path === 'string' && u.avatar_path) {
      paths.push(u.avatar_path);
    }
  }
  return paths;
}

// deno-lint-ignore no-explicit-any
export function mapCourseDocument(row: any): Record<string, unknown> {
  return {
    id: row.id,
    semesterId: row.semester_id,
    courseKey: row.course_key,
    kodeMk: row.kode_mk || '',
    mataKuliah: row.mata_kuliah || '',
    docType: row.doc_type,
    fileName: row.file_name,
    fileSize: row.file_size,
    sizeLabel: row.size_label || '',
    mimeType: row.mime_type || 'application/pdf',
    uploadedByUserId: row.uploaded_by_user_id || null,
    updatedAt: row.updated_at || row.created_at || null,
  };
}

// deno-lint-ignore no-explicit-any
export function mapCourseApproval(row: any): Record<string, unknown> {
  return {
    id: row.id,
    semesterId: row.semester_id,
    courseKey: row.course_key,
    kodeMk: row.kode_mk || '',
    mataKuliah: row.mata_kuliah || '',
    status: row.status || 'Menunggu Verifikasi',
    catatanRevisi: row.catatan_revisi || '',
    approvedByUserId: row.approved_by_user_id || null,
    approvedByName: row.approved_by_name || '',
    approvedAt: row.approved_at || null,
    updatedAt: row.updated_at || row.created_at || null,
  };
}
