# Backend RekrutAslab — Supabase Full-Stack (PostgreSQL 17 + Storage + Edge Function)

Backend **RekrutAslab** (*Laboratory of System Development*) berjalan **100% di dalam Supabase** (tanpa perlu server/VPS tambahan):

| Komponen | Nilai |
|---|---|
| **Project Name** | `rekrutaslab` |
| **Project Ref** | `injyvbdekhprgfrtovan` |
| **Region** | `ap-southeast-1` (Singapore — latensi terendah ke Indonesia) |
| **Database** | PostgreSQL 17 (13 tabel ternormalisasi 3NF + 12 fungsi/trigger atomik) |
| **Storage Bucket** | `berkas-pdf` (**private**, maks. **5 MB**, `application/pdf` only, UUID key) |
| **REST API URL** | `https://injyvbdekhprgfrtovan.supabase.co/functions/v1/api` |
| **Health Check** | `GET https://injyvbdekhprgfrtovan.supabase.co/functions/v1/api/health` |

---

## Struktur Folder `backend/`

```text
backend/
├── README.md
├── migrations/
│   ├── 001_init_rekrutaslab_schema.sql      # 13 tabel 3NF, CHECK/UNIQUE/FK index, RLS default-deny, bucket private
│   ├── 002_rekrutaslab_atomic_rpcs.sql      # 11 fungsi RPC transaksi atomik & rate limiter
│   ├── 003_approved_period_delete_guards.sql # Trigger BEFORE DELETE kunci periode Disahkan
│   └── 004_seed_initial_data.sql            # Seed periode awal + 4 akun bootstrap (PBKDF2-SHA256)
└── functions/
    └── api/
        ├── deno.json                        # Pinned @supabase/supabase-js@2.95.0
        ├── security.ts                      # PBKDF2-SHA256, CSPRNG session token, PDF magic bytes, CORS strict
        ├── db.ts                            # Admin client (SUPABASE_SECRET_KEYS), error mapper, camelCase DTO
        └── index.ts                         # Router REST API (32 endpoint sesuai API_CONTRACT.md)
```

---

## Arsitektur Keamanan

1. **Zero Direct PostgREST Exposure (Default-Deny):** Seluruh 13 tabel di schema `public` mengaktifkan **Row-Level Security (RLS)** tanpa policy permisif dan mencabut (`REVOKE ALL`) hak akses `PUBLIC`, `anon`, serta `authenticated`. Seluruh akses data lewat Edge Function `api` (`service_role` / `SUPABASE_SECRET_KEYS`).
2. **Autentikasi Sesi Revocable (256-bit CSPRNG):** Login menerbitkan token opaque acak 32 byte (`Authorization: Bearer <token>`) dan hanya menyimpan digest **SHA-256**-nya di `public.user_sessions` (TTL 24 jam). Logout, ganti password, reset password oleh Admin, ubah role, atau hapus akun **langsung mencabut sesi lama di server**.
3. **Password Hashing Standar RFC 7914:** `PBKDF2-HMAC-SHA256` (`100.000` iterasi, salt acak 16 byte unik per akun, rotasi salt saat ganti/reset password, perbandingan constant-time).
4. **Anti-Enumerasi Akun:** Login melakukan dummy PBKDF2 jika akun tidak ditemukan dan **selalu memverifikasi hash password terlebih dahulu** sebelum menampilkan pesan status `Pending`. Pendaftaran publik memakai pesan duplikat netral.
5. **Distributed Rate Limiting:** Disimpan persisten di tabel `public.rate_limits` (login: `15/menit` per IP & `8/menit` per identifier; pendaftaran publik: `5/menit` & `20/jam` per IP).
6. **Upload PDF Aman:** Validasi ukuran `≤ 5 MB`, ekstensi ganda berbahaya (`.php.pdf`, `.html.pdf`, `.svg.pdf`, dll.), magic bytes `%PDF-1.x / 2.x`, key penyimpanan UUID tanpa nama file user, rollback otomatis jika transaksi DB gagal, serta streaming ulang dengan guard IDOR (`GET /applications/:id/files/:type`), `X-Content-Type-Options: nosniff`, dan `Content-Security-Policy: default-src 'none'; sandbox`.
7. **Transaksi Atomik Anti Race-Condition:** `select_teaching_schedule` memakai `pg_advisory_xact_lock` + `FOR SHARE` pada `period_approvals`; `approve_period_schedules` memvalidasi kuota `≥ min_asisten` dan otomatis menutup periode dalam satu transaksi; trigger `BEFORE DELETE` mengunci `classes` & `class_assistants` saat periode `Disahkan`.

---

## Akun Bootstrap Awal (Password: `aslab123`)

> **Penting:** Segera ubah kata sandi keempat akun ini lewat menu **Profil** atau panel **Admin → Kelola Akun** sebelum dipakai produksi!

| Peran | Username / NIM-NIP | Email |
|---|---|---|
| Admin | `admin` | `admin@lsd.ac.id` |
| Koordinator Lab | `koordinator` *(atau `koordinator lab`)* | `koordinator@lsd.ac.id` |
| Kepala Lab | `kepala` *(atau `kepala lab`)* | `kepalalab@lsd.ac.id` |
| Mahasiswa | `mahasiswa` | `mahasiswa@lsd.ac.id` |

---

## Konfigurasi CORS saat Deploy Frontend ke Produksi (Vercel / Netlify)

Secara default, CORS mengizinkan `https://sistem-rekrut-aslab-lsd.vercel.app`, `https://frontend-two-ochre-57.vercel.app`, `http://localhost:*`, dan `http://127.0.0.1:*` dengan `Access-Control-Allow-Credentials: true`.

Jika ada domain tambahan / custom domain di masa depan:
1. Buka **Supabase Dashboard → Project `rekrutaslab` → Edge Functions → Secrets**.
2. Tambahkan secret baru:
   - **Name:** `ALLOWED_ORIGINS`
   - **Value:** `https://rekrutaslab.vercel.app` *(pisahkan dengan koma jika lebih dari satu; mendukung wildcard subdomain eksplisit seperti `https://*.vercel.app`)*.
3. Tidak perlu re-deploy — secret aktif seketika.
4. Di Vercel/Netlify, set environment variable frontend:
   - `VITE_API_BASE_URL=https://injyvbdekhprgfrtovan.supabase.co/functions/v1/api`
   - `VITE_REQUEST_TIMEOUT_MS=15000`
