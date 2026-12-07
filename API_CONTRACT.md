# Kontrak REST API — RekrutAslab (Frontend ↔ Backend)

Frontend **RekrutAslab** menggunakan *dual-mode adapter* di `src/services/api.js` dan `src/services/httpClient.js`:
- **Mode Backend Supabase (Aktif di `.env`):** Di-deploy turnkey pada **Supabase Edge Function (`api`)** + **PostgreSQL 17 (3NF)** + **Private Storage (`berkas-pdf`)** — lihat [backend/README.md](backend/README.md). Contoh nilai: `VITE_API_BASE_URL=https://injyvbdekhprgfrtovan.supabase.co/functions/v1/api`.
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
| `GET` | `/periods/public` | Publik | — | `{ id, nama, label, tanggalMulai, tanggalTutup, status }` *(non-PII saja)* |
| `POST` | `/public/register` | Publik | **`multipart/form-data`**: `nim`, `nama`, `email`, `password`, `periode_id`, `jadwal_kuliah` (JSON string), `cv` (PDF ≤ 5MB), `transkrip` (PDF ≤ 5MB) | `{ nim, nama, email, periodeNama, tanggalDaftar, status: "Pending" }` |

> **Wajib di server untuk `/public/register`:** paksa `role = "mahasiswa"` & `status = "Pending"` (abaikan input role dari client), langsung hash password (`PBKDF2-SHA256`), rate-limit ketat per IP, validasi magic bytes `%PDF-1.x/2.x`, dan gunakan pesan duplikat netral (anti-enumerasi).

### 1. Auth & Jadwal Kuliah Pribadi (`FR-01B`, `FR-21`)
| Method | Endpoint | Role | Request | Response |
|---|---|---|---|---|
| `POST` | `/auth/login` | Publik | `{ identifier, password }` *(verifikasi hash password dulu baru cek `status === "Pending" \| "Nonaktif"` → `403` agar tidak bocorkan status akun)* | `{ token, user: { id, nimNip, nama, email, role, status, isAslab } }` |
| `POST` | `/auth/logout` | Auth | — | `204 No Content` |
| `GET` | `/auth/me` | Auth | — | `{ id, nimNip, nama, email, role, status, isAslab }` |
| `PATCH` | `/auth/profile` | Auth | `{ nama, email, currentPassword?, newPassword? }` | `{ id, nimNip, nama, email, role, status, isAslab }` |
| `GET` | `/auth/schedules` | `mahasiswa`, `koordinator` | — | `{ schedules, updatedAt, changeReason }` |
| `PUT` | `/auth/schedules` | `mahasiswa`, `koordinator` | `{ schedules, alasan? }` *(wajib `alasan` 5–200 karakter jika bentrok agenda lab aktif yang belum disahkan; jika tidak → `422 CONFLICT_REASON_REQUIRED`)* | `{ schedules, updatedAt, changeReason, conflicts }` |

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

### 3. Periode & Kelas Praktikum (`FR-13`)
| Method | Endpoint | Role | Request | Response |
|---|---|---|---|---|
| `GET` | `/periods` | Auth | — | Array periode |
| `POST` | `/periods` | `koordinator` | `{ nama, label, tanggalMulai, tanggalTutup, status }` | Periode baru |
| `PATCH` | `/periods/:id` | `koordinator` | `{ nama, label, tanggalMulai, tanggalTutup, status }` | Periode diperbarui |
| `PATCH` | `/periods/:id/extend` | `koordinator` | `{ tanggalTutup, bukaKembali?, alasan? }` *(validasi `tanggalTutup >` tanggal tutup lama)* | Periode diperbarui |
| `DELETE` | `/periods/:id` | `koordinator` | — | `204 No Content` |
| `GET` | `/classes?periodeId=` | Non-`admin` | Query opsional `periodeId` (default periode aktif) | Array kelas |
| `POST` | `/classes` | `koordinator` | `{ periodeId?, kodeMk?, mataKuliah, kelas, hari, jamMulai, jamSelesai, lokasi, minAsisten }` | Kelas baru |
| `PATCH` | `/classes/:id` | `koordinator` | Sama seperti `POST` | Kelas diperbarui |
| `DELETE` | `/classes/:id` | `koordinator` | — | `204 No Content` |
| `GET` | `/classes/:id/candidates` | `koordinator` | — *(daftar asisten terdaftar + kandidat `isAslab` aktif beserta beban kelas/jam & status bentrok KRS/praktikum, terurut dari bebas bentrok & beban tersedikit)* | `{ classId, periodeId, isApproved, assigned, candidates }` |
| `POST` | `/classes/:id/assistants` | `koordinator` | `{ userId, confirmConflict? }` *(Opsi A hybrid: 2 praktikum di jam sama diblokir keras `422`; bentrok kuliah butuh `confirmConflict: true`; kirim notif ke asisten; asisten tetap bebas menyesuaikan sebelum `Disahkan`)* | Kelas diperbarui |
| `DELETE` | `/classes/:id/assistants/:userId` | `koordinator` | — *(terkunci jika `Disahkan`; kirim notif ke asisten & catat Audit Log)* | Kelas diperbarui |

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
| `POST` | `/upgrading-schedules` | `koordinator` | `{ periodeId?, judul?, tanggal, jamMulai, jamSelesai, ruang?, catatan?, confirmConflict? }` *(Senin–Minggu; terkunci jika `Disahkan`)* | Sesi upgrading baru |
| `PATCH` | `/upgrading-schedules/:id` | `koordinator` | Sama seperti `POST` | Sesi upgrading diperbarui |
| `DELETE` | `/upgrading-schedules/:id` | `koordinator` | — | `204 No Content` |
| `GET` | `/criteria?periodeId=` | `koordinator`, `kepala` | Query opsional `periodeId` | Array kriteria SAW periode (`id`, `kode`, `nama`, `tipe`, `bobot`, `nilaiMaks`, `urutan`) |
| `PUT` | `/criteria` | `koordinator` | `{ periodeId?, items: [{ id?, nama, tipe, bobot, nilaiMaks? }] }` *(1–10 kriteria, total `bobot` wajib `100%`, terkunci jika `Disahkan`)* | Array kriteria diperbarui |
| `PATCH` | `/applications/:id/interview-confirm` | `mahasiswa` | `{ konfirmasi: "Hadir" \| "Reschedule" }` | Lamaran diperbarui |
| `PATCH` | `/applications/:id/grades` | `koordinator` | `{ scores?: { [criterionId]: number \| "" }, statusKelulusan?, nilaiWawancara?, nilaiLatihan?, nilaiTB? }` *(mendukung skor dinamis desimal hingga 2 angka sesuai `nilaiMaks` kriteria)* | Lamaran diperbarui |
| `POST` | `/applications/announce` | `koordinator` | `{ periodeId? }` | — |

### 5. Pemilihan Jadwal Mengajar (`FR-08`, `FR-09`, `NFR-09`)
| Method | Endpoint | Role | Request | Response |
|---|---|---|---|---|
| `POST` | `/schedules/select` | `mahasiswa` (`isAslab`), `koordinator` | `{ classId, confirmConflict? }` *(2 praktikum di jam sama tetap ditolak keras `422`; bentrok kuliah cukup konfirmasi 1 klik `confirmConflict: true`, tercatat diam-diam di Audit Log)* | Kelas diperbarui |
| `DELETE` | `/schedules/:classId` | `mahasiswa` (`isAslab`), `koordinator` | — | `204 No Content` |

### 6. Pengesahan & Honorarium (`FR-10`, `FR-11`, `BR-01`, `BR-10`)
| Method | Endpoint | Role | Request | Response |
|---|---|---|---|---|
| `GET` | `/approvals/current?periodeId=` | Auth | Query opsional `periodeId` (default periode aktif; untuk `mahasiswa`, status `Perlu Revisi` dimasking jadi `Menunggu Pengesahan` tanpa catatan) | Status pengesahan |
| `POST` | `/approvals/approve` | `kepala` | `{ periodeId? }` *(tolak `422` jika ada kelas `< minAsisten`; otomatis tutup `status` periode → `"Ditutup"`)* | Status pengesahan |
| `POST` | `/approvals/revise` | `kepala` | `{ catatan, periodeId? }` *(notifikasi revisi hanya dikirim ke `koordinator`)* | Status pengesahan |
| `POST` | `/approvals/clear-revision` | `kepala` | `{ periodeId? }` *(batalkan catatan revisi sebelum disahkan → status kembali ke `Menunggu Pengesahan`)* | Status pengesahan |
| `GET` | `/honorarium/config?periodeId=` | `kepala` | Query opsional `periodeId` (default periode aktif) | Konfigurasi honorarium |
| `PUT` | `/honorarium/tariff` | `kepala` | `{ tarifPerJam, pertemuanPerSemester, periodeId? }` | Konfigurasi honorarium |

### 7. Notifikasi & Audit Log (`FR-17`, `NFR-06`)
| Method | Endpoint | Role | Request | Response |
|---|---|---|---|---|
| `GET` | `/notifications` | Auth | — | Array notifikasi |
| `PATCH` | `/notifications/read-all` | Auth | — | `204 No Content` |
| `GET` | `/audit-logs` | `admin`, `kepala` | — | Array audit log |
