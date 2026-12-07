# Backend RekrutAslab — Supabase Full-Stack (PostgreSQL 17 + Storage + Edge Function)

Backend **RekrutAslab** (*Laboratory of System Development*) berjalan **100% di dalam Supabase** (tanpa perlu server/VPS tambahan):

| Komponen | Nilai |
|---|---|
| **Project Name** | `rekrutaslab` |
| **Project Ref** | `injyvbdekhprgfrtovan` |
| **Region** | `ap-southeast-1` (Singapore — latensi terendah ke Indonesia) |
| **Database** | PostgreSQL 17 (18 tabel ternormalisasi 3NF + RPC atomik, lock terpisah `periods.is_finalized` vs `semester_approvals.status = 'Disahkan'`) |
| **Storage Buckets** | `berkas-pdf` (**private**, maks. **5 MB**, `application/pdf` only) & `avatars` (**private**, maks. **2 MB**, `image/jpeg`, `image/png`, `image/webp` — tanpa SVG, dilayani via batch signed URL 1 jam) |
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
│   ├── 004_seed_initial_data.sql            # Seed periode awal + 1 akun Admin bootstrap (PBKDF2-SHA256)
│   ├── 005_audit_hardening.sql              # CHECK constraint, immutability triggers, anti-deadlock RPCs
│   ├── 006_schedule_upgrading_and_aslab.sql # user_schedules, period_upgrading_schedules, override, Option A aslab
│   ├── 007_users_status_nonaktif.sql        # Tambah status akun Nonaktif pada users_status_check
│   ├── 008_confirm_conflict_without_reason.sql # Konfirmasi bentrok 1 klik tanpa alasan wajib (audit log tetap tercatat)
│   ├── 009_revision_notification_and_clear.sql # Notif revisi khusus Koordinator & RPC clear_period_revision
│   ├── 010_auto_close_expired_periods.sql   # Auto-close real-time periode lewat tanggal_tutup (WIB)
│   ├── 011_lock_new_period_until_approved.sql # Kunci buat periode baru selama periode aktif belum Disahkan
│   ├── 012_manage_class_assistants.sql      # RPC atomik assign/remove asisten kelas oleh Koordinator (Opsi A)
│   ├── 013_dynamic_saw_criteria_and_scores.sql # Tabel 3NF period_criteria & application_scores + RPC SPK SAW dinamis
│   ├── 014_decouple_or_periods_and_semesters.sql # Pisahkan Periode OR (periods) & Semester Praktikum (semesters + semester_approvals)
│   ├── 015_one_off_dated_practicum_sessions.sql # Sesi praktikum sekali pakai bertanggal (classes.tanggal, Minggu) & honorarium per pertemuan
│   ├── 016_practicum_sks_quota_cohort_completion.sql # Kuota min/max (1–50), SKS (1–6) & sks_aktual, rule angkatan NIM, auto-lock WIB, konfirmasi selesai, tarif_per_sks
│   └── 017_user_avatar.sql                  # Kolom users.avatar_path (UUID regex CHECK) & private bucket avatars (2 MB, JPG/PNG/WebP)
└── functions/
    └── api/
        ├── deno.json                        # Pinned @supabase/supabase-js@2.95.0
        ├── security.ts                      # PBKDF2-SHA256, CSPRNG session token, PDF & avatar magic bytes, CORS strict
        ├── db.ts                            # Admin client (SUPABASE_SECRET_KEYS), batch avatar signed URLs, error mapper, camelCase DTO
        └── index.ts                         # Router REST API (57 endpoint, Edge Function v14)
```

---

## Arsitektur Keamanan

1. **Zero Direct PostgREST Exposure (Default-Deny):** Seluruh 18 tabel di schema `public` mengaktifkan **Row-Level Security (RLS)** tanpa policy permisif dan mencabut (`REVOKE ALL`) hak akses `PUBLIC`, `anon`, serta `authenticated`. Seluruh akses data lewat Edge Function `api` (`service_role` / `SUPABASE_SECRET_KEYS`).
2. **Autentikasi Sesi Revocable (256-bit CSPRNG):** Login menerbitkan token opaque acak 32 byte (`Authorization: Bearer <token>`) dan hanya menyimpan digest **SHA-256**-nya di `public.user_sessions` (TTL 24 jam). Logout, ganti password, reset password oleh Admin, ubah role, nonaktifkan akun, atau hapus akun **langsung mencabut sesi lama di server**.
3. **Password Hashing Standar RFC 8018:** `PBKDF2-HMAC-SHA256` (`100.000` iterasi, salt acak 16 byte unik per akun, rotasi salt saat ganti/reset password, perbandingan constant-time).
4. **Anti-Enumerasi Akun:** Login melakukan dummy PBKDF2 jika akun tidak ditemukan dan **selalu memverifikasi hash password terlebih dahulu** sebelum menampilkan pesan status `Pending` atau `Nonaktif`. Pendaftaran publik memakai pesan duplikat netral.
5. **Distributed Rate Limiting:** Disimpan persisten di tabel `public.rate_limits` (login: `15/menit` per IP & `8/menit` per identifier; pendaftaran publik: `5/menit` & `20/jam` per IP).
6. **Upload PDF & Avatar Aman:** PDF divalidasi ukuran `≤ 5 MB`, ekstensi ganda berbahaya, magic bytes `%PDF-1.x / 2.x`, key UUID, rollback otomatis jika transaksi DB gagal, serta streaming ulang dengan guard IDOR (`GET /applications/:id/files/:type`), `X-Content-Type-Options: nosniff`, dan `Content-Security-Policy: default-src 'none'; sandbox`. Foto profil (`POST /auth/avatar`, rate-limit `10/menit`) divalidasi ukuran `≤ 2 MB`, menolak SVG/ekstensi berbahaya, memeriksa magic bytes JPEG (`FF D8 FF`) / PNG (`89 50 4E 47`) / WebP (`RIFF....WEBP`), disimpan ke bucket privat `avatars` dengan key `<user_id>/<uuid>.<ext>`, menghapus foto lama/orphan otomatis (termasuk saat reject/hapus akun), dan disajikan via 1 batch `createSignedUrls` berumur **1 jam** per respons (0 call jika belum ada foto).
7. **Transaksi Atomik Anti Race-Condition & Kunci Terpisah:** `select_teaching_schedule` / `cancel_teaching_schedule` / `assign_class_assistant` / `remove_class_assistant` / `update_class_assistant_sks` / `set_class_completed` memakai `pg_advisory_xact_lock` + `FOR SHARE` pada `semester_approvals`; self-service asisten otomatis terkunci begitu melewati `tanggal + jam_mulai` WIB versi server PostgreSQL (`is_class_started_wib`), aturan angkatan otomatis dari 2 digit awal NIM (`compute_student_semester`), `approve_semester_schedules` memvalidasi seluruh pertemuan memenuhi `≥ min_asisten` **dan** `is_completed = true` tanpa mengganggu OR; `finalize_period_atomic` menandai periode OR selesai (`is_finalized = true`, `status = 'Ditutup'`) serta mengunci berkas, wawancara, upgrading, kriteria, dan nilai SAW via trigger.

---

## Akun Admin Awal (Database `public.users`)

> **Penting:** Segera ubah kata sandi awal lewat menu **Profil** atau **Admin → Kelola Akun**. Akun Koordinator Lab, Kepala Lab, dan Mahasiswa tambahan dapat dibuat langsung oleh Admin (atau mahasiswa daftar mandiri via `/daftar`).

| Peran | NIM / NIP | Email | Password Awal |
|---|---|---|---|
| Admin | `2411522036` | `admin@lsd.ac.id` | `aslab123` *(ter-hash PBKDF2-SHA256 di DB)* |

---

## Konfigurasi CORS saat Deploy Frontend ke Produksi (Vercel / Netlify)

Secara default, CORS mengizinkan `https://sistem-rekrut-aslab-lsd.vercel.app`, `https://frontend-two-ochre-57.vercel.app`, `http://localhost:*`, dan `http://127.0.0.1:*` dengan `Access-Control-Allow-Credentials: true`.

Jika ada domain tambahan / custom domain di masa depan:
1. Buka **Supabase Dashboard → Project `rekrutaslab` → Edge Functions → Secrets**.
2. Tambahkan secret baru:
   - **Name:** `ALLOWED_ORIGINS`
   - **Value:** `https://rekrutaslab.vercel.app` *(pisahkan dengan koma jika lebih dari satu; **jangan** gunakan wildcard multi-tenant seperti `https://*.vercel.app` karena mengizinkan subdomain milik orang lain — gunakan wildcard hanya pada domain milik sendiri seperti `https://*.lab-anda.ac.id`)*.
   - *(Opsional produksi ketat)* Set secret `DISABLE_LOCAL_ORIGINS=true` untuk memblokir origin `http://localhost:*` / `http://127.0.0.1:*`.
3. Tidak perlu re-deploy — secret aktif seketika.
4. Di Vercel/Netlify, set environment variable frontend:
   - `VITE_API_BASE_URL=https://injyvbdekhprgfrtovan.supabase.co/functions/v1/api`
   - `VITE_REQUEST_TIMEOUT_MS=15000`
