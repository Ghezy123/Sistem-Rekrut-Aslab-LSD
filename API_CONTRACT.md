# Kontrak REST API — RekrutAslab (Frontend ↔ Backend)

Frontend **RekrutAslab** menggunakan *dual-mode adapter* di `src/services/api.js` dan `src/services/httpClient.js`:
- **Mode Backend Supabase (Aktif di `.env`):** Di-deploy turnkey pada **Supabase Edge Function (`api`)** + **PostgreSQL 17 (3NF)** + **Private Storage (`berkas-pdf` & `avatars`)** — lihat [backend/README.md](backend/README.md). Contoh nilai: `VITE_API_BASE_URL=https://injyvbdekhprgfrtovan.supabase.co/functions/v1/api`.
- **Mode Mandiri (Frontend-only offline fallback):** Kosongkan `VITE_API_BASE_URL`. Seluruh CRUD disimpan persisten di `localStorage` dan file PDF asli (CV & Transkrip) disimpan di **IndexedDB**.

> **Akun Admin awal (tersimpan ter-hash `PBKDF2-SHA256` di tabel PostgreSQL `public.users`, bukan hardcode — segera ubah passwordnya):**
> - Admin: `2411522036` / `admin@lsd.ac.id` *(password awal: `aslab123`; akun Koordinator Lab & Kepala Lab dibuat lewat panel Admin, mahasiswa daftar mandiri via `/daftar`)*

---

## Autentikasi & Header Umum
- Header otomatis: `Authorization: Bearer <token>` (atau cookie `HttpOnly` dengan `credentials: "include"`).
- Format error standar: `{ "message": "Pesan ringkas", "code"?: "KODE_ERROR", "errors"?: { ... }, "details"?: { ... } }` dengan status HTTP `400/401/403/404/409/422`.
- Response `401` otomatis membersihkan sesi dan mengarahkan ke `/login`.
- Validasi identitas UNAND: untuk peran `mahasiswa`, `nim` wajib 10 digit angka (`/^\d{10}$/`) dan `email` wajib domain `@student.unand.ac.id`; nama lengkap semua peran minimal 2 huruf tanpa angka.

---

## Daftar Endpoint

### 0. Publik — Info OR & Pendaftaran Pra-Login (Opsi B)
| Method | Endpoint | Role | Request | Response |
|---|---|---|---|---|
| `GET` | `/periods/public` | Publik | — | `{ id, nama, label, tanggalMulai, tanggalTutup, status, isFinalized }` *(non-PII saja)* |
| `POST` | `/public/register` | Publik | **`multipart/form-data`**: `nim`, `nama`, `email`, `password`, `periode_id`, `jadwal_kuliah` (JSON string), `cv` (PDF ≤ 5MB), `transkrip` (PDF ≤ 5MB) | `{ nim, nama, email, periodeNama, tanggalDaftar, status: "Pending" }` |

> **Wajib di server untuk `/public/register`:** paksa `role = "mahasiswa"` & `status = "Pending"` (abaikan input role dari client), langsung hash password (`PBKDF2-SHA256`), rate-limit ketat per IP, validasi magic bytes `%PDF-1.x/2.x`, dan gunakan pesan duplikat netral (anti-enumerasi).

### 1. Auth & Jadwal Kuliah Pribadi (`FR-01B`, `FR-21`)
| Method | Endpoint | Role | Request | Response |
|---|---|---|---|---|
| `POST` | `/auth/login` | Publik | `{ identifier, password }` *(verifikasi hash password dulu baru cek `status === "Pending" \| "Nonaktif"` → `403` agar tidak bocorkan status akun)* | `{ token, user: { id, nimNip, nama, email, role, status, isAslab, avatarUrl } }` |
| `POST` | `/auth/logout` | Auth | — | `204 No Content` |
| `GET` | `/auth/me` | Auth | — | `{ id, nimNip, nama, email, role, status, isAslab, avatarUrl }` |
| `PATCH` | `/auth/profile` | Auth | `{ nama, email, currentPassword?, newPassword? }` | `{ id, nimNip, nama, email, role, status, isAslab, avatarUrl }` |
| `POST` | `/auth/avatar` | Auth | **`multipart/form-data`**: `avatar` (JPG/PNG/WebP ≤ 2 MB, tolak SVG, validasi magic bytes, rate-limit `10/menit`) | User diperbarui dengan signed `avatarUrl` (TTL 1 jam) |
| `DELETE` | `/auth/avatar` | Auth | — *(hapus foto profil di bucket privat `avatars` & reset `avatar_path = NULL`)* | User diperbarui (`avatarUrl: null`) |
| `GET` | `/auth/schedules` | `mahasiswa`, `koordinator` | — | `{ schedules, updatedAt, changeReason }` |
| `PUT` | `/auth/schedules` | `mahasiswa`, `koordinator` | `{ schedules, alasan? }` *(wajib `alasan` 5–200 karakter jika bentrok agenda lab aktif yang belum disahkan; jika tidak → `422 CONFLICT_REASON_REQUIRED`)* | `{ schedules, updatedAt, changeReason, conflicts }` |

> **Catatan `avatarUrl`:** Semua respons yang memuat data user (`/auth/*`, `/users`, `/classes`, `/classes/:id/candidates`, `/applications*`, `/interviewers`) otomatis menyertakan `avatarUrl: string | null` berupa **Signed URL 1 jam** hasil 1 batch call `createSignedUrls` dari bucket privat `avatars` (0 call jika tidak ada foto). Saat akun ditolak (`POST /users/:id/reject`) atau dihapus (`DELETE /users/:id`), file avatar di Storage ikut dibersihkan.

### 2. Manajemen Akun & Aktivasi Pendaftar (`FR-01A`, `BR-11`)
| Method | Endpoint | Role | Request | Response |
|---|---|---|---|---|
| `GET` | `/users` | `admin` | — *(sertakan `status: "Aktif" \| "Pending" \| "Nonaktif"`, `isAslab`, `pendingPeriodNama?`, `tanggalDaftar?`)* | Array user |
| `POST` | `/users` | `admin` | `{ nimNip, nama, email, role, password }` *(`mahasiswa` buatan Admin otomatis aktif sebagai Aslab tanpa OR)* | User baru |
| `PATCH` | `/users/:id` | `admin` | `{ nimNip, nama, email, role }` | User diperbarui |
| `POST` | `/users/:id/reset-password` | `admin` | `{ newPassword }` | — |
| `POST` | `/users/:id/approve` | `admin` | — *(ubah `status` → `"Aktif"` + kirim notif ke mahasiswa & koordinator)* | — |
| `POST` | `/users/:id/reject` | `admin` | — *(hapus akun `Pending`, lamaran & file PDF terkait; `204 No Content`)* | `204 No Content` |
| `POST` | `/users/:id/deactivate` | `admin` | — *(ubah `status` → `"Nonaktif"`, cabut sesi, lepas penugasan kelas di periode belum disahkan, pertahankan arsip `Disahkan`)* | User diperbarui |
| `POST` | `/users/:id/reactivate` | `admin` | — *(ubah `status` → `"Aktif"`)* | User diperbarui |
| `DELETE` | `/users/:id` | `admin` | — | `204 No Content` |

### 3. Periode OR, Semester Praktikum & Kelas (`FR-13`)
| Method | Endpoint | Role | Request | Response |
|---|---|---|---|---|
| `GET` | `/periods` | Auth | — | Array periode OR (`isFinalized`, `finalizedAt`) |
| `POST` | `/periods` | `koordinator` | `{ nama, label, tanggalMulai, tanggalTutup, status }` *(diblokir `422` jika masih ada periode OR belum `Selesai`)* | Periode OR baru |
| `PATCH` | `/periods/:id` | `koordinator` | `{ nama, label, tanggalMulai, tanggalTutup, status }` *(terkunci jika `isFinalized`)* | Periode OR diperbarui |
| `PATCH` | `/periods/:id/extend` | `koordinator` | `{ tanggalTutup, bukaKembali?, alasan? }` *(validasi `tanggalTutup >` tanggal tutup lama; terkunci jika `isFinalized`)* | Periode OR diperbarui |
| `POST` | `/periods/:id/finalize` | `koordinator` | — *(tandai OR `Selesai`: set `is_finalized = true`, `status = 'Ditutup'`, kunci permanen data OR & notif Admin jika ada akun `Pending` tersisa)* | Periode OR + `pendingCount` |
| `DELETE` | `/periods/:id` | `koordinator` | — *(ditolak jika `isFinalized` atau memiliki pendaftar)* | `204 No Content` |
| `GET` | `/semesters` | Auth | — *(untuk `mahasiswa`, `approvalStatus` `"Perlu Revisi"` dimasking jadi `"Menunggu Pengesahan"`)* | Array semester praktikum (`approvalStatus`, `isApproved`) |
| `POST` | `/semesters` | `koordinator` | `{ nama, tanggalMulai?, tanggalSelesai? }` *(diblokir `422` jika masih ada semester belum `Disahkan`)* | Semester baru |
| `PATCH` | `/semesters/:id` | `koordinator` | `{ nama, tanggalMulai?, tanggalSelesai? }` *(terkunci jika `Disahkan`; ditolak `422` jika perubahan nama melanggar rule semester asisten yang sudah terdaftar)* | Semester diperbarui |
| `DELETE` | `/semesters/:id` | `koordinator` | — *(ditolak jika `Disahkan` atau masih punya kelas)* | `204 No Content` |
| `GET` | `/classes?semesterId=` | Non-`admin` | Query opsional `semesterId` (default semester aktif; mendukung fallback `periodeId`) | Array sesi praktikum (`semesterId`, `tanggal`, `minAsisten`, `maxAsisten`, `sks`, `semesterMatkul`, `isCompleted`, `completedAt`, `hasStarted`, `hasEnded`, `sessionStatus`, `asisten[].sksAktual`, urut `tanggal ASC NULLS LAST`) |
| `POST` | `/classes` | `koordinator` | `{ semesterId?, kodeMk?, mataKuliah, kelas, tanggal, jamMulai, jamSelesai, lokasi, minAsisten?, maxAsisten?, sks?, semesterMatkul? }` *(`tanggal` wajib `YYYY-MM-DD`, `minAsisten` 1–50 default 1, `maxAsisten` opsional `≥ minAsisten` s.d. 50, `sks` bulat 1–6 default 2, `semesterMatkul` opsional 1–8; unik per semester+matkul+kelas+tanggal+jam)* | Sesi praktikum baru |
| `PATCH` | `/classes/:id` | `koordinator` | Sama seperti `POST` *(`tanggal` opsional khusus data arsip lama; terkunci jika `isCompleted` atau semester `Disahkan`; validasi `maxAsisten ≥` jumlah asisten & rule semester asisten yang sudah terdaftar)* | Sesi praktikum diperbarui |
| `DELETE` | `/classes/:id` | `koordinator` | — *(terkunci jika `isCompleted` atau semester `Disahkan`)* | `204 No Content` |
| `PATCH` | `/classes/:id/complete` | `koordinator` | `{ completed?: boolean }` *(konfirmasi selesai `true` wajib `assigned ≥ minAsisten` & `≤ maxAsisten`; dapat dibuka kembali `false` selama semester belum `Disahkan`)* | Sesi praktikum diperbarui |
| `GET` | `/classes/:id/candidates` | `koordinator` | — *(daftar asisten terdaftar + kandidat `isAslab` aktif lintas OR beserta `angkatan`, `studentSemester`, beban pertemuan & `totalSks` semester ini, diurutkan status → `totalSks` ASC → pertemuan ASC; status `cohort_blocked` jika `studentSemester ≤ semesterMatkul`)* | `{ classId, semesterId, semesterNama, sks, minAsisten, maxAsisten, semesterMatkul, isCompleted, isFull, isApproved, assigned, candidates }` |
| `POST` | `/classes/:id/assistants` | `koordinator` | `{ userId, confirmConflict? }` *(Opsi A hybrid & backup hari H: terkunci jika `isCompleted`/`Disahkan`; blokir keras `422` jika `maxAsisten` penuh, `studentSemester ≤ semesterMatkul`, atau bentrok praktikum di tanggal & jam sama; bentrok kuliah butuh `confirmConflict: true`; kirim notif ke asisten)* | Sesi praktikum diperbarui |
| `PATCH` | `/classes/:id/assistants/:userId/sks` | `koordinator` | `{ sksAktual: number \| null }` *(koreksi SKS aktual asisten 1..`classes.sks`, mis. hadir terlambat; `null` atau sama dengan `classes.sks` mengembalikan ke bobot penuh; tercatat di Audit Log)* | Sesi praktikum diperbarui |
| `DELETE` | `/classes/:id/assistants/:userId` | `koordinator` | — *(terkunci jika `isCompleted` atau semester `Disahkan`; untuk backup hari H keluarkan yang absen lalu tambahkan pengganti agar honor masuk ke pengganti)* | Sesi praktikum diperbarui |

### 4. Pendaftaran, Berkas PDF, Seleksi & Upgrading Massal (`FR-02`–`FR-07`, `FR-12`, `FR-14`)
| Method | Endpoint | Role | Request | Response |
|---|---|---|---|---|
| `GET` | `/interviewers` | `koordinator` | — | Daftar akun aktif `koordinator` & `mahasiswa` (`isAslab: true`); tanpa `kepala`/`admin` |
| `GET` | `/applications/me` | `mahasiswa` | Mengembalikan seluruh riwayat lamaran milik user lintas periode | Array lamaran |
| `GET` | `/applications?periodeId=` | `koordinator`, `kepala` | Query opsional `periodeId` (default periode aktif; sertakan snapshot `jadwalAwal` & jadwal kuliah aktif) | Array lamaran |
| `POST` | `/applications` | `mahasiswa` | **`multipart/form-data`**: `periode_id`, `jadwal_kuliah` (JSON string array), `cv` (File PDF ≤ 5MB), `transkrip` (File PDF ≤ 5MB) | Lamaran baru |
| `GET` | `/applications/:id/files/:type` | `mahasiswa` (milik sendiri), `koordinator`, `kepala` | `:type` = `cv` \| `transkrip`. Response `application/pdf` binary | Binary PDF |
| `PATCH` | `/applications/:id/verify` | `koordinator` | `{ statusBerkas: "Terverifikasi" \| "Tidak Lolos", catatanBerkas? }` | Lamaran diperbarui |
| `PATCH` | `/applications/:id/interview-schedule` | `koordinator` | `{ tanggal, jamMulai, jamSelesai, ruang, pewawancaraIds, confirmConflict?, status? }` *(Senin–Minggu; cek bentrok 7 arah, bisa tetap disimpan dengan `confirmConflict: true`)* | Lamaran diperbarui |
| `PATCH` | `/applications/:id/interview-status` | `koordinator` | `{ status: "Lolos" \| "Dijadwalkan" }` | Lamaran diperbarui |
| `PATCH` | `/applications/:id/upgrading-schedule` | `koordinator` | `{ tanggal, jam, ruang, status? }` *(legacy per-pelamar)* | Lamaran diperbarui |
| `GET` | `/upgrading-schedules?periodeId=` | Non-`admin` | Query opsional `periodeId` | Array sesi upgrading massal periode |
| `POST` | `/upgrading-schedules/preview-conflicts` | `koordinator` | `{ periodeId?, tanggal, jamMulai, jamSelesai, ruang?, excludeId? }` | Ringkasan bentrok peserta + flag `diubahSetelahTerbit` |
| `POST` | `/upgrading-schedules` | `koordinator` | `{ periodeId?, judul?, tanggal, jamMulai, jamSelesai, ruang?, catatan?, confirmConflict? }` *(Senin–Minggu; terkunci jika periode OR `Selesai`)* | Sesi upgrading baru |
| `PATCH` | `/upgrading-schedules/:id` | `koordinator` | Sama seperti `POST` | Sesi upgrading diperbarui |
| `DELETE` | `/upgrading-schedules/:id` | `koordinator` | — | `204 No Content` |
| `GET` | `/criteria?periodeId=` | `koordinator`, `kepala` | Query opsional `periodeId` | Array kriteria SAW periode (`id`, `kode`, `nama`, `tipe`, `bobot`, `nilaiMaks`, `urutan`) |
| `PUT` | `/criteria` | `koordinator` | `{ periodeId?, items: [{ id?, nama, tipe, bobot, nilaiMaks? }] }` *(1–10 kriteria, total `bobot` wajib `100%`, terkunci jika periode OR `Selesai`)* | Array kriteria diperbarui |
| `PATCH` | `/applications/:id/interview-confirm` | `mahasiswa` | `{ konfirmasi: "Hadir" \| "Reschedule" }` | Lamaran diperbarui |
| `PATCH` | `/applications/:id/grades` | `koordinator` | `{ scores?: { [criterionId]: number \| "" }, statusKelulusan?, nilaiWawancara?, nilaiLatihan?, nilaiTB? }` *(mendukung skor dinamis desimal hingga 2 angka sesuai `nilaiMaks` kriteria)* | Lamaran diperbarui |
| `POST` | `/applications/announce` | `koordinator` | `{ periodeId? }` | — |

### 5. Pemilihan Jadwal Mengajar (`FR-08`, `FR-09`, `NFR-09`)
| Method | Endpoint | Role | Request | Response |
|---|---|---|---|---|
| `POST` | `/schedules/select` | `mahasiswa` (`isAslab`), `koordinator` | `{ classId, confirmConflict? }` *(atomik: auto-lock saat `≥ tanggal + jam_mulai` WIB server atau `isCompleted`/`Disahkan`; blokir keras `422` jika `maxAsisten` penuh, `studentSemester ≤ semesterMatkul` dari 2 digit awal NIM, atau bentrok praktikum; bentrok kuliah butuh `confirmConflict: true`)* | Kelas diperbarui |
| `DELETE` | `/schedules/:classId` | `mahasiswa` (`isAslab`), `koordinator` | — *(atomik via `cancel_teaching_schedule`: auto-lock saat `≥ tanggal + jam_mulai` WIB server atau `isCompleted`/`Disahkan`)* | `204 No Content` |

### 6. Pengesahan & Honorarium per Semester (`FR-10`, `FR-11`, `BR-01`, `BR-10`)
| Method | Endpoint | Role | Request | Response |
|---|---|---|---|---|
| `GET` | `/approvals/current?semesterId=` | Auth | Query opsional `semesterId` (default semester aktif; untuk `mahasiswa`, status `Perlu Revisi` dimasking jadi `Menunggu Pengesahan` tanpa catatan) | Status pengesahan |
| `POST` | `/approvals/approve` | `kepala` | `{ semesterId? }` *(tolak `422` jika ada pertemuan `< minAsisten` **atau** belum `isCompleted`; mengunci jadwal semester saja tanpa menutup periode OR)* | Status pengesahan |
| `POST` | `/approvals/revise` | `kepala` | `{ catatan, semesterId? }` *(notifikasi revisi hanya dikirim ke `koordinator`)* | Status pengesahan |
| `POST` | `/approvals/clear-revision` | `kepala` | `{ semesterId? }` *(batalkan catatan revisi sebelum disahkan → status kembali ke `Menunggu Pengesahan`)* | Status pengesahan |
| `GET` | `/honorarium/config?semesterId=` | `kepala` | Query opsional `semesterId` (default semester aktif) | `{ tarifPerSks, tarifPerPertemuan, tarifPerJam, pertemuanPerSemester }` |
| `PUT` | `/honorarium/tariff` | `kepala` | `{ tarifPerSks, semesterId? }` *(mendukung alias `tarifPerPertemuan`/`tarifPerJam`; dihitung `Σ sksAktual × tarifPerSks` — kegiatan OR tidak termasuk)* | Konfigurasi honorarium |

### 7. Notifikasi & Audit Log (`FR-17`, `NFR-06`)
| Method | Endpoint | Role | Request | Response |
|---|---|---|---|---|
| `GET` | `/notifications` | Auth | — | Array notifikasi |
| `PATCH` | `/notifications/read-all` | Auth | — | `204 No Content` |
| `GET` | `/audit-logs` | `admin`, `kepala` | — | Array audit log |
