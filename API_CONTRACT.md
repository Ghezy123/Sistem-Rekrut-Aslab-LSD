# Kontrak REST API — RekrutAslab (Frontend ↔ Backend)

Frontend **RekrutAslab** menggunakan *dual-mode adapter* di `src/services/api.js` dan `src/services/httpClient.js`:
- **Mode Backend Supabase (Aktif di `.env`):** Di-deploy turnkey pada **Supabase Edge Function (`api`)** + **PostgreSQL 17 (3NF)** + **Private Storage (`berkas-pdf`)** — lihat [backend/README.md](backend/README.md). Contoh nilai: `VITE_API_BASE_URL=https://injyvbdekhprgfrtovan.supabase.co/functions/v1/api`.
- **Mode Mandiri (Frontend-only offline fallback):** Kosongkan `VITE_API_BASE_URL`. Seluruh CRUD disimpan persisten di `localStorage` dan file PDF asli (CV & Transkrip) disimpan di **IndexedDB**.

> **Akun bootstrap awal (mode Supabase & mode mandiri) — semua password `aslab123` (segera ubah sebelum produksi):**
> - Admin: `admin` / `admin@lsd.ac.id`
> - Koordinator Lab: `koordinator` (atau `koordinator lab`) / `koordinator@lsd.ac.id`
> - Kepala Lab: `kepala` (atau `kepala lab`) / `kepalalab@lsd.ac.id`
> - Mahasiswa: `mahasiswa` / `mahasiswa@lsd.ac.id`

---

## Autentikasi & Header Umum
- Header otomatis: `Authorization: Bearer <token>` (atau cookie `HttpOnly` dengan `credentials: "include"`).
- Format error standar: `{ "message": "Pesan ringkas", "errors": { ... } }` dengan status HTTP `400/401/403/404/409/422`.
- Response `401` otomatis membersihkan sesi dan mengarahkan ke `/login`.

---

## Daftar Endpoint

### 0. Publik — Info OR & Pendaftaran Pra-Login (Opsi B)
| Method | Endpoint | Role | Request | Response |
|---|---|---|---|---|
| `GET` | `/periods/public` | Publik | — | `{ id, nama, label, tanggalMulai, tanggalTutup, status }` *(non-PII saja)* |
| `POST` | `/public/register` | Publik | **`multipart/form-data`**: `nim`, `nama`, `email`, `password`, `periode_id`, `jadwal_kuliah` (JSON string), `cv` (PDF ≤ 5MB), `transkrip` (PDF ≤ 5MB) | `{ nim, nama, email, periodeNama, tanggalDaftar, status: "Pending" }` |

> **Wajib di server untuk `/public/register`:** paksa `role = "mahasiswa"` & `status = "Pending"` (abaikan input role dari client), langsung hash password (Argon2id/bcrypt), rate-limit ketat per IP (+ CAPTCHA/Turnstile saat produksi), validasi magic bytes `%PDF-1.x/2.x`, dan gunakan pesan duplikat netral (anti-enumerasi).

### 1. Auth (`FR-01B`, `FR-21`)
| Method | Endpoint | Role | Request | Response |
|---|---|---|---|---|
| `POST` | `/auth/login` | Publik | `{ identifier, password }` *(verifikasi hash password dulu baru cek `status === "Pending"` agar tidak bocorkan status akun)* | `{ token, user: { id, nimNip, nama, email, role, status } }` |
| `POST` | `/auth/logout` | Auth | — | `204 No Content` |
| `GET` | `/auth/me` | Auth | — | `{ id, nimNip, nama, email, role, status }` |
| `PATCH` | `/auth/profile` | Auth | `{ nama, email, currentPassword?, newPassword? }` | `{ id, nimNip, nama, email, role, status }` |

### 2. Manajemen Akun & Aktivasi Pendaftar (`FR-01A`, `BR-11`)
| Method | Endpoint | Role | Request |
|---|---|---|---|
| `GET` | `/users` | `admin` | — *(sertakan `status: "Aktif" \| "Pending"`, `pendingPeriodNama?`, `tanggalDaftar?`)* |
| `POST` | `/users` | `admin` | `{ nimNip, nama, email, role, password }` |
| `PATCH` | `/users/:id` | `admin` | `{ nimNip, nama, email, role }` |
| `POST` | `/users/:id/reset-password` | `admin` | `{ newPassword }` |
| `POST` | `/users/:id/approve` | `admin` | — *(ubah `status` → `"Aktif"` + kirim notif ke mahasiswa & koordinator)* |
| `POST` | `/users/:id/reject` | `admin` | — *(hapus akun `Pending`, lamaran & file PDF terkait; `204 No Content`)* |
| `DELETE` | `/users/:id` | `admin` | — |

### 3. Periode & Kelas Praktikum (`FR-13`)
| Method | Endpoint | Role | Request |
|---|---|---|---|
| `GET` | `/periods` | Auth | — |
| `POST` | `/periods` | `koordinator` | `{ nama, label, tanggalMulai, tanggalTutup, status }` |
| `PATCH` | `/periods/:id` | `koordinator` | `{ nama, label, tanggalMulai, tanggalTutup, status }` |
| `PATCH` | `/periods/:id/extend` | `koordinator` | `{ tanggalTutup, bukaKembali?, alasan? }` *(validasi `tanggalTutup >` tanggal tutup lama)* |
| `DELETE` | `/periods/:id` | `koordinator` | — |
| `GET` | `/classes?periodeId=` | Auth | Query opsional `periodeId` (default periode aktif) |
| `POST` | `/classes` | `koordinator` | `{ periodeId?, kodeMk?, mataKuliah, kelas, hari, jamMulai, jamSelesai, lokasi, minAsisten }` |
| `PATCH` | `/classes/:id` | `koordinator` | Sama seperti `POST` |
| `DELETE` | `/classes/:id` | `koordinator` | — |

### 4. Pendaftaran, Berkas PDF & Seleksi (`FR-02`–`FR-07`, `FR-12`, `FR-14`)
| Method | Endpoint | Role | Request |
|---|---|---|---|
| `GET` | `/applications/me` | `mahasiswa` | Mengembalikan seluruh riwayat lamaran milik user lintas periode |
| `GET` | `/applications?periodeId=` | `koordinator`, `kepala` | Query opsional `periodeId` (default periode aktif, hanya akun `status: "Aktif"`) |
| `POST` | `/applications` | `mahasiswa` | **`multipart/form-data`**: `periode_id`, `jadwal_kuliah` (JSON string array), `cv` (File PDF ≤ 5MB), `transkrip` (File PDF ≤ 5MB) |
| `GET` | `/applications/:id/files/:type` | `mahasiswa` (milik sendiri), `koordinator`, `kepala` | `:type` = `cv` \| `transkrip`. Response `application/pdf` binary |
| `PATCH` | `/applications/:id/verify` | `koordinator` | `{ statusBerkas: "Terverifikasi" \| "Tidak Lolos", catatanBerkas? }` |
| `PATCH` | `/applications/:id/interview-schedule` | `koordinator` | `{ tanggal, jam, ruang, pewawancara?, status? }` |
| `PATCH` | `/applications/:id/upgrading-schedule` | `koordinator` | `{ tanggal, jam, ruang, status? }` |
| `PATCH` | `/applications/:id/interview-confirm` | `mahasiswa` | `{ konfirmasi: "Hadir" \| "Reschedule" }` |
| `PATCH` | `/applications/:id/grades` | `koordinator` | `{ nilaiWawancara?, nilaiLatihan?, nilaiTB?, statusKelulusan? }` |
| `POST` | `/applications/announce` | `koordinator` | `{ periodeId? }` |

### 5. Pemilihan Jadwal Mengajar (`FR-08`, `FR-09`, `NFR-09`)
| Method | Endpoint | Role | Request |
|---|---|---|---|
| `POST` | `/schedules/select` | `mahasiswa` (`Lulus`) | `{ classId }` *(wajib transaksi DB & cek bentrok per periode server-side)* |
| `DELETE` | `/schedules/:classId` | `mahasiswa` (`Lulus`) | — |

### 6. Pengesahan & Honorarium (`FR-10`, `FR-11`, `BR-01`, `BR-10`)
| Method | Endpoint | Role | Request |
|---|---|---|---|
| `GET` | `/approvals/current?periodeId=` | Auth | Query opsional `periodeId` (default periode aktif) |
| `POST` | `/approvals/approve` | `kepala` | `{ periodeId? }` *(tolak `422` jika ada kelas `< minAsisten`; otomatis tutup `status` periode → `"Ditutup"`)* |
| `POST` | `/approvals/revise` | `kepala` | `{ catatan, periodeId? }` |
| `GET` | `/honorarium/config?periodeId=` | `kepala` | Query opsional `periodeId` (default periode aktif) |
| `PUT` | `/honorarium/tariff` | `kepala` | `{ tarifPerJam, pertemuanPerSemester, periodeId? }` |

### 7. Notifikasi & Audit Log (`FR-17`, `NFR-06`)
| Method | Endpoint | Role | Request |
|---|---|---|---|
| `GET` | `/notifications` | Auth | — |
| `PATCH` | `/notifications/read-all` | Auth | — |
| `GET` | `/audit-logs` | `admin`, `kepala` | — |
