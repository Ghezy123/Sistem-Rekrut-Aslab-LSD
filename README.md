# RekrutAslab

Sistem informasi berbasis web untuk mengelola **Open Recruitment (OR)**, **penjadwalan praktikum**, dan **verifikasi dokumen praktikum asisten** di **Laboratory of System Development (LSD)** — Fakultas Teknologi Informasi, Universitas Andalas.

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Vercel-000000?style=flat&logo=vercel)](https://sistem-rekrut-aslab-lsd.vercel.app)
[![React](https://img.shields.io/badge/React-18.3-61DAFB?style=flat&logo=react&logoColor=000)](https://react.dev)
[![Vite](https://img.shields.io/badge/Vite-5.4-646CFF?style=flat&logo=vite&logoColor=fff)](https://vitejs.dev)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-3.4-06B6D4?style=flat&logo=tailwindcss&logoColor=fff)](https://tailwindcss.com)
[![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL%2017-3ECF8E?style=flat&logo=supabase&logoColor=fff)](https://supabase.com)

**Demo Produksi:** https://sistem-rekrut-aslab-lsd.vercel.app

---

## Ringkasan

**RekrutAslab** memisahkan dua siklus operasional lab secara independen (*decoupled*):

1. **Siklus Open Recruitment (OR)** — dikelola per **Periode OR** (`periods`), mencakup pendaftaran publik (validasi NIM semester 3–5), unggah berkas PDF & Scan KRS (OCR), aktivasi akun, verifikasi berkas & catatan internal, penjadwalan wawancara multi-pewawancara, upgrading massal, penilaian berbasis **SPK SAW dinamis**, dan pengumuman kelulusan.
2. **Siklus Praktikum** — dikelola per **Semester Praktikum** (`semesters`), mencakup sesi praktikum bertanggal (dengan batas tanggal & jam selesai WIB), pemilihan/penugasan asisten dengan deteksi bentrok & aturan angkatan NIM, konfirmasi pertemuan selesai, unggah **3 dokumen praktikum per mata kuliah** oleh Koordinator Lab, serta **verifikasi & revisi per mata kuliah** oleh Kepala Lab.

---

## Arsitektur

```mermaid
graph LR
    Client["Browser React + Vite"] -->|REST API + Bearer Token| API["Supabase Edge Function api"]
    API -->|Service Role Atomic RPC| DB["PostgreSQL 17 · 3NF + RLS"]
    API -->|Stream PDF Anti-IDOR| PDF["Private Bucket berkas-pdf"]
    API -->|Stream Dokumen 20 MB| DOC["Private Bucket praktikum-docs"]
    API -->|Upload dan Batch Sign| AV["Private Bucket avatars"]
    API -->|OCR KRS| GEM["Gemini API"]
    Client -->|Signed URL 1 Jam via CDN| AV
```

| Lapisan | Teknologi |
|---|---|
| **Frontend** | React 18, React Router v6, Vite 5, Tailwind CSS 3, Lucide React |
| **Backend API** | Supabase Edge Function (`api`, Deno TypeScript, REST API) |
| **Database** | PostgreSQL 17 — 21 migrasi SQL (20 tabel aktif 3NF), RPC atomik, trigger pengunci arsip |
| **Storage** | Supabase Storage privat (`berkas-pdf` 5 MB, `avatars` 2 MB, & `praktikum-docs` 20 MB) |
| **OCR KRS** | Google Gemini API (`gemini-3.5-flash-lite`) di Edge Function untuk ekstraksi jadwal PDF/Gambar/DOCX |
| **Deployment** | Frontend di **Vercel** (`Root Directory: frontend`), Backend di **Supabase** (`ap-southeast-1`) |
| **Fallback Dev** | *Dual-mode adapter* (`localStorage` + `IndexedDB`) jika `VITE_API_BASE_URL` dikosongkan |

---

## Fitur Utama per Peran

### Publik (Pra-Login)
- Landing page & informasi status periode OR aktif (`/`).
- Pendaftaran mandiri pendaftar baru (`/daftar`) dengan validasi NIM UNAND (10 digit angka, khusus mahasiswa **semester 3–5** pada periode aktif) & email `@student.unand.ac.id`.
- Unggah **CV** & **Transkrip Nilai** berformat PDF asli (maks. 5 MB), serta input jadwal kuliah (KRS) secara manual maupun otomatis via **Scan KRS (OCR)** (PDF / gambar JPG-PNG-WebP / DOCX) yang tetap dapat disunting.

### Mahasiswa / Asisten Lab
- **Status Seleksi (`/mahasiswa/status`):** Pantau progres berkas, jadwal & konfirmasi wawancara (*Hadir* / *Reschedule*), jadwal upgrading massal, hasil kelulusan, riwayat lintas periode, pratinjau berkas PDF, dan daftar ulang saat periode baru dibuka (mendukung Scan KRS OCR).
- **Pemilihan Jadwal Mengajar (`/mahasiswa/jadwal`):** Khusus Aslab aktif (lulus OR atau ditambahkan langsung oleh Admin). Dilengkapi validasi bentrok praktikum, peringatan bentrok kuliah (konfirmasi 1 klik), aturan semester berbasis 2 digit awal NIM, kuota `min–max`, dan *auto-lock* otomatis saat sesi dimulai (WIB).
- **Jadwal Kuliah Saya:** Ubah jadwal kuliah pribadi kapan saja (manual atau Scan KRS OCR) dengan deteksi bentrok otomatis terhadap agenda lab aktif.

### Koordinator Lab
- **Periode OR (`/koordinator/dashboard`):** Buat, ubah, perpanjang *deadline*, *auto-close* otomatis saat melewati tanggal tutup (WIB), dan tandai periode selesai (*terkunci permanen*).
- **Verifikasi Berkas (`/koordinator/verifikasi`):** Pratinjau PDF CV & Transkrip langsung di modal, bandingkan jadwal kuliah awal vs aktif, tambahkan **catatan/feedback internal** (tersembunyi dari mahasiswa), dan setujui/tolak berkas.
- **Wawancara (`/koordinator/wawancara`):** Penjadwalan wawancara multi-pewawancara dengan **deteksi bentrok 7 arah** (kuliah peserta, kuliah pewawancara, jadwal mengajar, wawancara lain, ruangan, upgrading, dan praktikum), opsi tetap menjadwalkan saat peserta bentrok via konfirmasi popup berlapis, serta **catatan/feedback internal** wawancara.
- **Upgrading (`/koordinator/upgrading`):** Terbitkan sesi upgrading massal per periode beserta *preview* bentrok peserta.
- **Rekap Nilai & SPK SAW (`/koordinator/nilai`):**
  - Kriteria & bobot dinamis (**1–10 kriteria**, tipe *Benefit* / *Cost*, total bobot wajib `100%`, nilai maksimum fleksibel & mendukung desimal), lengkap dengan akses cepat baca catatan internal berkas/wawancara.
  - Tabel dengan kolom `Mahasiswa` *sticky* untuk banyak kriteria.
  - Modal detail **Perhitungan SAW** (*Peringkat*, *Matriks Nilai X*, *Normalisasi R*, pembagi `max/min`, skor akhir `V`).
  - Penetapan status kelulusan, pengumuman hasil ke peserta, dan ekspor CSV.
- **Jadwal Praktikum (`/koordinator/praktikum`):** Alur 2 level (**Master Mata Kuliah** → **Daftar Pertemuan**). Buat mata kuliah sekali (`Kode MK`, `Nama`, `Smt 1–8`), lalu tambah pertemuan per kelas (`Kelas A–E`, nomor **`Pertemuan Ke-`** otomatis urut per kelas, bobot **1–6 SKS per pertemuan**, tanggal non-lampau, kuota `min–max` 1–50), atur/ganti asisten (*backup* hari H), konfirmasi pertemuan selesai (setelah jam selesai WIB terlewati), dan unggah/pratinjau **3 dokumen wajib per mata kuliah** (*Laporan Data Praktikum*, *Rekap Absensi Praktikan*, *Kumpulan Modul Praktikum* — maks. 20 MB format PDF/DOCX/ZIP).
- **Jadwal Mengajar (`/koordinator/jadwal`):** Koordinator dapat memilih jadwal mengajar praktikum dan mengelola jadwal kuliah pribadinya.

### Kepala Laboratorium
- **Verifikasi Jadwal & Dokumen (`/kepala/pengesahan`):** Tinjau jadwal semester yang dikelompokkan **per mata kuliah** (gabungan kelas A–E dalam satu grup), cek daftar pertemuan (`Pertemuan Ke-N`) & modal kartu asisten (dengan foto profil), pratinjau langsung (PDF/DOCX/ZIP) maupun unduh 3 dokumen praktikum dari Koordinator Lab, kirim/ubah/batalkan catatan revisi per mata kuliah, serta setujui mata kuliah (semester otomatis disahkan & terkunci setelah seluruh mata kuliah disetujui).
- **Audit Log:** Riwayat perubahan data penting sistem (*read-only*) dengan filter rentang tanggal, pemisahan per hari, dan indikator log baru.

### Admin
- **Manajemen Akun (`/admin/akun`):** Tab *Akun Aktif*, *Menunggu Aktivasi* (`Pending`), dan *Nonaktif*.
- Aktivasi atau tolak pendaftar publik (menolak/menghapus akun otomatis membersihkan file PDF & foto profil di Storage serta mencabut dari daftar pewawancara/kelas aktif).
- Tambah akun, edit identitas/peran, reset password, serta nonaktifkan/aktifkan kembali akun tanpa merusak arsip periode selesai maupun mata kuliah yang sudah disetujui.
- **Audit Log:** Pemantauan seluruh aktivitas sensitif dengan filter tanggal dan indikator log belum dibaca.

### Semua Peran
- **Pengaturan Akun & Foto Profil:** Ubah nama, email, dan kata sandi (otomatis mencabut sesi di perangkat lain). Unggah/hapus foto profil dengan **cropper lingkaran interaktif** (*pure HTML `<canvas>` + Pointer Events*, *drag*, *zoom* `1×–3×`, *reset*, dan kompresi otomatis `512×512` WebP).
- **Popup Peringatan Berlapis (`AlertPopupModal`) & Notifikasi In-App:** Error validasi/bentrok di dalam modal tampil sebagai dialog lapis kedua agar langsung terlihat tanpa perlu *scroll*; pembaruan status berkas, wawancara, upgrading, revisi, dan persetujuan dikirim lewat notifikasi in-app.

---

## Sorotan Keamanan

- **Zero Direct PostgREST Exposure:** Seluruh tabel `public` mengaktifkan **Row-Level Security (RLS)** *default-deny* dan mencabut (`REVOKE ALL`) hak akses `PUBLIC`, `anon`, serta `authenticated`.
- **Autentikasi Sesi Revocable:** Token opaque acak **256-bit CSPRNG** disimpan sebagai digest **SHA-256** di `public.user_sessions` (TTL 24 jam) dan dicabut seketika saat logout, ganti/reset password, ubah role, nonaktifkan, atau hapus akun.
- **Password Hashing:** `PBKDF2-HMAC-SHA256` (`100.000` iterasi, salt acak 16 byte per akun, perbandingan *constant-time*) + dummy hash untuk mencegah enumerasi akun.
- **Distributed Rate Limiting:** Persisten di tabel `public.rate_limits` (login, registrasi publik, Scan KRS OCR, unggah avatar, unggah dokumen praktikum, ubah jadwal, ganti password, & pratinjau PDF).
- **Validasi Berkas Ketat (Magic Bytes):**
  - PDF (`berkas-pdf`): batas `5 MB`, cek header `%PDF-1.x / 2.x` + `%%EOF`, blokir ekstensi ganda berbahaya, stream ulang dengan guard IDOR & header `Content-Security-Policy: default-src 'none'; sandbox`.
  - Dokumen Praktikum (`praktikum-docs`): batas `20 MB` (`PDF / DOCX / ZIP`), validasi magic bytes (`%PDF-` / `PK..` ZIP/DOCX), akses & pratinjau melalui Edge Function berautentikasi (anti-IDOR).
  - Avatar (`avatars`): batas `2 MB`, cek magic bytes JPEG/PNG/WebP, menolak SVG/HTML, disimpan di bucket **privat** dengan key `<user_id>/<uuid>.<ext>`, disajikan melalui **1 batch Signed URL (TTL 1 jam)** per respons.
- **Transaksi Atomik & Kunci Arsip:** Menggunakan `pg_advisory_xact_lock`, `FOR SHARE`, guard WIB di SQL/Edge Function (`is_class_ended_wib`), serta trigger PostgreSQL untuk mencegah *race condition* dan melindungi arsip periode *Selesai* / mata kuliah & semester *Disahkan*.
- **Proteksi Frontend:** Header **Content-Security-Policy (CSP)** ketat ([frontend/vercel.json](frontend/vercel.json) & [frontend/vite.config.js](frontend/vite.config.js)), *allowlist* URL avatar (`isSafeAvatarUrl`), dan netralisasi **CSV Formula Injection**.

---

## Struktur Direktori

```text
.
├── README.md
├── API_CONTRACT.md                          # Spesifikasi kontrak REST API
├── backend/
│   ├── README.md                            # Dokumentasi arsitektur & konfigurasi backend Supabase
│   ├── migrations/
│   │   ├── 001_init_rekrutaslab_schema.sql
│   │   ├── ...
│   │   └── 021_per_meeting_sks.sql          # 21 migrasi PostgreSQL (20 tabel aktif 3NF)
│   └── functions/
│       └── api/
│           ├── deno.json                    # Import map (@supabase/supabase-js@2.95.0)
│           ├── security.ts                  # Crypto, validasi magic bytes PDF/dokumen/avatar, CORS
│           ├── db.ts                        # Admin client, signed URL batching, DTO mapper
│           └── index.ts                     # Router utama Edge Function (`api`)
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
        ├── components/                      # Layout, UI, AlertPopupModal, CourseDocsModal, AvatarCropModal, ProfileModal, dll.
        └── pages/
            ├── LandingPage.jsx
            ├── PublicPendaftaranPage.jsx
            ├── LoginPage.jsx
            ├── mahasiswa/                   # StatusSeleksiPage, PemilihanJadwalPage
            ├── koordinator/                 # DashboardMaster, Verifikasi, Wawancara, Upgrading, Nilai, Praktikum
            ├── kepala/                      # PengesahanJadwalPage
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
   - Jalankan file SQL di `backend/migrations/` secara berurutan dari `001` hingga `021`.
   - Deploy Edge Function `backend/functions/api` dengan nama `api` (`entrypoint: index.ts`, `import_map: deno.json`, `verify_jwt: false` karena autentikasi sesi dikelola sendiri di Edge Function).
   - Tambahkan secret `GEMINI_API_KEY` di Supabase Edge Function Secrets untuk mengaktifkan fitur **Scan KRS (OCR)**. *(Opsional)* Tambahkan `ALLOWED_ORIGINS` jika memakai custom domain, dan `DISABLE_LOCAL_ORIGINS=true` untuk memblokir origin `localhost` di produksi.
   - Akun **Admin awal** dibuat melalui migrasi `004_seed_initial_data.sql` (ter-hash `PBKDF2-SHA256`). Segera ganti kata sandi awal setelah login pertama.
2. **Frontend (Vercel):**
   - Import repositori GitHub dan atur **Root Directory** ke `frontend`.
   - Tambahkan Environment Variables: `VITE_API_BASE_URL` dan `VITE_REQUEST_TIMEOUT_MS=15000`.
   - Pastikan domain Supabase proyekmu sesuai dengan direktif `img-src` dan `connect-src` di [frontend/vercel.json](frontend/vercel.json).

---

## Dokumentasi Terkait

- [API_CONTRACT.md](API_CONTRACT.md) — Daftar lengkap endpoint REST API, parameter, format respons, & aturan validasi.
- [backend/README.md](backend/README.md) — Detail migrasi database, arsitektur keamanan backend, & konfigurasi CORS Supabase.

---

Dikembangkan untuk **Laboratory of System Development (LSD)** · FTI Universitas Andalas.
