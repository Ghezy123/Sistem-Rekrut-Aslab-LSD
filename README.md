# RekrutAslab

Sistem informasi berbasis web untuk mengelola **Open Recruitment (OR)**, **penjadwalan praktikum**, dan **rekap honorarium asisten** di **Laboratory of System Development (LSD)** — Fakultas Teknologi Informasi, Universitas Andalas.

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Vercel-000000?style=flat&logo=vercel)](https://sistem-rekrut-aslab-lsd.vercel.app)
[![React](https://img.shields.io/badge/React-18.3-61DAFB?style=flat&logo=react&logoColor=000)](https://react.dev)
[![Vite](https://img.shields.io/badge/Vite-5.4-646CFF?style=flat&logo=vite&logoColor=fff)](https://vitejs.dev)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-3.4-06B6D4?style=flat&logo=tailwindcss&logoColor=fff)](https://tailwindcss.com)
[![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL%2017-3ECF8E?style=flat&logo=supabase&logoColor=fff)](https://supabase.com)

**Demo Produksi:** https://sistem-rekrut-aslab-lsd.vercel.app

---

## Ringkasan

**RekrutAslab** memisahkan dua siklus operasional lab secara independen (*decoupled*):

1. **Siklus Open Recruitment (OR)** — dikelola per **Periode OR** (`periods`), mencakup pendaftaran publik, aktivasi akun, verifikasi berkas PDF, penjadwalan wawancara, upgrading massal, penilaian berbasis **SPK SAW dinamis**, dan pengumuman kelulusan.
2. **Siklus Praktikum & Honorarium** — dikelola per **Semester Praktikum** (`semesters`), mencakup sesi praktikum bertanggal, pemilihan/penugasan asisten dengan deteksi bentrok & aturan angkatan NIM, konfirmasi pertemuan selesai, koreksi SKS aktual, pengesahan Kepala Lab, dan rekap honorarium per SKS.

---

## Arsitektur

```mermaid
flowchart LR
    U["Browser (SPA React + Vite)"] -->|"HTTPS / REST + Bearer Token"| EF["Supabase Edge Function (api · v14)"]
    EF -->|"Service Role · Atomic RPC"| DB[("PostgreSQL 17 · 18 Tabel 3NF + RLS")]
    EF -->|"Stream PDF (Anti-IDOR)"| PDF[("Private Bucket: berkas-pdf")]
    EF -->|"Upload & Batch Signed URL (1 Jam)"| AV[("Private Bucket: avatars")]
    U -->|"Signed URL (Direct CDN)"| AV
```

| Lapisan | Teknologi |
|---|---|
| **Frontend** | React 18, React Router v6, Vite 5, Tailwind CSS 3, Lucide React |
| **Backend API** | Supabase Edge Function (`api`, Deno TypeScript, 57 endpoint REST) |
| **Database** | PostgreSQL 17 — 18 tabel ternormalisasi (3NF), RPC atomik, trigger pengunci arsip |
| **Storage** | Supabase Storage privat (`berkas-pdf` maks. 5 MB & `avatars` maks. 2 MB) |
| **Deployment** | Frontend di **Vercel** (`Root Directory: frontend`), Backend di **Supabase** (`ap-southeast-1`) |
| **Fallback Dev** | *Dual-mode adapter* (`localStorage` + `IndexedDB`) jika `VITE_API_BASE_URL` dikosongkan |

---

## Fitur Utama per Peran

### Publik (Pra-Login)
- Landing page & informasi status periode OR aktif (`/`).
- Pendaftaran mandiri pendaftar baru (`/daftar`) dengan validasi NIM UNAND (10 digit angka) & email `@student.unand.ac.id`.
- Unggah **CV** & **Transkrip Nilai** berformat PDF asli (maks. 5 MB) serta input jadwal kuliah (KRS).

### Mahasiswa / Asisten Lab
- **Status Seleksi (`/mahasiswa/status`):** Pantau progres berkas, jadwal & konfirmasi wawancara (*Hadir* / *Reschedule*), jadwal upgrading massal, hasil kelulusan, riwayat lintas periode, pratinjau berkas PDF, dan daftar ulang saat periode baru dibuka.
- **Pemilihan Jadwal Mengajar (`/mahasiswa/jadwal`):** Khusus Aslab aktif (lulus OR atau ditambahkan langsung oleh Admin). Dilengkapi validasi bentrok praktikum, peringatan bentrok kuliah (konfirmasi 1 klik), aturan semester berbasis 2 digit awal NIM, kuota `min–max`, dan *auto-lock* otomatis saat sesi dimulai (WIB).
- **Jadwal Kuliah Saya:** Ubah jadwal kuliah pribadi kapan saja dengan deteksi bentrok otomatis terhadap agenda lab aktif.

### Koordinator Lab
- **Periode OR (`/koordinator/dashboard`):** Buat, ubah, perpanjang *deadline*, *auto-close* otomatis saat melewati tanggal tutup (WIB), dan tandai periode selesai (*terkunci permanen*).
- **Verifikasi Berkas (`/koordinator/verifikasi`):** Pratinjau PDF CV & Transkrip langsung di modal, bandingkan jadwal kuliah awal vs aktif, dan setujui/tolak berkas dengan catatan.
- **Wawancara (`/koordinator/wawancara`):** Penjadwalan wawancara multi-pewawancara dengan **deteksi bentrok 7 arah** (kuliah peserta, kuliah pewawancara, jadwal mengajar, wawancara lain, ruangan, upgrading, dan praktikum).
- **Upgrading (`/koordinator/upgrading`):** Terbitkan sesi upgrading massal per periode beserta *preview* bentrok peserta.
- **Rekap Nilai & SPK SAW (`/koordinator/nilai`):**
  - Kriteria & bobot dinamis (**1–10 kriteria**, tipe *Benefit* / *Cost*, total bobot wajib `100%`, nilai maksimum fleksibel & mendukung desimal).
  - Tabel dengan kolom `Mahasiswa` *sticky* untuk banyak kriteria.
  - Modal detail **Perhitungan SAW** (*Peringkat*, *Matriks Nilai X*, *Normalisasi R*, pembagi `max/min`, skor akhir `V`).
  - Penetapan status kelulusan, pengumuman hasil ke peserta, dan ekspor CSV.
- **Jadwal Praktikum (`/koordinator/praktikum`):** Kelola semester & sesi praktikum bertanggal (kuota `min–max` 1–50, bobot 1–6 SKS, semester mata kuliah), atur/ganti asisten (*backup* hari H), sesuaikan **SKS aktual** asisten (jika hadir sebagian), dan tandai pertemuan selesai.
- **Jadwal Mengajar (`/koordinator/jadwal`):** Koordinator dapat memilih jadwal mengajar praktikum dan mengelola jadwal kuliah pribadinya.

### Kepala Laboratorium
- **Pengesahan Jadwal (`/kepala/pengesahan`):** Tinjau daftar pertemuan per semester, lihat daftar asisten dalam modal **grid kartu 2 kolom** lengkap dengan foto profil & status SKS, kirim/ubah/batalkan catatan revisi ke Koordinator, serta sahkan & kunci jadwal semester.
- **Rekap Honorarium (`/kepala/rekap`):** Atur tarif per SKS, hitung honorarium otomatis (`Σ SKS aktual × tarif/SKS`), **Cetak PDF** dengan kop surat lab, dan ekspor **CSV**.
- **Audit Log:** Riwayat perubahan data penting sistem (*read-only*).

### Admin
- **Manajemen Akun (`/admin/akun`):** Tab *Akun Aktif*, *Menunggu Aktivasi* (`Pending`), dan *Nonaktif*.
- Aktivasi atau tolak pendaftar publik (menolak/menghapus akun otomatis membersihkan file PDF & foto profil di Storage).
- Tambah akun, edit identitas/peran, reset password, serta nonaktifkan/aktifkan kembali akun tanpa merusak arsip semester yang sudah disahkan.
- **Audit Log:** Pemantauan seluruh aktivitas sensitif.

### Semua Peran
- **Pengaturan Akun & Foto Profil:** Ubah nama, email, dan kata sandi (otomatis mencabut sesi di perangkat lain). Unggah/hapus foto profil dengan **cropper lingkaran interaktif** (*pure HTML `<canvas>` + Pointer Events*, *drag*, *zoom* `1×–3×`, *reset*, dan kompresi otomatis `512×512` WebP).
- **Notifikasi In-App:** Pembaruan status berkas, wawancara, upgrading, revisi, dan pengesahan.

---

## Sorotan Keamanan

- **Zero Direct PostgREST Exposure:** Seluruh 18 tabel `public` mengaktifkan **Row-Level Security (RLS)** *default-deny* dan mencabut (`REVOKE ALL`) hak akses `PUBLIC`, `anon`, serta `authenticated`.
- **Autentikasi Sesi Revocable:** Token opaque acak **256-bit CSPRNG** disimpan sebagai digest **SHA-256** di `public.user_sessions` (TTL 24 jam) dan dicabut seketika saat logout, ganti/reset password, ubah role, nonaktifkan, atau hapus akun.
- **Password Hashing:** `PBKDF2-HMAC-SHA256` (`100.000` iterasi, salt acak 16 byte per akun, perbandingan *constant-time*) + dummy hash untuk mencegah enumerasi akun.
- **Distributed Rate Limiting:** Persisten di tabel `public.rate_limits` (login, registrasi publik, unggah avatar, ubah jadwal, ganti password, & pratinjau PDF).
- **Validasi Berkas Ketat (Magic Bytes):**
  - PDF (`berkas-pdf`): batas `5 MB`, cek header `%PDF-1.x / 2.x` + `%%EOF`, blokir ekstensi ganda berbahaya, stream ulang dengan guard IDOR & header `Content-Security-Policy: default-src 'none'; sandbox`.
  - Avatar (`avatars`): batas `2 MB`, cek magic bytes JPEG/PNG/WebP, menolak SVG/HTML, disimpan di bucket **privat** dengan key `<user_id>/<uuid>.<ext>`, disajikan melalui **1 batch Signed URL (TTL 1 jam)** per respons.
- **Transaksi Atomik & Kunci Arsip:** Menggunakan `pg_advisory_xact_lock`, `FOR SHARE`, serta trigger PostgreSQL untuk mencegah *race condition* dan melindungi arsip periode *Selesai* / semester *Disahkan*.
- **Proteksi Frontend:** Header **Content-Security-Policy (CSP)** ketat ([frontend/vercel.json](frontend/vercel.json) & [frontend/vite.config.js](frontend/vite.config.js)), *allowlist* URL avatar (`isSafeAvatarUrl`), dan netralisasi **CSV Formula Injection**.

---

## Struktur Direktori

```text
.
├── README.md
├── API_CONTRACT.md                          # Spesifikasi lengkap 57 endpoint REST API
├── backend/
│   ├── README.md                            # Dokumentasi arsitektur & konfigurasi backend Supabase
│   ├── migrations/
│   │   ├── 001_init_rekrutaslab_schema.sql
│   │   ├── ...
│   │   └── 017_user_avatar.sql              # 17 migrasi PostgreSQL (3NF, RPC, trigger, storage)
│   └── functions/
│       └── api/
│           ├── deno.json                    # Import map (@supabase/supabase-js@2.95.0)
│           ├── security.ts                  # Crypto, validasi magic bytes PDF/avatar, CORS
│           ├── db.ts                        # Admin client, signed URL batching, DTO mapper
│           └── index.ts                     # Router utama Edge Function (v14)
└── frontend/
    ├── index.html
    ├── package.json
    ├── vite.config.js                       # Konfigurasi Vite + header keamanan/CSP dev & preview
    ├── tailwind.config.js
    ├── postcss.config.js
    ├── vercel.json                          # SPA rewrite + security & CSP headers produksi
    ├── .env.example
    ├── public/
    └── src/
        ├── App.jsx                          # Routing berbasis RBAC (RequireRole / GuestOnly)
        ├── context/
        │   └── AppContext.jsx               # State workspace, auth, period/semester & mutasi
        ├── services/
        │   ├── httpClient.js                # Fetch wrapper (Bearer token, timeout, auto 401)
        │   ├── api.js                       # Dual-mode adapter (Supabase REST / localStorage)
        │   └── fileStorage.js               # Penyimpanan blob PDF di IndexedDB (mode lokal)
        ├── utils/
        │   ├── security.js                  # Validasi UNAND, magic bytes, CSP URL, CSV escape
        │   └── saw.js                       # Mesin perhitungan SPK SAW dinamis
        ├── components/                      # Layout, UI, AvatarCropModal, ProfileModal, dll.
        └── pages/
            ├── LandingPage.jsx
            ├── PublicPendaftaranPage.jsx
            ├── LoginPage.jsx
            ├── mahasiswa/                   # StatusSeleksiPage, PemilihanJadwalPage
            ├── koordinator/                 # DashboardMaster, Verifikasi, Wawancara, Upgrading, Nilai, Praktikum
            ├── kepala/                      # PengesahanJadwalPage, RekapHonorariumPage
            └── admin/                       # KelolaAkunPage
```

---

## Menjalankan Secara Lokal

### Prasyarat
- **Node.js** `>= 18` & **npm**

### 1. Clone & Install Dependensi
```bash
git clone https://github.com/Ghezy123/Sistem-Rekrut-Aslab-LSD.git
cd Sistem-Rekrut-Aslab-LSD/frontend
npm install
```

### 2. Konfigurasi Environment
Salin `.env.example` menjadi `.env` di dalam folder `frontend/`:

```bash
cp .env.example .env
```

Isi variabel berikut:
```env
VITE_API_BASE_URL=https://<project-ref>.supabase.co/functions/v1/api
VITE_REQUEST_TIMEOUT_MS=15000
```

> **Mode offline (pengembangan lokal):** kosongkan `VITE_API_BASE_URL` untuk menjalankan aplikasi tanpa backend (data tersimpan di `localStorage` & PDF di `IndexedDB`). Untuk build produksi (`npm run build`), `VITE_API_BASE_URL` wajib diisi.

### 3. Jalankan Dev Server
```bash
npm run dev
```

Perintah lainnya di dalam `frontend/`:
- `npm run build` — build bundle produksi ke `frontend/dist/`.
- `npm run preview` — pratinjau hasil build produksi secara lokal.

---

## Setup Backend & Deployment

1. **Database & Storage (Supabase):**
   - Buat proyek Supabase (PostgreSQL 17).
   - Jalankan file SQL di `backend/migrations/` secara berurutan dari `001` hingga `017`.
   - Deploy Edge Function `backend/functions/api` dengan nama `api` (`entrypoint: index.ts`, `import_map: deno.json`, `verify_jwt: false` karena autentikasi sesi dikelola sendiri di Edge Function).
   - *(Opsional)* Tambahkan secret `ALLOWED_ORIGINS` jika memakai custom domain, dan `DISABLE_LOCAL_ORIGINS=true` untuk memblokir origin `localhost` di produksi.
   - Akun **Admin awal** dibuat melalui migrasi `004_seed_initial_data.sql` (ter-hash `PBKDF2-SHA256`). Segera ganti kata sandi awal setelah login pertama.
2. **Frontend (Vercel):**
   - Import repositori GitHub dan atur **Root Directory** ke `frontend`.
   - Tambahkan Environment Variables: `VITE_API_BASE_URL` dan `VITE_REQUEST_TIMEOUT_MS=15000`.
   - Pastikan domain Supabase proyekmu sesuai dengan direktif `img-src` dan `connect-src` di [frontend/vercel.json](frontend/vercel.json).

---

## Dokumentasi Terkait

- [API_CONTRACT.md](API_CONTRACT.md) — Daftar lengkap 57 endpoint REST API, parameter, format respons, & aturan validasi.
- [backend/README.md](backend/README.md) — Detail migrasi database, arsitektur keamanan backend, & konfigurasi CORS Supabase.

---

Dikembangkan untuk **Laboratory of System Development (LSD)** · FTI Universitas Andalas.
