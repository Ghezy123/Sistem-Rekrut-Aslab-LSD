# Kontrak REST API — RekrutAslab (Frontend ↔ Backend)

Frontend **RekrutAslab** menggunakan *dual-mode adapter* di `src/services/api.js` dan `src/services/httpClient.js`:
- **Mode Backend (Produksi/Integrasi):** Buat file `.env` dari `.env.example` lalu isi `VITE_API_BASE_URL=http://localhost:8000/api` (sesuaikan host backend).
- **Mode Mandiri (Frontend-only sebelum backend siap):** Kosongkan `VITE_API_BASE_URL`. Seluruh CRUD disimpan persisten di `localStorage` dan file PDF asli (CV & Transkrip) disimpan di **IndexedDB**.

> **Akun dummy sementara mode mandiri (tanpa backend) — semua password `aslab123`:**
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

### 1. Auth (`FR-01B`, `FR-21`)
| Method | Endpoint | Role | Request | Response |
|---|---|---|---|---|
| `POST` | `/auth/login` | Publik | `{ identifier, password }` | `{ token, user: { id, nimNip, nama, email, role } }` |
| `POST` | `/auth/logout` | Auth | — | `204 No Content` |
| `GET` | `/auth/me` | Auth | — | `{ id, nimNip, nama, email, role }` |
| `PATCH` | `/auth/profile` | Auth | `{ nama, email, currentPassword?, newPassword? }` | `{ id, nimNip, nama, email, role }` |

### 2. Manajemen Akun (`FR-01A`, `BR-11`)
| Method | Endpoint | Role | Request |
|---|---|---|---|
| `GET` | `/users` | `admin` | — |
| `POST` | `/users` | `admin` | `{ nimNip, nama, email, role, password }` |
| `PATCH` | `/users/:id` | `admin` | `{ nimNip, nama, email, role }` |
| `POST` | `/users/:id/reset-password` | `admin` | `{ newPassword }` |
| `DELETE` | `/users/:id` | `admin` | — |

### 3. Periode & Kelas Praktikum (`FR-13`)
| Method | Endpoint | Role | Request |
|---|---|---|---|
| `GET` | `/periods` | Auth | — |
| `POST` | `/periods` | `koordinator` | `{ nama, label, tanggalMulai, tanggalTutup, status }` |
| `PATCH` | `/periods/:id` | `koordinator` | `{ nama, label, tanggalMulai, tanggalTutup, status }` |
| `DELETE` | `/periods/:id` | `koordinator` | — |
| `GET` | `/classes` | Auth | — |
| `POST` | `/classes` | `koordinator` | `{ kodeMk?, mataKuliah, kelas, hari, jamMulai, jamSelesai, lokasi, minAsisten }` |
| `PATCH` | `/classes/:id` | `koordinator` | Sama seperti `POST` |
| `DELETE` | `/classes/:id` | `koordinator` | — |

### 4. Pendaftaran, Berkas PDF & Seleksi (`FR-02`–`FR-07`, `FR-12`, `FR-14`)
| Method | Endpoint | Role | Request |
|---|---|---|---|
| `GET` | `/applications/me` | `mahasiswa` | — |
| `GET` | `/applications` | `koordinator`, `kepala` | — |
| `POST` | `/applications` | `mahasiswa` | **`multipart/form-data`**: `periode_id`, `jadwal_kuliah` (JSON string array), `cv` (File PDF ≤ 2MB), `transkrip` (File PDF ≤ 2MB) |
| `GET` | `/applications/:id/files/:type` | `mahasiswa` (milik sendiri), `koordinator` | `:type` = `cv` \| `transkrip`. Response `application/pdf` binary |
| `PATCH` | `/applications/:id/verify` | `koordinator` | `{ statusBerkas: "Terverifikasi" \| "Tidak Lolos", catatanBerkas? }` |
| `PATCH` | `/applications/:id/interview-schedule` | `koordinator` | `{ tanggal, jam, ruang, pewawancara?, status? }` |
| `PATCH` | `/applications/:id/upgrading-schedule` | `koordinator` | `{ tanggal, jam, ruang, status? }` |
| `PATCH` | `/applications/:id/interview-confirm` | `mahasiswa` | `{ konfirmasi: "Hadir" \| "Reschedule" }` |
| `PATCH` | `/applications/:id/grades` | `koordinator` | `{ nilaiWawancara?, nilaiLatihan?, nilaiTB?, statusKelulusan? }` |
| `POST` | `/applications/announce` | `koordinator` | — |

### 5. Pemilihan Jadwal Mengajar (`FR-08`, `FR-09`, `NFR-09`)
| Method | Endpoint | Role | Request |
|---|---|---|---|
| `POST` | `/schedules/select` | `mahasiswa` (`Lulus`) | `{ classId }` *(wajib transaksi DB & cek bentrok server-side)* |
| `DELETE` | `/schedules/:classId` | `mahasiswa` (`Lulus`) | — |

### 6. Pengesahan & Honorarium (`FR-10`, `FR-11`, `BR-01`, `BR-10`)
| Method | Endpoint | Role | Request |
|---|---|---|---|
| `GET` | `/approvals/current` | Auth | — |
| `POST` | `/approvals/approve` | `kepala` | — *(tolak `422` jika ada kelas `< 6` asisten)* |
| `POST` | `/approvals/revise` | `kepala` | `{ catatan }` |
| `GET` | `/honorarium/config` | `kepala` | — |
| `PUT` | `/honorarium/tariff` | `kepala` | `{ tarifPerJam, pertemuanPerSemester }` |

### 7. Notifikasi & Audit Log (`FR-17`, `NFR-06`)
| Method | Endpoint | Role | Request |
|---|---|---|---|
| `GET` | `/notifications` | Auth | — |
| `PATCH` | `/notifications/read-all` | Auth | — |
| `GET` | `/audit-logs` | `admin`, `kepala` | — |
