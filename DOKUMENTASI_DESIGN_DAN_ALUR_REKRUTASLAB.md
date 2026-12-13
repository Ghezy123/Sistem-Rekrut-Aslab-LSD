# Dokumentasi Tahap Design & Alur Proses Bisnis — RekrutAslab

Dokumen ini merangkum rancangan basis data (**20 tabel aktif PostgreSQL 17**, ternormalisasi **3NF**, hasil migrasi `001` s.d. `021`) beserta penjelasan **entitas, seluruh atribut, relasi, kardinalitas**, serta **alur proses bisnis end-to-end** sistem **RekrutAslab** (Laboratory of System Development — FTI Universitas Andalas).

---

## Bagian 1 — Penjelasan Entitas & Atribut (20 Tabel Aktif)

Sistem memisahkan dua siklus operasional utama secara independen (*decoupled*):
1. **Siklus Open Recruitment (OR)** — terikat pada `periods`.
2. **Siklus Praktikum** — terikat pada `semesters`.

### 1.1 `periods`
Menyimpan master periode **Open Recruitment (OR)** asisten laboratorium.
- `id` (`uuid`, PK) — Identifier unik periode OR.
- `nama` (`text`, NOT NULL, 1–60 karakter) — Nama periode (mis. `"Ganjil 2026/2027"`).
- `label` (`text`, NOT NULL, 1–90 karakter) — Label tampilan periode.
- `tanggal_mulai` (`date`, NOT NULL) — Tanggal pembukaan pendaftaran.
- `tanggal_tutup` (`date`, NOT NULL, `>= tanggal_mulai`) — Batas akhir pendaftaran (auto-close otomatis berdasarkan waktu WIB).
- `tanggal_tutup_awal` (`date`, NULL) — Tanggal tutup awal sebelum diperpanjang (jika pernah di-extend).
- `extended_count` (`integer`, NOT NULL, default `0`) — Jumlah berapa kali deadline diperpanjang.
- `catatan_perpanjangan` (`text`, NOT NULL, max 160) — Alasan perpanjangan deadline.
- `status` (`text`, NOT NULL) — Status periode (`'Dibuka'` | `'Ditutup'`).
- `is_finalized` (`boolean`, NOT NULL, default `false`) — Penanda periode sudah dikunci permanen sebagai arsip (wajib `status = 'Ditutup'`).
- `finalized_at` (`timestamptz`, NULL) — Waktu finalisasi periode.
- `created_at`, `updated_at` (`timestamptz`, NOT NULL) — Timestamp pembuatan & pembaruan.

### 1.2 `semesters`
Menyimpan master **Semester Praktikum** (terpisah dari periode OR).
- `id` (`uuid`, PK) — Identifier unik semester.
- `nama` (`text`, NOT NULL, 1–60 karakter) — Nama semester (dipakai juga untuk menghitung semester berjalan mahasiswa dari 2 digit awal NIM).
- `tanggal_mulai` (`date`, NULL) — Tanggal mulai semester praktikum.
- `tanggal_selesai` (`date`, NULL, `>= tanggal_mulai`) — Tanggal selesai semester praktikum.
- `created_at`, `updated_at` (`timestamptz`, NOT NULL) — Timestamp audit baris.

### 1.3 `users`
Menyimpan seluruh akun pengguna lintas peran (`mahasiswa`, `koordinator`, `kepala`, `admin`).
- `id` (`uuid`, PK) — Identifier unik akun.
- `nim_nip` (`text`, NOT NULL, 4–24 alfanumerik) — NIM (10 digit untuk mahasiswa UNAND) atau NIP/ID staf.
- `nama` (`text`, NOT NULL, 1–80 karakter) — Nama lengkap pengguna.
- `email` (`text`, NOT NULL, lowercase, max 100) — Alamat email (`@student.unand.ac.id` untuk pendaftar mahasiswa).
- `role` (`text`, NOT NULL) — Peran RBAC (`'mahasiswa'` | `'koordinator'` | `'kepala'` | `'admin'`).
- `status` (`text`, NOT NULL, default `'Aktif'`) — Status akun (`'Aktif'` | `'Pending'` | `'Nonaktif'`).
- `password_salt` (`text`, NOT NULL) — Salt acak 16 byte per akun untuk `PBKDF2-HMAC-SHA256`.
- `password_hash` (`text`, NOT NULL) — Hash kata sandi (100.000 iterasi).
- `pending_period_id` (`uuid`, FK → `periods.id`, NULL) — Referensi periode OR saat pendaftar baru masih berstatus `Pending`.
- `tanggal_daftar` (`text`, NULL) — Tanggal pendaftaran akun publik.
- `is_direct_aslab` (`boolean`, NOT NULL, default `false`) — Penanda Aslab yang ditambahkan langsung oleh Admin tanpa melalui seleksi OR.
- `schedules_updated_at` (`timestamptz`, NULL) — Waktu terakhir pengguna memperbarui jadwal kuliah pribadi.
- `schedules_change_reason` (`text`, NOT NULL, max 200) — Alasan perubahan jadwal kuliah pribadi.
- `avatar_path` (`text`, NULL) — Path objek foto profil di private bucket `avatars` (`<user_id>/<uuid>.<ext>`).
- `created_at`, `updated_at` (`timestamptz`, NOT NULL) — Timestamp audit baris.

### 1.4 `user_sessions`
Menyimpan sesi autentikasi aktif yang dapat dicabut (*revocable*).
- `token_hash` (`text`, PK, SHA-256 hex 64 karakter) — Digest dari opaque bearer token 256-bit.
- `user_id` (`uuid`, FK → `users.id`, NOT NULL) — Pemilik sesi.
- `expires_at` (`timestamptz`, NOT NULL) — Batas kedaluwarsa sesi (TTL 24 jam).
- `created_at` (`timestamptz`, NOT NULL) — Waktu login.

### 1.5 `user_schedules`
Menyimpan **jadwal kuliah pribadi aktif** milik mahasiswa/aslab/koordinator (KRS berjalan).
- `id` (`uuid`, PK) — Identifier unik baris jadwal kuliah.
- `user_id` (`uuid`, FK → `users.id`, NOT NULL) — Pemilik jadwal kuliah.
- `mata_kuliah` (`text`, NOT NULL, 1–80 karakter) — Nama mata kuliah.
- `hari` (`text`, NOT NULL) — Hari kuliah (`Senin`–`Sabtu`).
- `jam_mulai` (`text`, NOT NULL, `HH:MM`) — Jam mulai kuliah.
- `jam_selesai` (`text`, NOT NULL, `HH:MM`, `> jam_mulai`) — Jam selesai kuliah.
- `created_at`, `updated_at` (`timestamptz`, NOT NULL) — Timestamp audit baris.

### 1.6 `applications`
Menyimpan lamaran/pendaftaran seorang mahasiswa pada satu periode OR (unik per `(user_id, periode_id)`).
- `id` (`uuid`, PK) — Identifier unik pendaftaran.
- `user_id` (`uuid`, FK → `users.id`, NOT NULL) — Pendaftar.
- `periode_id` (`uuid`, FK → `periods.id`, NOT NULL) — Periode OR tujuan.
- `status_berkas` (`text`, NOT NULL) — Status verifikasi berkas (`'Menunggu Verifikasi'` | `'Terverifikasi'` | `'Tidak Lolos'`).
- `catatan_berkas` (`text`, NOT NULL, max 200) — Catatan penolakan/verifikasi yang dapat dilihat pendaftar.
- `feedback_berkas` (`text`, NOT NULL, max 500) — **Catatan/feedback internal** Koordinator saat memeriksa berkas (tidak ditampilkan ke mahasiswa; dipakai sebagai referensi saat penilaian).
- `feedback_wawancara` (`text`, NOT NULL, max 500) — **Catatan/feedback internal** Koordinator saat wawancara (tidak ditampilkan ke mahasiswa).
- `cv_storage_path`, `cv_file_name`, `cv_file_size` (`<= 5 MB`), `cv_size_label`, `cv_uploaded_at` — Metadata file CV PDF di private bucket `berkas-pdf`.
- `transkrip_storage_path`, `transkrip_file_name`, `transkrip_file_size` (`<= 5 MB`), `transkrip_size_label`, `transkrip_uploaded_at` — Metadata file Transkrip Nilai PDF di private bucket `berkas-pdf`.
- `initial_schedules` (`jsonb`, NOT NULL) — Snapshot jadwal kuliah awal saat pertama mendaftar (untuk perbandingan perubahan jadwal).
- `wawancara` (`jsonb`, NULL) — Data jadwal wawancara peserta (tanggal, jam, ruang, daftar pewawancara, status kehadiran/reschedule, alasan override bentrok).
- `upgrading` (`jsonb`, NULL) — Referensi/status jadwal upgrading peserta.
- `nilai_wawancara`, `nilai_latihan`, `nilai_tb` (`smallint`, 0–100, NULL) — Kolom nilai legacy untuk kompatibilitas backward dengan sistem kriteria dinamis.
- `status_kelulusan` (`text`, NOT NULL) — Keputusan kelulusan (`''` | `'Lulus'` | `'Tidak Lulus'`).
- `last_announced_status` (`text`, NOT NULL) — Status kelulusan terakhir yang diumumkan.
- `diumumkan` (`boolean`, NOT NULL, default `false`) — Penanda apakah hasil kelulusan sudah dipublikasikan ke mahasiswa.
- `tanggal_daftar` (`text`, NOT NULL) — Tanggal pengajuan lamaran.
- `created_at`, `updated_at` (`timestamptz`, NOT NULL) — Timestamp audit baris.

### 1.7 `student_schedules`
Menyimpan jadwal kuliah yang dikirimkan saat pendaftaran pada periode OR tertentu (sebelum/selain sinkronisasi ke `user_schedules`).
- `id` (`uuid`, PK) — Identifier unik baris jadwal.
- `application_id` (`uuid`, FK → `applications.id`, NOT NULL) — Referensi lamaran terkait.
- `mata_kuliah` (`text`, NOT NULL, 1–80) — Nama mata kuliah.
- `hari` (`text`, NOT NULL) — Hari (`Senin`–`Sabtu`).
- `jam_mulai` (`text`, NOT NULL, `HH:MM`) — Jam mulai.
- `jam_selesai` (`text`, NOT NULL, `HH:MM`, `> jam_mulai`) — Jam selesai.

### 1.8 `period_criteria`
Menyimpan konfigurasi **kriteria SPK SAW dinamis** per periode OR (1–10 kriteria, total bobot = 100%).
- `id` (`uuid`, PK) — Identifier unik kriteria.
- `periode_id` (`uuid`, FK → `periods.id`, NOT NULL) — Periode OR pemilik kriteria.
- `kode` (`text`, NOT NULL, format `C1`–`C10`, unik per `periode_id`) — Kode kriteria.
- `nama` (`text`, NOT NULL, 1–50) — Nama kriteria (mis. *Wawancara*, *Latihan*, *Tugas Besar*).
- `tipe` (`text`, NOT NULL, default `'benefit'`) — Jenis kriteria (`'benefit'` | `'cost'`).
- `bobot` (`smallint`, NOT NULL, 1–100) — Persentase bobot kriteria.
- `nilai_maks` (`numeric(10,2)`, NOT NULL, default `100`) — Batas nilai maksimum input kriteria.
- `urutan` (`smallint`, NOT NULL, 1–10) — Urutan tampil kolom di tabel penilaian.
- `legacy_field` (`text`, NULL) — Pemetaan ke kolom legacy (`nilaiWawancara` | `nilaiLatihan` | `nilaiTB`) jika ada.
- `created_at`, `updated_at` (`timestamptz`, NOT NULL) — Timestamp audit baris.

### 1.9 `application_scores`
Tabel relasi (*junction*) nilai tiap pendaftar pada setiap kriteria SPK SAW.
- `application_id` (`uuid`, PK+FK → `applications.id`, NOT NULL) — Lamaran yang dinilai.
- `criterion_id` (`uuid`, PK+FK → `period_criteria.id`, NOT NULL) — Kriteria yang dinilai.
- `nilai` (`numeric(10,2)`, NOT NULL, `0–100000`) — Skor numerik (mendukung desimal).
- `updated_at` (`timestamptz`, NOT NULL) — Waktu terakhir nilai diubah.

### 1.10 `period_upgrading_schedules`
Menyimpan sesi **Upgrading & Magang** massal untuk peserta yang lolos berkas pada suatu periode OR.
- `id` (`uuid`, PK) — Identifier unik jadwal upgrading.
- `periode_id` (`uuid`, FK → `periods.id`, NOT NULL) — Periode OR terkait.
- `judul` (`text`, NOT NULL, default `'Upgrading & Magang'`) — Nama sesi upgrading.
- `tanggal` (`date`, NOT NULL) — Tanggal pelaksanaan.
- `jam_mulai`, `jam_selesai` (`text`, NOT NULL, `HH:MM`) — Rentang waktu pelaksanaan.
- `ruang` (`text`, NOT NULL) — Lokasi/ruangan.
- `catatan` (`text`, NOT NULL, max 200) — Catatan tambahan sesi.
- `override_reason` (`text`, NOT NULL, max 200) — Catatan override jika tetap dijadwalkan saat ada bentrok.
- `created_by` (`uuid`, FK → `users.id`, NULL) — Koordinator pembuat jadwal.
- `created_at`, `updated_at` (`timestamptz`, NOT NULL) — Timestamp audit baris.

### 1.11 `courses`
Menyimpan **master mata kuliah praktikum per semester** agar Koordinator cukup membuat mata kuliah sekali saja lalu menambahkan pertemuan-pertemuannya.
- `id` (`uuid`, PK) — Identifier unik mata kuliah.
- `semester_id` (`uuid`, FK → `semesters.id`, NOT NULL) — Semester praktikum terkait.
- `kode_mk` (`text`, NOT NULL, max 16, uppercase) — Kode mata kuliah (opsional, mis. `SI0006`).
- `mata_kuliah` (`text`, NOT NULL, 1–80) — Nama mata kuliah praktikum (unik per `(semester_id, kode_mk, mata_kuliah)`).
- `sks` (`smallint`, NOT NULL, 1–6, default `2`) — Nilai default SKS (bobot SKS aktual per sesi pertemuan diatur independen di `classes.sks`).
- `semester_matkul` (`smallint`, NOT NULL, 1–8, default `1`) — Semester mata kuliah (wajib `Smt 1`–`Smt 8`; dipakai validasi syarat angkatan NIM asisten).
- `created_at`, `updated_at` (`timestamptz`, NOT NULL) — Timestamp audit baris.

### 1.12 `classes`
Menyimpan **sesi pertemuan praktikum bertanggal** dalam suatu semester & mata kuliah praktikum.
- `id` (`uuid`, PK) — Identifier unik sesi praktikum.
- `semester_id` (`uuid`, FK → `semesters.id`, NOT NULL) — Semester praktikum terkait.
- `course_id` (`uuid`, FK → `courses.id`, NULL) — Referensi ke master mata kuliah (`ON DELETE RESTRICT`).
- `kode_mk` (`text`, NOT NULL, max 16) — Kode mata kuliah (tersinkronisasi otomatis dari `courses`).
- `mata_kuliah` (`text`, NOT NULL, 1–80) — Nama mata kuliah praktikum (tersinkronisasi otomatis dari `courses`).
- `kelas` (`text`, NOT NULL, 1–10) — Nama kelas (dropdown **`A`–`E`** pada form Koordinator).
- `pertemuan_ke` (`smallint`, NOT NULL, 1–32, default `1`) — Nomor urut pertemuan per kelas (otomatis terisi urut per kelas dan tetap dapat disunting; tampil di Jadwal Mengajar, Koordinator, & Kepala Lab).
- `tanggal` (`date`, NULL) — Tanggal spesifik pertemuan (tidak boleh tanggal lampau saat dibuat/diubah).
- `hari` (`text`, NOT NULL) — Nama hari (`Minggu`–`Sabtu`, diturunkan otomatis dari `tanggal`).
- `jam_mulai`, `jam_selesai` (`text`, NOT NULL, `HH:MM`) — Jam mulai & selesai praktikum.
- `lokasi` (`text`, NOT NULL, default `'Lab System Development'`) — Ruangan lab.
- `min_asisten` (`smallint`, NOT NULL, 1–50, default `1`) — Kuota minimal asisten.
- `max_asisten` (`smallint`, NULL, 1–50, `>= min_asisten`) — Kuota maksimal asisten (`NULL` = tanpa batas atas).
- `sks` (`smallint`, NOT NULL, 1–6, default `2`) — Bobot SKS **per pertemuan** (diatur independen per sesi, mis. 2 SKS atau 3 SKS sesuai pembagian dosen & asisten; berlaku penuh untuk seluruh asisten pada pertemuan tersebut).
- `semester_matkul` (`smallint`, NULL, 1–8) — Semester mata kuliah (tersinkronisasi dari `courses`).
- `is_completed` (`boolean`, NOT NULL, default `false`) — Penanda pertemuan sudah selesai terlaksana (hanya bisa diaktifkan setelah jam selesai WIB terlewati).
- `completed_at` (`timestamptz`, NULL) — Waktu konfirmasi selesai.
- `completed_by_user_id` (`uuid`, FK → `users.id`, NULL) — Koordinator yang mengonfirmasi selesai.
- `created_at`, `updated_at` (`timestamptz`, NOT NULL) — Timestamp audit baris.

### 1.13 `class_assistants`
Tabel relasi (*junction*) penugasan/pemilihan asisten pada setiap sesi praktikum (`classes`).
- `class_id` (`uuid`, PK+FK → `classes.id`, NOT NULL) — Sesi praktikum.
- `user_id` (`uuid`, PK+FK → `users.id`, NOT NULL) — Asisten Lab / Koordinator yang mengajar.
- `assigned_at` (`timestamptz`, NOT NULL) — Waktu penugasan/pemilihan jadwal.
- `conflict_reason` (`text`, NOT NULL, max 200) — Catatan konfirmasi jika asisten memilih/ditugaskan saat ada bentrok jadwal kuliah.

### 1.14 `course_documents`
Menyimpan **3 dokumen praktikum per mata kuliah** yang diunggah oleh Koordinator Lab (maks. 20 MB per file, format PDF/DOCX/ZIP di private bucket `praktikum-docs`).
- `id` (`uuid`, PK) — Identifier unik dokumen.
- `semester_id` (`uuid`, FK → `semesters.id`, NOT NULL) — Semester praktikum.
- `course_key` (`text`, NOT NULL, 1–120) — Kunci gabungan `<kode_mk>::<mata_kuliah>` hasil normalisasi huruf kecil.
- `kode_mk` (`text`, NOT NULL, max 24) — Kode mata kuliah.
- `mata_kuliah` (`text`, NOT NULL, 1–80) — Nama mata kuliah.
- `doc_type` (`text`, NOT NULL) — Jenis dokumen (`'laporan'` = Laporan Data Praktikum | `'absensi'` = Rekap Absensi Praktikan | `'modul'` = Kumpulan Modul Praktikum). Unik per `(semester_id, course_key, doc_type)`.
- `storage_path` (`text`, NOT NULL) — Path file di bucket `praktikum-docs`.
- `file_name` (`text`, NOT NULL, max 160) — Nama file asli yang aman.
- `file_size` (`integer`, NOT NULL, `1..20971520`) — Ukuran file dalam byte (maks. 20 MB).
- `size_label` (`text`, NOT NULL) — Label ukuran file terbaca manusia.
- `mime_type` (`text`, NOT NULL) — MIME type hasil validasi magic bytes (`application/pdf`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document`, `application/zip`).
- `uploaded_by_user_id` (`uuid`, FK → `users.id`, NULL) — Koordinator pengunggah.
- `created_at`, `updated_at` (`timestamptz`, NOT NULL) — Timestamp upload & pembaruan.

### 1.15 `course_approvals`
Menyimpan status **verifikasi, revisi, dan persetujuan Kepala Lab per mata kuliah** dalam satu semester.
- `id` (`uuid`, PK) — Identifier unik record verifikasi mata kuliah.
- `semester_id` (`uuid`, FK → `semesters.id`, NOT NULL) — Semester praktikum.
- `course_key` (`text`, NOT NULL, 1–120, unik per `semester_id`) — Kunci mata kuliah yang diverifikasi.
- `kode_mk` (`text`, NOT NULL, max 24) — Kode mata kuliah.
- `mata_kuliah` (`text`, NOT NULL, 1–80) — Nama mata kuliah.
- `status` (`text`, NOT NULL, default `'Menunggu Verifikasi'`) — Status verifikasi (`'Menunggu Verifikasi'` | `'Perlu Revisi'` | `'Disetujui'`).
- `catatan_revisi` (`text`, NOT NULL, max 500) — Catatan revisi dari Kepala Lab ke Koordinator Lab.
- `approved_by_user_id` (`uuid`, FK → `users.id`, NULL) — Kepala Lab yang menyetujui/merevisi.
- `approved_by_name` (`text`, NOT NULL) — Nama Kepala Lab.
- `approved_at` (`timestamptz`, NULL) — Waktu persetujuan mata kuliah.
- `created_at`, `updated_at` (`timestamptz`, NOT NULL) — Timestamp audit baris.

### 1.16 `semester_approvals`
Menyimpan status **pengesahan agregat tingkat semester** (relasi 1:1 dengan `semesters`; otomatis menjadi `'Disahkan'` apabila seluruh mata kuliah di semester tersebut berstatus `'Disetujui'`).
- `semester_id` (`uuid`, PK+FK → `semesters.id`, NOT NULL) — Referensi 1:1 ke semester praktikum.
- `status` (`text`, NOT NULL, default `'Menunggu Pengesahan'`) — Status agregat (`'Menunggu Pengesahan'` | `'Perlu Revisi'` | `'Disahkan'`).
- `tanggal` (`text`, NULL) — Tanggal pengesahan semester.
- `catatan_revisi` (`text`, NOT NULL, max 240) — Catatan revisi tingkat semester.
- `disahkan_oleh` (`text`, NULL) — Nama Kepala Lab pengesah.
- `disahkan_oleh_user_id` (`uuid`, FK → `users.id`, NULL) — Referensi user Kepala Lab.
- `updated_at` (`timestamptz`, NOT NULL) — Waktu pembaruan terakhir.

### 1.17 `notifications`
Menyimpan notifikasi in-app untuk pengguna tertentu atau seluruh pengguna dengan peran tertentu.
- `id` (`uuid`, PK) — Identifier unik notifikasi.
- `target_user_id` (`uuid`, FK → `users.id`, NULL) — Penerima spesifik (atau `NULL` jika broadcast per role).
- `target_role` (`text`, NULL) — Target peran (`'mahasiswa'` | `'koordinator'` | `'kepala'` | `'admin'`). Minimal salah satu antara `target_user_id` atau `target_role` harus terisi.
- `title` (`text`, NOT NULL, 1–80) — Judul notifikasi.
- `message` (`text`, NOT NULL, 1–200) — Isi pesan notifikasi.
- `created_at` (`timestamptz`, NOT NULL) — Waktu pembuatan notifikasi.

### 1.18 `notification_reads`
Tabel relasi (*junction*) untuk mencatat notifikasi mana yang sudah dibaca oleh masing-masing pengguna.
- `notification_id` (`uuid`, PK+FK → `notifications.id`, NOT NULL) — Notifikasi yang dibaca.
- `user_id` (`uuid`, PK+FK → `users.id`, NOT NULL) — Pengguna yang membaca.
- `read_at` (`timestamptz`, NOT NULL) — Waktu dibaca.

### 1.19 `audit_logs`
Menyimpan jejak audit (*immutable log*) seluruh aktivitas sensitif dan perubahan data penting.
- `id` (`uuid`, PK) — Identifier unik log.
- `actor_user_id` (`uuid`, FK → `users.id`, NULL) — Pelaku aksi (`SET NULL` jika akun dihapus agar riwayat tetap terjaga).
- `actor_name` (`text`, NOT NULL, max 80) — Snapshot nama pelaku saat aksi terjadi.
- `actor_role` (`text`, NOT NULL, max 24) — Snapshot peran pelaku.
- `action` (`text`, NOT NULL, max 80) — Nama aksi (mis. `Aktivasi Akun`, `Setujui Mata Kuliah`, `Ubah Kriteria SPK`).
- `old_value` (`text`, NOT NULL, max 200) — Nilai/status sebelum perubahan.
- `new_value` (`text`, NOT NULL, max 200) — Nilai/status sesudah perubahan.
- `created_at` (`timestamptz`, NOT NULL) — Timestamp kejadian (dikelompokkan per tanggal WIB pada UI).

### 1.20 `rate_limits`
Tabel utilitas keamanan independen untuk pembatasan laju permintaan (*distributed rate limiting*) per IP/pengguna pada endpoint sensitif (login, registrasi publik, OCR KRS, upload avatar, ubah jadwal, ganti password, preview PDF).
- `rate_key` (`text`, PK) — Kunci bucket rate limit (mis. `login:ip:<ip>`, `ocr:ip:<ip>`, `apply:u:<uuid>`).
- `hit_count` (`integer`, NOT NULL, default `1`) — Jumlah hit dalam jendela waktu aktif.
- `window_reset_at` (`timestamptz`, NOT NULL) — Waktu reset jendela rate limit.

---

## Bagian 2 — Relasi & Kardinalitas Antar Entitas

> **Catatan pengecekan gambar ERD:** Pada gambar ERD yang Anda lampirkan, daftar 19 tabel sudah lengkap, namun terdapat beberapa kekeliruan garis relasi hasil generate (misalnya garis `application_scores` ke `users`, `period_upgrading_schedules` ke `applications`, serta beberapa simbol crow's foot `1:N` yang terbalik di antara tabel induk dan anak). Gunakan tabel relasi di bawah ini (atau ekspor langsung dari kode DBML di `dbdiagram.io`) sebagai acuan resmi laporan tahap Design.

| No | Entitas Induk (Parent) | Entitas Anak (Child) | Kardinalitas | Foreign Key | On Delete | Keterangan Bisnis |
|---|---|---|---|---|---|---|
| 1 | `periods` | `users` | **1 : 0..N** | `users.pending_period_id` | `SET NULL` | Satu periode OR dapat memiliki banyak pendaftar baru yang masih menunggu aktivasi (`Pending`). |
| 2 | `periods` | `applications` | **1 : 0..N** | `applications.periode_id` | `RESTRICT` | Satu periode OR menerima banyak lamaran; periode tidak bisa dihapus jika sudah ada lamaran. |
| 3 | `periods` | `period_criteria` | **1 : 0..N** | `period_criteria.periode_id` | `CASCADE` | Setiap periode OR memiliki 1–10 kriteria SPK SAW dinamis. |
| 4 | `periods` | `period_upgrading_schedules` | **1 : 0..N** | `period_upgrading_schedules.periode_id` | `CASCADE` | Satu periode OR dapat memiliki satu atau lebih sesi jadwal upgrading massal. |
| 5 | `users` | `user_sessions` | **1 : 0..N** | `user_sessions.user_id` | `CASCADE` | Satu pengguna dapat memiliki sesi login aktif (dicabut otomatis saat logout/ubah password/nonaktif). |
| 6 | `users` | `user_schedules` | **1 : 0..N** | `user_schedules.user_id` | `CASCADE` | Satu pengguna menyimpan banyak baris jadwal kuliah pribadi (KRS berjalan). |
| 7 | `users` | `applications` | **1 : 0..N** | `applications.user_id` | `CASCADE` | Satu mahasiswa dapat mendaftar pada lebih dari satu periode OR yang berbeda (1 lamaran per periode). |
| 8 | `applications` | `student_schedules` | **1 : 0..N** | `student_schedules.application_id` | `CASCADE` | Satu lamaran memuat banyak baris jadwal kuliah saat mendaftar. |
| 9 | `applications` ↔ `period_criteria` | `application_scores` | **M : N** (via junction) | `application_id`, `criterion_id` | `CASCADE` | Setiap lamaran dinilai pada setiap kriteria SPK SAW periode tersebut (`1:N` dari `applications` & `1:N` dari `period_criteria`). |
| 10 | `users` | `period_upgrading_schedules` | **1 : 0..N** | `period_upgrading_schedules.created_by` | `SET NULL` | Mencatat Koordinator pembuat sesi upgrading. |
| 11 | `semesters` | `courses` | **1 : 0..N** | `courses.semester_id` | `CASCADE` | Satu semester praktikum memiliki banyak master mata kuliah praktikum. |
| 12 | `courses` | `classes` | **1 : 0..N** | `classes.course_id` | `RESTRICT` | Satu mata kuliah menaungi banyak sesi pertemuan (`Pertemuan 1..N` per kelas A–E); mata kuliah hanya bisa dihapus bila pertemuannya sudah kosong. |
| 13 | `semesters` | `classes` | **1 : 0..N** | `classes.semester_id` | `RESTRICT` | Satu semester praktikum menaungi banyak sesi pertemuan kelas praktikum. |
| 14 | `users` | `classes` | **1 : 0..N** | `classes.completed_by_user_id` | `SET NULL` | Mencatat Koordinator yang menandai sesi pertemuan selesai. |
| 15 | `classes` ↔ `users` | `class_assistants` | **M : N** (via junction) | `class_id`, `user_id` | `CASCADE` | Banyak asisten dapat mengajar banyak sesi praktikum; tidak ada duplikasi asisten pada sesi yang sama. |
| 16 | `semesters` | `course_documents` | **1 : 0..N** | `course_documents.semester_id` | `CASCADE` | Satu semester menyimpan maksimal 3 dokumen (`laporan`, `absensi`, `modul`) untuk setiap mata kuliah. |
| 17 | `users` | `course_documents` | **1 : 0..N** | `course_documents.uploaded_by_user_id` | `SET NULL` | Mencatat Koordinator pengunggah dokumen praktikum. |
| 18 | `semesters` | `course_approvals` | **1 : 0..N** | `course_approvals.semester_id` | `CASCADE` | Satu semester memiliki satu status verifikasi Kepala Lab untuk tiap mata kuliah (`course_key`). |
| 19 | `users` | `course_approvals` | **1 : 0..N** | `course_approvals.approved_by_user_id` | `SET NULL` | Mencatat Kepala Lab yang menyetujui/merevisi mata kuliah. |
| 20 | `semesters` | `semester_approvals` | **1 : 1** | `semester_approvals.semester_id` (PK+FK) | `CASCADE` | Setiap semester memiliki tepat satu status pengesahan agregat (otomatis `Disahkan` bila semua mata kuliah disetujui). |
| 21 | `users` | `semester_approvals` | **1 : 0..N** | `semester_approvals.disahkan_oleh_user_id` | `SET NULL` | Mencatat Kepala Lab pengesah semester. |
| 22 | `users` | `notifications` | **1 : 0..N** | `notifications.target_user_id` | `CASCADE` | Notifikasi personal yang ditujukan ke satu pengguna tertentu (opsional jika broadcast per role). |
| 23 | `notifications` ↔ `users` | `notification_reads` | **M : N** (via junction) | `notification_id`, `user_id` | `CASCADE` | Mencatat status baca notifikasi secara independen per pengguna. |
| 24 | `users` | `audit_logs` | **1 : 0..N** | `audit_logs.actor_user_id` | `SET NULL` | Riwayat aktivitas pengguna; tetap tersimpan meski akun dihapus. |
| 25 | *(Independen)* | `rate_limits` | **—** | *(Tanpa FK)* | — | Tabel utilitas keamanan independen berbasis `rate_key`. |

---

## Bagian 3 — Alur Proses Bisnis Lengkap (End-to-End)

### Fase A — Pembukaan Periode & Pendaftaran Publik (Open Recruitment)
1. **Buka Periode OR (Koordinator Lab):**
   - Koordinator membuat periode OR baru (`periods`, status `'Dibuka'`, menentukan `tanggal_mulai` dan `tanggal_tutup`). Sistem hanya mengizinkan 1 periode berjalan dalam satu waktu hingga periode sebelumnya ditutup & difinalisasi (`is_finalized = true`).
   - Jika tanggal sekarang (WIB) melewati `tanggal_tutup`, sistem otomatis menutup periode (*auto-close*). Koordinator tetap bisa memperpanjang deadline bila diperlukan.
2. **Pendaftaran Mandiri Mahasiswa (`/daftar`):**
   - Calon asisten mengakses halaman publik ketika terdapat periode berstatus `'Dibuka'`.
   - Sistem memvalidasi **NIM UNAND (10 digit)**, email `@student.unand.ac.id`, serta **aturan semester NIM (wajib mahasiswa semester 3 sampai 5** pada periode berjalan).
   - Pendaftar mengunggah **CV** dan **Transkrip Nilai** berformat PDF asli (maks. **5 MB**, dicek *magic bytes* `%PDF-1.x/2.x` & `%%EOF`).
   - Pendaftar mengisi jadwal kuliah (KRS) secara manual atau menggunakan fitur **Scan KRS (OCR)** berbasis Gemini API (`POST /ocr/krs`) untuk file PDF/gambar/DOCX yang hasilnya langsung mengisi form dan tetap dapat disunting sebelum dikirim.
   - Data tersimpan sebagai akun berstatus `'Pending'` di `users` dan lamaran di `applications` + `student_schedules` + `user_schedules`.
3. **Aktivasi Akun Pendaftar (Admin):**
   - Admin membuka tab *Menunggu Aktivasi* (`/admin/akun`).
   - Jika disetujui, status akun menjadi `'Aktif'` sehingga mahasiswa bisa login dan memantau progres seleksi. Jika ditolak, akun serta file PDF/avatar di Storage dibersihkan otomatis.

### Fase B — Seleksi Open Recruitment (Berkas, Wawancara, Upgrading, SPK SAW)
4. **Verifikasi Berkas (`/koordinator/verifikasi`):**
   - Koordinator mempratinjau PDF CV & Transkrip langsung di modal, membandingkan jadwal kuliah awal vs jadwal kuliah aktif, serta mengisi **catatan/feedback internal** (opsional, tersembunyi dari mahasiswa).
   - Koordinator menetapkan keputusan **Lolos (`Terverifikasi`)** atau **Tolak (`Tidak Lolos`)** beserta catatan keputusan.
5. **Penjadwalan & Konfirmasi Wawancara (`/koordinator/wawancara`):**
   - Koordinator memilih peserta berstatus `Terverifikasi`, menentukan tanggal, jam, ruang, serta **pewawancara aktif** (akun `Nonaktif` atau terhapus otomatis tidak muncul di pilihan).
   - Sistem menjalankan **deteksi bentrok 7 arah** (kuliah peserta, kuliah pewawancara, jadwal mengajar, wawancara lain, ruangan, jadwal upgrading, dan jadwal praktikum).
   - Apabila bentrok pada jadwal peserta namun wawancara tetap perlu dilaksanakan, muncul **popup konfirmasi berlapis (`AlertPopupModal`)** sehingga Koordinator dapat menandai override dan tetap menjadwalkan. Koordinator juga dapat menyimpan **catatan/feedback internal wawancara**.
   - Mahasiswa menerima notifikasi dan melakukan konfirmasi **Hadir** atau **Ajukan Reschedule** di `/mahasiswa/status`.
6. **Upgrading Massal (`/koordinator/upgrading`):**
   - Koordinator dapat menerbitkan sesi upgrading per periode beserta preview bentrok jadwal seluruh peserta yang lolos berkas.
7. **Penilaian SPK SAW Dinamis & Pengumuman Kelulusan (`/koordinator/nilai`):**
   - Koordinator mengatur **1–10 kriteria** di `period_criteria` (nama, tipe `Benefit` atau `Cost`, bobot total wajib `100%`, nilai maksimum fleksibel).
   - Koordinator menginput nilai per kriteria ke `application_scores` (dapat sambil membaca catatan internal berkas/wawancara melalui ikon catatan).
   - Mesin SAW menghitung normalisasi matriks $R$ (Benefit: $x_{ij} / \max(x_j)$; Cost: $\min(x_j) / x_{ij}$), skor akhir $V_i = \sum w_j r_{ij}$, dan peringkat.
   - Koordinator menetapkan status **Lulus** / **Tidak Lulus**, lalu menekan **Umumkan Hasil** (`diumumkan = true`) sehingga status kelulusan terbuka di akun mahasiswa dan peserta yang lulus resmi menyandang status **Asisten Lab aktif** (dan koordinator dapat menutup & memfinalisasi periode).
   - Pada periode OR berikutnya, mahasiswa yang belum lulus dapat melakukan **Daftar Ulang** langsung dari `/mahasiswa/status`.

### Fase C — Penjadwalan Praktikum & Penugasan Asisten
8. **Pembuatan Semester, Master Mata Kuliah, & Sesi Pertemuan (`/koordinator/praktikum` — Alur 2 Level):**
   - **Level 1 (Master Mata Kuliah):** Koordinator membuat **Semester Praktikum** (`semesters`), lalu menambahkan **Mata Kuliah** (`courses`) sekali saja berisi `Kode MK`, `Nama Mata Kuliah`, dan `Smt Matkul` (`Smt 1`–`Smt 8`).
   - **Level 2 (Daftar Pertemuan per Mata Kuliah):** Koordinator masuk ke mata kuliah tersebut untuk menambahkan sesi pertemuan bertanggal (`classes`) berisi **Kelas** (dropdown `A`–`E`), **Pertemuan Ke-** (otomatis terisi urut per kelas & dapat diedit `1–32`), **Bobot SKS per pertemuan (`1–6 SKS`)**, tanggal (tanggal lampau dinonaktifkan), jam mulai–selesai, ruang, dan kuota minimal–maksimal asisten (`1–50`).
9. **Pemilihan Jadwal Mengajar oleh Asisten (`/mahasiswa/jadwal` & `/koordinator/jadwal`):**
   - Asisten aktif (lulus OR atau ditambah langsung oleh Admin via `is_direct_aslab`) melihat daftar sesi lengkap dengan label **`Pertemuan N`** & bobot SKS pertemuan, lalu memilih sesi praktikum yang tersedia.
   - Sistem memvalidasi:
     1. **Aturan angkatan NIM:** Semester berjalan asisten harus lebih tinggi dari `semester_matkul`.
     2. **Kuota kelas:** Belum mencapai `max_asisten`.
     3. **Waktu sesi:** Otomatis terkunci (*auto-lock*) setelah jam mulai sesi WIB terlewati.
     4. **Bentrok praktikum:** Diblokir keras (*hard-block*) jika beririsan dengan sesi praktikum lain yang sudah diambil.
     5. **Bentrok kuliah:** Menampilkan peringatan konfirmasi 1 klik (jika tetap lanjut, `conflict_reason` tercatat di `class_assistants`).
10. **Kelola Asisten & Konfirmasi Pertemuan Selesai:**
    - Melalui modal **Kelola Asisten**, Koordinator dapat menambah atau mengeluarkan asisten (*backup* hari H). Seluruh asisten pada sesi tersebut memperoleh **bobot SKS penuh sesuai SKS mata kuliah** (tanpa pengurangan SKS per individu).
    - Setelah waktu selesai sesi (WIB) terlewati dan jumlah asisten memenuhi `min_asisten..max_asisten`, Koordinator menandai pertemuan **Selesai** (`is_completed = true`).

### Fase D — Unggah 3 Dokumen & Verifikasi Kepala Lab per Mata Kuliah
11. **Unggah 3 Dokumen Praktikum per Mata Kuliah (Koordinator Lab):**
    - Di halaman `/koordinator/praktikum`, sesi-sesi praktikum dikelompokkan berdasarkan **mata kuliah** (`kode_mk` + `mata_kuliah`, menggabungkan seluruh kelas A/B/C).
    - Untuk setiap mata kuliah, Koordinator mengunggah **3 dokumen wajib** ke `course_documents` (maks. 20 MB per file, format PDF/DOCX/ZIP):
      1. *Laporan Data Praktikum* (`laporan`)
      2. *Rekap Absensi Praktikan* (`absensi`)
      3. *Kumpulan Modul Praktikum* (`modul`)
12. **Verifikasi, Revisi, & Persetujuan per Mata Kuliah (Kepala Lab — `/kepala/pengesahan`):**
    - Kepala Lab melihat daftar mata kuliah dalam semester aktif beserta ringkasan kelas dan jumlah pertemuan.
    - Kepala Lab dapat membuka daftar pertemuan (lengkap dengan nomor `Pertemuan N`) beserta kartu asisten (grid 2 kolom + foto profil), serta **mempratinjau langsung di dalam modal** (mendukung PDF, Word `.docx`, dan daftar isi ZIP) atau mengunduh **3 dokumen praktikum** dari Koordinator Lab.
    - Kepala Lab memiliki dua aksi per mata kuliah (`course_approvals`):
      - **Kirim Revisi (`Perlu Revisi`):** Menuliskan catatan revisi agar Koordinator memperbaiki jadwal/dokumen pada mata kuliah tersebut (catatan dapat diubah atau dibatalkan sebelum disetujui).
      - **Setujui (`Disetujui`):** Mengunci jadwal dan dokumen khusus untuk mata kuliah tersebut agar tidak dapat diubah lagi.
    - Ketika **seluruh mata kuliah** pada semester tersebut telah berstatus `'Disetujui'`, sistem otomatis menandai `semester_approvals.status = 'Disahkan'` dan mengunci seluruh semester.

### Fase E — Tata Kelola Akun, Profil, Keamanan, & Audit Trail
- **Profil & Foto Profil:** Seluruh peran dapat memperbarui nama, email, kata sandi (otomatis mencabut sesi lain), serta mengunggah/menghapus foto profil menggunakan cropper lingkaran interaktif (dikonversi ke `512×512` WebP dan disimpan di bucket privat `avatars` dengan batch Signed URL TTL 1 jam).
- **Jadwal Kuliah Pribadi:** Mahasiswa dan Koordinator dapat memperbarui jadwal kuliah pribadi (`user_schedules`) kapan saja (manual atau Scan KRS OCR) dengan pengecekan bentrok otomatis terhadap agenda wawancara, upgrading, dan jadwal mengajar aktif.
- **Notifikasi & Audit Log:** Setiap perubahan status penting menghasilkan notifikasi in-app (`notifications`) serta catatan permanen di `audit_logs` (dapat difilter berdasarkan rentang tanggal dengan indikator log belum dibaca untuk Kepala Lab dan Admin).
- **Nonaktif / Hapus Akun (Admin):** Menonaktifkan atau menghapus akun otomatis mencabut sesi login (`user_sessions`), membersihkan file di Storage (`berkas-pdf` & `avatars`), serta mengeluarkan akun tersebut dari daftar pewawancara periode yang belum final dan kelas praktikum yang belum disetujui, tanpa merusak arsip periode selesai atau mata kuliah yang sudah disahkan.
