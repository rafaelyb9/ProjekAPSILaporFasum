# LaporFasum

**Sistem Informasi Pelaporan dan Pemantauan Fasilitas Publik Rusak Berbasis Web tingkat Kecamatan.**

LaporFasum membantu warga melaporkan fasilitas publik yang rusak (lampu jalan, jembatan, drainase, dan sebagainya) melalui alur yang ketat dan terverifikasi:

> **Pindai QR akses website → autentikasi → halaman utama (history-first) → upvote laporan yang sama atau buat laporan baru dengan mengetik nama fasilitas di formulir + validasi GPS (Haversine) → petugas menindaklanjuti → email notifikasi → galeri publik Before/After.**

> **Catatan alur QR**: QR code **hanya untuk membuka halaman web LaporFasum** (`{APP_URL}/`), bukan mengunci fasilitas. Pelaporan fasilitas dilakukan manual dengan mengisi formulir dan **mengetik sendiri nama fasilitas** (bukan memilih dari daftar) — warga tidak perlu memindai QR lagi saat melapor.

Aplikasi dibangun dengan **Node.js + Express + EJS + MySQL (mysql2)** dan seluruh aset (CSS, JS, font) dilayani secara lokal tanpa CDN, sehingga halaman ringan dan cepat dimuat.

---

## Daftar Isi

1. [Fitur Utama](#1-fitur-utama)
2. [Teknologi](#2-teknologi)
3. [Struktur Proyek](#3-struktur-proyek)
4. [Skema Database](#4-skema-database)
5. [Alur & Aturan Bisnis](#5-alur--aturan-bisnis)
6. [Instalasi & Menjalankan Aplikasi](#6-instalasi--menjalankan-aplikasi)
7. [Konfigurasi `.env`](#7-konfigurasi-env)
8. [Panduan Konfigurasi Geofencing (Haversine)](#8-panduan-konfigurasi-geofencing-haversine)
9. [Panduan Konfigurasi SMTP Email](#9-panduan-konfigurasi-smtp-email)
10. [APP_URL, QR Akses Website & Cara Coba dari HP](#10-app_url-qr-akses-website--cara-coba-dari-hp)
11. [Akun Demo](#11-akun-demo)
12. [Daftar Halaman & Endpoint API](#12-daftar-halaman--endpoint-api)
13. [Panduan Pengujian Black Box Manual](#13-panduan-pengujian-black-box-manual)
14. [Pengujian Otomatis (`npm test`)](#14-pengujian-otomatis-npm-test)
15. [Catatan Teknis & Keamanan](#15-catatan-teknis--keamanan)
16. [Troubleshooting](#16-troubleshooting)

---

## 1. Fitur Utama

| Peran | Fitur |
| --- | --- |
| **Warga (mobile-first)** | Buka website lewat QR (satu QR akses website) atau alamat langsung, daftar & login, halaman utama *history-first* untuk semua fasilitas (laporan aktif + riwayat selesai/ditolak, filter tampilan per fasilitas), upvote laporan aktif, buat laporan baru dengan **mengetik nama fasilitas di formulir** + verifikasi GPS Haversine + unggah foto Before, halaman **Laporan Saya**, akses **Galeri Publik**. |
| **Petugas / Admin Kecamatan (desktop-friendly)** | Login portal petugas, dashboard antrean laporan terurut **`Jumlah_Upvote DESC`**, filter kategori fasilitas & status, detail laporan, ubah status **Pending → Diproses**, **Diproses → Selesai** (wajib Foto After + catatan perbaikan), tolak laporan (Pending → Ditolak), halaman cetak **QR Akses Website** + daftar fasilitas. |
| **Publik** | Landing page dengan tombol masuk/daftar, **satu QR akses website**, daftar fasilitas terdaftar, **Galeri Transparansi Publik** berisi perbandingan foto Before/After dengan slider geser, catatan perbaikan, nama petugas, dan tanggal selesai. |
| **Sistem** | Geofencing server-side & client-side (rumus Haversine), email konfirmasi saat lapor & email penyelesaian saat laporan selesai (SMTP Nodemailer, fallback outbox saat pengembangan), ID laporan `LAP-YYYYMMDD-XXX`, hash password Bcrypt, session management, proteksi CSRF, Helmet + CSP, rate limit autentikasi, validasi unggahan (JPG/PNG/WEBP maks. 5 MB). |

---

## 2. Teknologi

- **Runtime & framework**: Node.js (≥ 20.14), Express 4, EJS (server-side rendering)
- **Database**: MySQL 8 / MariaDB 10.4+ dengan driver `mysql2/promise` (semua tabel `ENGINE=InnoDB`)
- **Autentikasi & sesi**: `express-session` (cookie `laporfasum.sid`), `bcryptjs` (hash Bcrypt cost 10), token CSRF per sesi
- **Unggah berkas**: Multer (disk storage, nama berkas UUID, maks. 5 MB, MIME JPG/PNG/WEBP)
- **Email**: Nodemailer (SMTP; mode `jsonTransport` + `logs/email-outbox.log` bila `SMTP_HOST` kosong)
- **QR Code**: package `qrcode` (dirender sebagai data URL PNG)
- **Keamanan**: Helmet + Content Security Policy ketat (`script-src 'self'`, `script-src-attr 'none'`), `express-rate-limit` untuk login/register
- **Front-end**: HTML5, CSS3 (mobile-first, font lokal Plus Jakarta Sans `.woff2`), JavaScript vanilla (tanpa framework/CDN), HTML5 Geolocation API + Haversine
- **Pengujian**: `node:test` + `fetch` + `smtp-server` (penangkap SMTP lokal)

---

## 3. Struktur Proyek

```text
web/
├── database.sql                  # Skema 6 tabel InnoDB + data dummy (siap impor)
├── server.js                     # Entry point: cek koneksi DB lalu menjalankan server
├── package.json
├── .env.example                  # Contoh konfigurasi lingkungan
├── .env                          # Konfigurasi lokal (tidak di-commit)
├── scripts/
│   └── init-db.js                # Inisialisasi database dari database.sql (npm run db:init)
├── src/
│   ├── app.js                    # Konfigurasi Express: Helmet/CSP, session, static, routes, error handler
│   ├── config.js                 # Pembaca .env & validasi konfigurasi geofencing
│   ├── db.js                     # Connection pool mysql2 + helper query() & withTransaction()
│   ├── mailer.js                 # Template & pengiriman email (SMTP / outbox)
│   ├── middleware/
│   │   ├── auth.js               # Penjaga halaman/API warga & petugas
│   │   ├── csrf.js               # Pembuatan & verifikasi token CSRF
│   │   └── upload.js             # Konfigurasi Multer (tipe, ukuran, penamaan berkas)
│   ├── routes/
│   │   ├── public.routes.js      # Landing + QR akses website (buildSiteQr), Galeri publik
│   │   ├── auth.routes.js        # Register/login/logout warga & petugas
│   │   ├── warga.routes.js       # Halaman warga, API lapor baru, API upvote
│   │   └── petugas.routes.js     # Dashboard, detail, proses/selesai/tolak, halaman QR
│   └── utils/
│       ├── geofence.js           # Haversine & validasi radius (server-side)
│       ├── format.js             # Format tanggal, angka, teks, URL unggahan
│       ├── files.js              # Hapus berkas aman & path unggahan publik
│       ├── http.js               # asyncHandler, session helpers, ID generator, error HTTP
│       └── icons.js              # Ikon SVG inline
├── views/                        # Template EJS
│   ├── partials/                 # head, brand, public-header, site-footer, scripts
│   ├── landing.ejs               # Beranda: CTA masuk/daftar + QR akses website + daftar fasilitas
│   ├── auth.ejs                  # Login / Daftar warga (tab)
│   ├── galeri.ejs                # Galeri publik Before/After
│   ├── warga/
│   │   ├── app.ejs               # Halaman utama warga (history-first) semua fasilitas + filter tampilan
│   │   ├── laporan-baru.ejs      # Form laporan baru: input teks nama fasilitas + kartu verifikasi GPS
│   │   └── laporan-saya.ejs      # Riwayat laporan milik warga
│   ├── petugas/
│   │   ├── login.ejs             # Login portal petugas
│   │   ├── _sidebar.ejs          # Sidebar dashboard
│   │   ├── dashboard.ejs         # Statistik, filter, antrean laporan
│   │   ├── laporan-detail.ejs    # Detail laporan + panel aksi petugas
│   │   └── qr.ejs                # Kartu QR akses website siap cetak + daftar fasilitas
│   └── errors/                   # Halaman 404 & 500
├── public/
│   ├── css/style.css             # Base, komponen, landing, auth
│   ├── css/pages.css             # Halaman aplikasi warga, form, galeri, dashboard, QR, print
│   ├── js/common.js              # Toast, LF.api (CSRF), Haversine, mini map, header, sidebar, logout
│   ├── js/auth.js                # Tab & submit login/register warga + petugas
│   ├── js/app.js                 # Upvote & "Cek posisi saya"
│   ├── js/laporan-baru.js        # Geofencing GPS, validasi, pratinjau foto, kirim laporan
│   ├── js/petugas.js             # Proses, tolak, selesaikan laporan, unggah foto After, filter otomatis
│   ├── js/galeri.js              # Slider perbandingan Before/After
│   ├── fonts/plus-jakarta-sans-latin.woff2
│   ├── favicon.svg
│   └── uploads/laporan/          # Tujuan unggahan foto (Before & After)
├── logs/                         # email-outbox.log (mode pengembangan, dibuat otomatis)
└── tests/
    └── blackbox.test.js          # Pengujian black box end-to-end 4 skenario + skema DB
```

---

## 4. Skema Database

Berkas `database.sql` membuat database `laporfasum` berisi **6 tabel `ENGINE=InnoDB`** dengan karakter set `utf8mb4`:

| Tabel | Primary Key | Kolom penting | Keterangan |
| --- | --- | --- | --- |
| `MASYARAKAT` | `ID_Masyarakat` VARCHAR(16) | `Nama_Lengkap`, `Email` (UNIQUE), `Password_Hash`, `No_HP`, `Created_At` | Akun warga. Password disimpan sebagai hash Bcrypt. |
| `FASILITAS_UMUM` | `ID_Fasilitas` INT AUTO_INCREMENT | `Kode_QR` (UNIQUE), `Nama_Fasilitas`, **`Kategori_Fasilitas`**, `Lokasi_Deskripsi` | Sumber identitas & **kategori** fasilitas. |
| `PETUGAS` | `ID_Petugas` VARCHAR(15) | `Nama_Petugas`, `Email` (UNIQUE), `Password_Hash`, `Role` (`Admin_Kecamatan` / `Petugas_Lapangan`) | Akun portal petugas. |
| `LAPORAN` | `ID_Laporan` VARCHAR(20) | `ID_Masyarakat`→MASYARAKAT, `ID_Fasilitas`→FASILITAS_UMUM, `Deskripsi_Kerusakan`, `Foto_Before`, `Latitude`, `Longitude`, `Jumlah_Upvote`, `Status_Laporan` (`Pending`/`Diproses`/`Selesai`/`Ditolak`), `Tanggal_Lapor` | **Tidak memiliki kolom kategori** — kategori laporan mengikuti `FASILITAS_UMUM.Kategori_Fasilitas`. |
| `UPVOTE` | `ID_Upvote` INT AUTO_INCREMENT | `ID_Laporan`→LAPORAN, `ID_Masyarakat`→MASYARAKAT, `Waktu_Upvote`, **`UNIQUE KEY unique_user_upvote (ID_Laporan, ID_Masyarakat)`** | Satu akun hanya dapat mendukung satu laporan satu kali. |
| `PENANGANAN` | `ID_Penanganan` INT AUTO_INCREMENT | `ID_Laporan`→LAPORAN (UNIQUE), `ID_Petugas`→PETUGAS, `Foto_After`, `Catatan_Perbaikan`, `Tanggal_Selesai` | Bukti penyelesaian; menjadi sumber foto After & catatan di galeri. |

- **Semua Foreign Key** memakai `ON DELETE CASCADE ON UPDATE CASCADE`.
- **Data dummy** di `database.sql`: 1 admin kecamatan (`PTG-ADM-001`), 2 fasilitas (`FASUM-KEC-001` *Lampu Penerangan Jalan Simpang Kartasura* kategori *Penerangan Jalan*; `FASUM-KEC-002` *Jembatan Penyeberangan Kertonatan* kategori *Jalan & Jembatan*), dan 1 warga (`MSY0000000000001`). Kolom `Kode_QR` tetap ada di database sebagai kode identitas fasilitas, tetapi **tidak lagi dipakai sebagai QR pelaporan**.
- **Kategori bersifat data, bukan hardcode**: untuk menambah kategori baru, tambahkan baris di `FASILITAS_UMUM` dengan `Kategori_Fasilitas` baru. Nama fasilitas yang diketik di form laporan, kategori laporan (otomatis dari baris fasilitas yang cocok), filter dashboard petugas, dan email otomatis mengikuti data tersebut.
- **Fasilitas dari ketikan warga**: nama fasilitas yang diketik pelapor dicocokkan dengan `FASILITAS_UMUM.Nama_Fasilitas` (tidak peka huruf besar/kecil, collation `utf8mb4_unicode_ci`, spasi berlebih dirapikan). Bila belum ada, sistem otomatis membuat baris `FASILITAS_UMUM` baru dengan `Kode_QR` unik berpola `FASUM-WRG-<stempel>-<acak>`, `Kategori_Fasilitas = 'Lainnya'`, dan `Lokasi_Deskripsi = 'Dilaporkan warga di <KECAMATAN_NAMA>'` di dalam transaksi yang sama dengan laporan.

---

## 5. Alur & Aturan Bisnis

### 5.1 Alur utama

1. **QR akses website** — satu QR mengarah ke `{APP_URL}/` (halaman landing). QR **hanya membuka halaman web**, tidak mengunci atau memilih fasilitas.
   - Tamu melihat landing berisi tombol **Masuk / Daftar Warga**, QR akses website, daftar fasilitas, dan tautan galeri publik.
   - Warga yang sudah login dan membuka `/` langsung diarahkan ke `/app`.
   - Parameter lama `?kode_qr=...` diabaikan (tidak ada `locked_facility` di sesi).
2. **Halaman utama warga (history-first)** — `/app` menampilkan laporan aktif **semua fasilitas** (Pending/Diproses, terurut Diproses → Pending → upvote terbanyak → terbaru) sebelum form laporan baru, lalu riwayat Selesai/Ditolak dan daftar fasilitas. Warga dapat **Upvote** laporan aktif, memfilter tampilan riwayat per fasilitas lewat `?fasilitas=<ID_Fasilitas>` (hanya filter tampilan, bukan mengunci), atau menekan **+ Buat Laporan Baru**.
3. **Lapor baru dengan geofencing** — `/laporan/baru` dapat diakses semua warga login (tanpa QR):
   - **Nama fasilitas diketik bebas** oleh pelapor lewat input teks `nama_fasilitas` (wajib, maks. 120 karakter) — form tidak lagi memakai dropdown/list pilihan fasilitas. Opsional, tautan `?fasilitas=<ID>` (mis. dari kartu fasilitas di landing) hanya mengisi awal kolom nama dengan nama fasilitas tersebut; pelapor tetap dapat mengubahnya.
   - Server merapikan spasi berlebih lalu **mencocokkan nama** dengan `FASILITAS_UMUM.Nama_Fasilitas` (tidak peka huruf besar/kecil). Bila cocok, laporan menempel ke fasilitas tersebut dan kategori mengikuti `Kategori_Fasilitas`-nya. Bila belum terdaftar, server otomatis membuat fasilitas baru (`Kode_QR` unik `FASUM-WRG-...`, kategori `Lainnya`, lokasi `Dilaporkan warga di <KECAMATAN_NAMA>`) dalam transaksi yang sama dengan penyimpanan laporan. Tidak ada input kategori bebas dari klien; field `kategori` diabaikan.
   - Browser membaca GPS otomatis; jarak ke pusat kecamatan dihitung dengan **rumus Haversine** (`LF.haversine`, radius bumi 6.371.000 m). Tombol kirim hanya aktif bila berada **di dalam radius**.
   - Server **selalu memvalidasi ulang** koordinat & radius (tidak mempercayai klaim klien). Di luar radius → HTTP 422 kode `OUTSIDE_RADIUS`.
   - Nama fasilitas, deskripsi, dan foto Before wajib. Bila `nama_fasilitas` kosong → HTTP 400 `"Maaf, silahkan lengkapi data"`; bila lebih dari 120 karakter → HTTP 400 `"Nama fasilitas maksimal 120 karakter."`. Foto divalidasi JPG/PNG/WEBP maks. 5 MB, disimpan sebagai `public/uploads/laporan/<timestamp>-<uuid>.<ext>`, dan path DB `uploads/laporan/<file>`. Validasi kelengkapan, nama, dan radius dilakukan sebelum fasilitas baru dibuat, sehingga laporan yang ditolak tidak meninggalkan baris `FASILITAS_UMUM` atau berkas.
   - ID laporan dibuat dengan format **`LAP-YYYYMMDD-XXX`** (urutan harian `001`–`999`, aman dari duplikasi melalui transaksi + retry).
   - Setelah tersimpan (status `Pending`), **email konfirmasi** dikirim ke email pelapor, lalu warga diarahkan ke `/app?laporan=ID` (kartu baru ditandai *"Baru saja dikirim"*).
4. **Upvote** — `POST /api/laporan/:id/upvote` (hanya warga login):
   - Hanya untuk laporan berstatus `Pending` atau `Diproses`.
   - Duplikat oleh akun yang sama ditolak HTTP 409 kode `ALREADY_VOTED` dengan pesan persis `"Anda sudah mendukung laporan ini"`; constraint `unique_user_upvote` menjaga integritas di level database.
   - Laporan `Selesai`/`Ditolak` ditolak dengan kode `REPORT_CLOSED`.
5. **Petugas menindaklanjuti** — `/petugas/login` → `/petugas/dashboard`:
   - Antrean terurut **`Jumlah_Upvote DESC`**, lalu `Tanggal_Lapor ASC`, `ID_Laporan ASC`.
   - Filter berdasarkan **kategori fasilitas** (`FASILITAS_UMUM.Kategori_Fasilitas`) dan status; pilihan filter langsung dikirim otomatis.
   - Transisi status yang sah:
     - `Pending → Diproses` (tombol *Ubah Status ke Diproses*)
     - `Diproses → Selesai` (wajib **Foto After** + **Catatan Perbaikan**; menyimpan baris `PENANGANAN` dan mengubah status dalam satu transaksi)
     - `Pending → Ditolak` (tombol *Tolak Laporan*, tanpa email)
   - Menyelesaikan laporan yang masih `Pending` ditolak (HTTP 409, harus `Diproses` terlebih dulu); memproses/menolak laporan yang sudah tidak `Pending` juga ditolak.
   - Setelah `Selesai`: **email notifikasi penyelesaian** dikirim ke pelapor dan laporan otomatis tampil di **Galeri Publik**.
6. **Galeri publik** — `/galeri` (tanpa login) menampilkan laporan `Selesai` beserta slider Before/After (`input[type=range]`), catatan perbaikan, nama petugas, dan tanggal selesai.

### 5.2 Pesan validasi (harus sama persis)

| Pesan | Kapan muncul |
| --- | --- |
| `Maaf, silahkan lengkapi data` | Register/login dengan field kosong; lapor baru tanpa nama fasilitas, tanpa deskripsi, atau tanpa foto; petugas menyelesaikan laporan tanpa catatan atau tanpa foto After. Divalidasi di klien **dan** server. |
| `Data tidak valid` | Email atau password salah saat login warga maupun login petugas. |
| `Anda sudah mendukung laporan ini` | Upvote kedua kali oleh akun yang sama (HTTP 409, `ALREADY_VOTED`). |
| `Anda berada di luar radius lokasi fasilitas` | Lapor baru dari koordinat di luar radius (HTTP 422, `OUTSIDE_RADIUS`); tampil di kartu GPS dan toast. |

Pesan kesalahan lain (format email, password < 6 karakter, email sudah terdaftar, format/ukuran foto, dsb.) dijelaskan secara spesifik di respons API.

---

## 6. Instalasi & Menjalankan Aplikasi

### Prasyarat

- **Node.js ≥ 20.14** (disarankan versi LTS terbaru; versi saat pengembangan: Node 26)
- **MySQL 8** atau **MariaDB 10.4+** yang sedang berjalan
- Akun database yang berhak membuat database & tabel (default: `root` tanpa password di `127.0.0.1:3306`)

> **Pengguna Windows/PowerShell**: bila `npm` diblokir kebijakan eksekusi skrip (`npm.ps1`), gunakan `npm.cmd` (mis. `npm.cmd install`, `npm.cmd start`, `npm.cmd test`).

### Langkah instalasi

```bash
# 1. Masuk ke folder proyek
cd web

# 2. Pasang dependensi
npm install

# 3. Salin konfigurasi lingkungan, lalu sesuaikan bila perlu
copy .env.example .env        # Windows (cmd/PowerShell)
# cp .env.example .env        # Linux/macOS

# 4. Inisialisasi database (membuat database + 6 tabel + data dummy dari database.sql)
npm run db:init

# 5. Jalankan aplikasi
npm start
```

Buka **http://localhost:3000**.

**Alternatif impor manual**: buat database dari berkas SQL, lalu pastikan `DB_NAME` di `.env` sesuai (default `laporfasum`):

```bash
mysql -u root -p < database.sql
```

**Reset data ke kondisi dummy**: jalankan lagi `npm run db:init` (atau impor ulang `database.sql`). Perintah ini menghapus & membuat ulang keenam tabel, dan **tidak** menghapus berkas foto lama di `public/uploads/laporan/` — bersihkan manual bila perlu.

### Skrip npm

| Perintah | Fungsi |
| --- | --- |
| `npm start` | Menjalankan server produksi/pengembangan (`node server.js`). |
| `npm run dev` | Menjalankan server dengan auto-restart (`node --watch server.js`). |
| `npm run db:init` | Menjalankan `database.sql` ke database sesuai `.env` (`scripts/init-db.js`). |
| `npm test` | Menjalankan pengujian black box end-to-end (database uji `laporfasum_test`). |

---

## 7. Konfigurasi `.env`

Salin dari `.env.example`:

```dotenv
NODE_ENV=development
PORT=3000
APP_URL=http://localhost:3000
SESSION_SECRET=ganti-dengan-secret-acak-yang-panjang

DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=
DB_NAME=laporfasum

KECAMATAN_NAMA=Kecamatan Kartasura
KOTA_NAMA=Kabupaten Sukoharjo
KECAMATAN_LAT=-7.552100
KECAMATAN_LNG=110.740500
KECAMATAN_RADIUS_M=1500

SMTP_HOST=
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASS=
SMTP_FROM="LaporFasum" <no-reply@laporfasum.id>
SMTP_IGNORE_TLS=false
SMTP_TLS_REJECT_UNAUTHORIZED=true

SHOW_DEMO_CREDENTIALS=true
```

| Variabel | Keterangan |
| --- | --- |
| `NODE_ENV` | `development` (default) atau `production`. Di produksi: cookie sesi `secure` (butuh HTTPS) dan aset statis di-cache 7 hari. |
| `PORT` | Port HTTP server (default `3000`). |
| `APP_URL` | URL publik aplikasi tanpa garis miring akhir. Dipakai untuk QR akses website (`{APP_URL}/`) dan tautan di dalam email. |
| `SESSION_SECRET` | Kunci penandatangan cookie sesi. **Wajib** diganti string acak panjang di produksi, mis.: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | Koneksi MySQL/MariaDB. |
| `KECAMATAN_NAMA`, `KOTA_NAMA` | Nama wilayah yang ditampilkan di UI, email, dan galeri. |
| `KECAMATAN_LAT`, `KECAMATAN_LNG`, `KECAMATAN_RADIUS_M` | Pusat & radius geofencing (derajat desimal & meter). Lihat [bagian 8](#8-panduan-konfigurasi-geofencing-haversine). |
| `SMTP_HOST` | Host SMTP. **Kosongkan untuk mode pengembangan** (email dicatat ke `logs/email-outbox.log`). |
| `SMTP_PORT`, `SMTP_SECURE` | Port SMTP & TLS langsung (`true` umumnya untuk port 465; `false` untuk 587/1025/2525). |
| `SMTP_USER`, `SMTP_PASS` | Kredensial SMTP (kosongkan bila server lokal tanpa autentikasi). |
| `SMTP_FROM` | Alamat pengirim, mis. `"LaporFasum" <no-reply@laporfasum.id>`. |
| `SMTP_IGNORE_TLS` | `true` untuk server SMTP lokal tanpa STARTTLS (Mailpit/MailHog/smtp-server). |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | `false` hanya bila memakai sertifikat self-signed. |
| `SHOW_DEMO_CREDENTIALS` | `true` menampilkan akun demo di halaman login (matikan di produksi). |

Setelah mengubah `.env`, **hentikan dan jalankan ulang** server.

---

## 8. Panduan Konfigurasi Geofencing (Haversine)

Geofencing LaporFasum bersifat **global untuk satu wilayah kecamatan**: pusat koordinat & radius diatur di `.env`, bukan per fasilitas.

```dotenv
KECAMATAN_NAMA=Kecamatan Kartasura
KOTA_NAMA=Kabupaten Sukoharjo
KECAMATAN_LAT=-7.552100
KECAMATAN_LNG=110.740500
KECAMATAN_RADIUS_M=1500
```

### Cara kerja

- **Rumus Haversine** (implementasi identik di server `src/utils/geofence.js` dan klien `public/js/common.js`):

  ```text
  a = sin²(Δφ/2) + cos φ1 · cos φ2 · sin²(Δλ/2)
  c = 2 · atan2(√a, √(1−a))
  d = R · c            dengan R = 6.371.000 meter
  ```

- **Klien** (`laporan-baru.js`): membaca `navigator.geolocation.getCurrentPosition` (`enableHighAccuracy: true`), menghitung jarak ke pusat, mengubah kartu GPS menjadi status `loading | inside | outside | error`, menggambar posisi pengguna pada peta mini SVG, dan **menonaktifkan tombol kirim** bila di luar radius.
- **Server** (`POST /api/laporan`): memvalidasi koordinat (`-90..90`, `-180..180`), lalu menghitung ulang jarak. Bila `jarak > KECAMATAN_RADIUS_M` → HTTP **422** `{ code: 'OUTSIDE_RADIUS', message: 'Anda berada di luar radius lokasi fasilitas' }`, berkas yang terlanjur diunggah dihapus, dan tidak ada baris `LAPORAN` yang dibuat.
- Perubahan `.env` langsung berlaku di halaman (`data-center-lat`, `data-center-lng`, `data-radius` dirender dari konfigurasi) setelah server dijalankan ulang. Tidak perlu mengubah kode.

### Cara mengubah koordinat & radius

1. Tentukan koordinat pusat wilayah (mis. dari Google Maps: klik kanan titik pusat → salin angka lintang, bujur).
2. Edit `.env`:

   ```dotenv
   KECAMATAN_NAMA=Kecamatan Grogol
   KOTA_NAMA=Kabupaten Sukoharjo
   KECAMATAN_LAT=-7.602000
   KECAMATAN_LNG=110.818900
   KECAMATAN_RADIUS_M=2000
   ```

3. Simpan, lalu jalankan ulang `npm start`.
4. Uji: buka `/laporan/baru` dan gunakan koordinat contoh berikut melalui Chrome DevTools → Sensors.

| Lokasi uji (pusat Kartasura `-7.5521, 110.7405`) | Latitude | Longitude | Jarak ke pusat | Status pada radius `1500` m (default `.env.example`) | Status pada radius `5500` m |
| --- | --- | --- | --- | --- | --- |
| Dalam radius | `-7.5501` | `110.7425` | ± 313 m | ✅ `inside` | ✅ `inside` |
| Luar radius (khusus radius 1500) | `-7.5750` | `110.7700` | ± 4,13 km | ❌ `outside` | ⚠️ masih `inside` (masuk radius 5500) |
| Luar radius (aman untuk radius 5500) | `-7.6300` | `110.8000` | ± 10,87 km | ❌ `outside` | ❌ `outside` |

> **Catatan**: batas validasi adalah `jarak ≤ radius`. Koordinat fasilitas di tabel `FASILITAS_UMUM` tidak dipakai untuk perhitungan; pusat layanan selalu `KECAMATAN_LAT/LNG`. Pengujian otomatis (`npm test`) selalu memakai radius `1500` m (diset lewat environment tes), sehingga koordinat luar radius lama tetap valid di tes.

> **Penting**: server hanya membaca `.env` saat start. Setelah mengubah `KECAMATAN_RADIUS_M` atau koordinat, hentikan lalu jalankan ulang server (`Ctrl+C`, kemudian `npm start` / `npm.cmd start`). Mode `npm run dev` (`node --watch`) tidak memantau perubahan `.env`.

---

## 9. Panduan Konfigurasi SMTP Email

Email dikirim dengan **Nodemailer** (`src/mailer.js`) pada dua momen:

1. **Konfirmasi penerimaan laporan** — subjek `[LaporFasum] Laporan LAP-YYYYMMDD-XXX diterima - <Nama Fasilitas>`.
2. **Notifikasi penyelesaian** — subjek `[LaporFasum] Laporan LAP-YYYYMMDD-XXX selesai ditangani` (berisi catatan perbaikan, nama petugas, tautan galeri).

Bila pengiriman gagal, laporan **tetap tersimpan**; respons API berisi `email_sent: false` dan UI menampilkan pesan peringatan.

### Mode pengembangan (tanpa SMTP)

Biarkan `SMTP_HOST=` kosong. Email tidak dikirim keluar, melainkan ditulis sebagai JSON per baris ke **`logs/email-outbox.log`** (berisi waktu, penerima, subjek, teks email) dan dicetak ringkas di konsol server:

```text
[email:outbox] "[LaporFasum] Laporan LAP-20261230-001 diterima - ..." -> warga@laporfasum.id (SMTP belum dikonfigurasi, lihat logs/email-outbox.log)
```

### Contoh A — Gmail (disarankan App Password)

1. Aktifkan Verifikasi 2 Langkah pada akun Google, lalu buat **App Password** (16 karakter) di <https://myaccount.google.com/apppasswords>.
2. Isi `.env`:

   ```dotenv
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=465
   SMTP_SECURE=true
   SMTP_USER=akunanda@gmail.com
   SMTP_PASS=abcdefghijklmnop
   SMTP_FROM="LaporFasum" <akunanda@gmail.com>
   SMTP_IGNORE_TLS=false
   ```

   (Alternatif port 587: `SMTP_PORT=587`, `SMTP_SECURE=false` — Nodemailer otomatis memakai STARTTLS.)

### Contoh B — Mailtrap (sandbox pengujian)

```dotenv
SMTP_HOST=sandbox.smtp.mailtrap.io
SMTP_PORT=2525
SMTP_SECURE=false
SMTP_USER=<username dari dashboard Mailtrap>
SMTP_PASS=<password dari dashboard Mailtrap>
SMTP_FROM="LaporFasum" <no-reply@laporfasum.id>
```

Email akan tertahan di inbox sandbox Mailtrap dan tidak terkirim ke penerima sungguhan.

### Contoh C — Mailpit / MailHog (server SMTP lokal)

```dotenv
SMTP_HOST=127.0.0.1
SMTP_PORT=1025
SMTP_SECURE=false
SMTP_USER=
SMTP_PASS=
SMTP_IGNORE_TLS=true
SMTP_FROM="LaporFasum" <no-reply@laporfasum.local>
```

Email dapat dilihat melalui antarmuka web Mailpit (`http://localhost:8025`) atau MailHog (`http://localhost:8025`).

### Contoh D — Server SMTP lokal milik pengujian otomatis

`npm test` menjalankan server penangkap `smtp-server` pada port acak dan mengarahkan `SMTP_HOST/PORT` ke sana, lalu memverifikasi email konfirmasi dan email penyelesaian benar-benar terkirim.

> Setelah mengubah konfigurasi SMTP, jalankan ulang server. Cek konsol: `Email : SMTP host:port` (bukan `mode outbox`).

---

## 10. APP_URL, QR Akses Website & Cara Coba dari HP

- Aplikasi memakai **satu QR akses website** yang berisi URL **`{APP_URL}/`** (dibuat oleh `buildSiteQr()` di `src/routes/public.routes.js`). QR ini hanya membuka halaman web LaporFasum — **bukan** mengunci atau memilih fasilitas. Warga lalu masuk/daftar dan mengetik nama fasilitas di formulir laporan.
- QR yang sama ditampilkan di landing page (`/`, penanda `data-site-qr` dan `data-site-url`) dan di halaman petugas **QR Website** (`/petugas/qr`).
- Untuk mencoba dari HP di jaringan Wi-Fi yang sama dengan komputer server:
  1. Cari IP LAN komputer, mis. `192.168.1.10` (`ipconfig` di Windows).
  2. Set di `.env`: `APP_URL=http://192.168.1.10:3000`, lalu jalankan ulang server.
  3. Izinkan Node.js melewati firewall Windows bila diminta, dan pastikan HP dapat membuka `http://192.168.1.10:3000`.
  4. Cetak/buka ulang QR (landing dan halaman QR otomatis memakai `APP_URL` terbaru).
- **Cetak QR**: login petugas → menu **QR Website** (`/petugas/qr`) menampilkan satu kartu QR akses website siap cetak (tombol **Cetak QR Code** + gaya `@media print`); daftar fasilitas terdaftar ditampilkan di sampingnya sebagai informasi dan tidak ikut tercetak.
- **Mengganti alamat QR**: cukup ubah `APP_URL` di `.env` lalu jalankan ulang server. Tidak ada QR per fasilitas yang perlu dikelola ulang.
- **Penting soal GPS di HP**: browser hanya mengizinkan Geolocation pada **konteks aman** — `http://localhost` atau **HTTPS**. Membuka `http://192.168.x.x:3000` dari HP umumnya akan memblokir pembacaan GPS. Solusi:
  - gunakan tunnel HTTPS (mis. `ngrok http 3000` / `cloudflared tunnel --url http://localhost:3000`) lalu set `APP_URL` ke URL HTTPS tersebut, atau
  - pasang reverse proxy HTTPS (Nginx/Caddy) di depan aplikasi, atau
  - untuk keperluan demo di Chrome HP, daftarkan origin pada `chrome://flags/#unsafely-treat-insecure-origin-as-secure`.
  - Saat `NODE_ENV=production` di belakang reverse proxy HTTPS, aplikasi memakai `trust proxy` dan cookie `secure`.

---

## 11. Akun Demo

Tersimpan di `database.sql` sebagai hash Bcrypt (bukan plain text):

| Peran | Email | Password |
| --- | --- | --- |
| Admin Kecamatan (petugas) | `admin@laporfasum.id` | `Admin123!` |
| Warga | `warga@laporfasum.id` | `Warga123!` |

Fasilitas demo (nama dapat diketik di formulir laporan; `Kode_QR` hanya kode identitas di database):

| Kode Fasilitas (`Kode_QR`) | Fasilitas | Kategori |
| --- | --- | --- |
| `FASUM-KEC-001` | Lampu Penerangan Jalan Simpang Kartasura | Penerangan Jalan |
| `FASUM-KEC-002` | Jembatan Penyeberangan Kertonatan | Jalan & Jembatan |

Bila pelapor mengetik nama yang sama persis (tanpa membedakan huruf besar/kecil) dengan salah satu fasilitas di atas, laporan otomatis memakai fasilitas & kategori tersebut. Nama lain yang belum terdaftar akan dicatat sebagai fasilitas baru berkategori **Lainnya** dengan kode `FASUM-WRG-...`.

Akun demo dapat ditampilkan di halaman login melalui `SHOW_DEMO_CREDENTIALS=true` (matikan di produksi).

---

## 12. Daftar Halaman & Endpoint API

### Halaman (SSR EJS)

| Metode | Path | Akses | Keterangan |
| --- | --- | --- | --- |
| GET | `/` | Publik | Landing page: CTA Masuk/Daftar, **QR akses website** (`{APP_URL}/`), daftar fasilitas + tautan `/laporan/baru?fasilitas=<ID>`. Warga yang sudah login diarahkan ke `/app`. Parameter `?kode_qr=` lama diabaikan. |
| GET | `/auth` | Tamu | Login / Daftar warga (satu halaman dengan tab). |
| GET | `/app` | Warga | Halaman utama history-first semua fasilitas. Filter tampilan opsional `?fasilitas=<ID_Fasilitas>`; `?laporan=<ID_Laporan>` menandai kartu baru. |
| GET | `/laporan/baru` | Warga | Form laporan baru: input teks nama fasilitas (`nama_fasilitas`, bebas, wajib) + deskripsi + foto + verifikasi GPS. Bantuan tampilan opsional `?fasilitas=<ID_Fasilitas>` hanya mengisi awal kolom nama. |
| GET | `/laporan/saya` | Warga | Semua laporan milik warga yang login. |
| GET | `/galeri` | Publik | Galeri Before/After laporan Selesai. |
| GET | `/petugas/login` | Tamu | Login portal petugas. |
| GET | `/petugas/dashboard` | Petugas | Statistik, filter `?kategori=&status=`, antrean laporan. |
| GET | `/petugas/laporan/:id` | Petugas | Detail laporan + panel aksi. |
| GET | `/petugas/qr` | Petugas | Kartu **QR Akses Website** (satu QR) untuk dicetak + daftar fasilitas terdaftar. |

### API (JSON / multipart)

Semua `POST` wajib menyertakan header **`X-CSRF-Token`** yang diambil dari `<meta name="csrf-token">` (helper `LF.api` di `public/js/common.js` sudah mengurusnya). Respons sukses: `{ success: true, message, data: { ..., redirect } }`; gagal: `{ success: false, message, code?, data? }`. Sesi berakhir → HTTP 401 + `login_url`.

| Metode | Endpoint | Akses | Keterangan |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | Publik | Body JSON `{ nama, email, no_hp, password }` → 201, sesi warga aktif. |
| POST | `/api/auth/login` | Publik | Body JSON `{ email, password }` → 200. |
| POST | `/api/auth/logout` | Warga | Menghapus sesi. |
| POST | `/api/petugas/login` | Publik | Body JSON `{ email, password }` → 200. |
| POST | `/api/petugas/logout` | Petugas | Menghapus sesi petugas. |
| POST | `/api/laporan` | Warga | `multipart/form-data`: `nama_fasilitas` (wajib, teks bebas maks. 120 karakter), `deskripsi`, `latitude`, `longitude`, `foto` → 201 / 400 (`Maaf, silahkan lengkapi data` bila nama fasilitas/deskripsi/foto kosong; `Nama fasilitas maksimal 120 karakter.` bila terlalu panjang) / 422 (`Anda berada di luar radius lokasi fasilitas`). Nama fasilitas dicocokkan tanpa membedakan huruf besar/kecil dengan `FASILITAS_UMUM`; bila belum ada, dibuat baris `FASILITAS_UMUM` baru (`Kode_QR` unik `FASUM-WRG-...`, kategori `Lainnya`, lokasi `Dilaporkan warga di <KECAMATAN_NAMA>`). Respons 201 memuat `id_fasilitas`, `nama_fasilitas`, `kategori_fasilitas`, `fasilitas_baru`. Field `kategori` dari klien diabaikan. |
| POST | `/api/laporan/:id/upvote` | Warga | 200 `{ jumlah_upvote }` / 409 `ALREADY_VOTED` (pesan persis) / 409 `REPORT_CLOSED`. |
| POST | `/api/petugas/laporan/:id/proses` | Petugas | `Pending → Diproses`. |
| POST | `/api/petugas/laporan/:id/selesai` | Petugas | `multipart/form-data`: `catatan`, `foto_after` → `Diproses → Selesai` + `PENANGANAN` + email. |
| POST | `/api/petugas/laporan/:id/tolak` | Petugas | `Pending → Ditolak` (tanpa email). |

---

## 13. Panduan Pengujian Black Box Manual

Alat bantu: **Google Chrome** (disarankan) dan **Chrome DevTools** untuk memalsukan lokasi GPS.

### Menyiapkan lokasi GPS palsu

1. Buka aplikasi di Chrome: `http://localhost:3000`.
2. Tekan **F12** → menu **⋮ (Customize and control DevTools)** → **More tools** → **Sensors**.
3. Pada bagian **Location**, pilih **Other…**, lalu isi:
   - **Dalam radius**: Latitude `-7.5501`, Longitude `110.7425` (jarak ± 313 m dari pusat) → klik area lain agar tersimpan.
   - **Luar radius**: Latitude `-7.5750`, Longitude `110.7700` (jarak ± 4,13 km; luar radius untuk radius `1500` m) — atau Latitude `-7.6300`, Longitude `110.8000` (jarak ± 10,87 km; luar radius untuk radius `5500` m).
4. Saat mengizinkan lokasi, pilih **Allow** pada prompt browser. Bila lokasi sudah terbaca lalu diubah di Sensors, klik tombol **Baca Ulang** pada kartu GPS atau muat ulang halaman.

> Sesuaikan koordinat uji dengan `KECAMATAN_RADIUS_M` di `.env` Anda. Nilai default `.env.example` adalah radius `1500` m; bila `.env` lokal memakai radius lebih besar (mis. `5500` m), gunakan titik luar radius `-7.6300, 110.8000`. Setelah mengubah `.env`, jalankan ulang server.

### Skenario 1 — Autentikasi

| Langkah | Input | Hasil yang diharapkan |
| --- | --- | --- |
| Buka `/auth`, pilih tab **Daftar Akun** | Semua field dibiarkan kosong, klik **Daftar & Lanjutkan** | Alert di form menampilkan persis **`Maaf, silahkan lengkapi data`**; field kosong ditandai merah. |
| Kembali ke tab **Masuk** | Email `warga@laporfasum.id`, password salah, klik **Masuk** | Alert menampilkan persis **`Data tidak valid`**. |
| Buka `/petugas/login` | Email `admin@laporfasum.id`, password salah | Alert menampilkan persis **`Data tidak valid`**. |
| `/auth` → **Daftar Akun** | Nama, email baru, nomor HP 9–15 digit, password ≥ 6 karakter | Berhasil, diarahkan ke `/app`; tampil halaman utama **Halaman Utama Warga** dengan tombol **+ Buat Laporan Baru** dan filter fasilitas (tidak ada gerbang scan QR). |
| Login dengan akun baru / akun demo | Email & password benar | Diarahkan ke `/app`. Tombol **Keluar** menghapus sesi dan `/app` kembali ke `/auth`. |

### Skenario 2 — QR Akses Website & Lapor Baru Manual (Geofencing + Email)

| Langkah | Input | Hasil yang diharapkan |
| --- | --- | --- |
| Buka `/` tanpa login | — | Landing menampilkan tombol **Masuk / Daftar Warga**, kartu **QR Akses Website** berisi QR + URL `{APP_URL}/`, dan daftar fasilitas. Tidak ada input kode QR fasilitas. |
| Pindai QR akses website dari HP (atau buka `{APP_URL}/` langsung) | — | Halaman web LaporFasum terbuka di landing. QR hanya membuka website; status login/fasilitas tidak terkunci. Klik **Masuk / Daftar Warga** → `/auth`. |
| Login `/auth` | `warga@laporfasum.id` / `Warga123!` | Diarahkan ke `/app`; banner **Halaman Utama Warga**, chip filter fasilitas, kartu laporan aktif, dan daftar fasilitas tampil. |
| Klik **+ Buat Laporan Baru** di `/app` (atau **Laporkan Fasilitas Ini** pada kartu fasilitas di landing) | — | `/laporan/baru` terbuka langsung tanpa scan QR. Kolom **Nama Fasilitas Publik** berupa input teks bebas (bukan dropdown). Bila lewat tautan `?fasilitas=2`, kolom nama sudah terisi awal *Jembatan Penyeberangan Kertonatan* dan tetap dapat diedit. |
| Di `/laporan/baru`, atur Sensors = **luar radius**, muat ulang halaman | — | Kartu GPS merah, judul *"Anda berada di luar radius layanan"*, alert persis **`Anda berada di luar radius lokasi fasilitas`**, tombol **Kirim Laporan** nonaktif. |
| Ubah Sensors = **dalam radius**, klik **Baca Ulang** | — | Kartu GPS hijau, *"Anda berada di dalam radius layanan"*, jarak ± 313 m, alert hilang, tombol **Kirim Laporan** aktif. |
| Klik **Kirim Laporan** tanpa mengisi nama fasilitas/deskripsi/foto | — | Alert form: **`Maaf, silahkan lengkapi data`**; kolom nama fasilitas/deskripsi disorot merah. |
| Ketik nama fasilitas *Lampu Penerangan Jalan Simpang Kartasura* (boleh beda huruf besar/kecil), isi deskripsi, pilih foto JPG/PNG/WEBP ≤ 5 MB, klik **Kirim Laporan** | Dalam radius | Nama dicocokkan dengan fasilitas terdaftar (*Penerangan Jalan*); pratinjau foto tampil; redirect ke `/app?laporan=LAP-YYYYMMDD-XXX`; toast sukses; kartu baru berlabel *"Baru saja dikirim"* berstatus **Pending** dengan nama & kategori fasilitas. Tidak ada baris `FASILITAS_UMUM` baru. |
| Cek email | Mode outbox: `logs/email-outbox.log`; mode SMTP: inbox penerima | Email konfirmasi berisi ID laporan, fasilitas *Lampu Penerangan Jalan Simpang Kartasura*, kategori *Penerangan Jalan*, deskripsi, status Pending. |
| Buat laporan kedua dengan mengetik *Jembatan Penyeberangan Kertonatan* | Dalam radius | Tersimpan dengan `ID_Fasilitas = 2`; email konfirmasi menyebut *Jembatan Penyeberangan Kertonatan* dan kategori *Jalan & Jembatan*. Buka `/app?fasilitas=2` → hanya laporan fasilitas 2 yang tampil (filter tampilan, bukan kunci). |
| Buat laporan dengan nama fasilitas baru yang belum terdaftar, mis. *Taman Bermain Kartasura* | Dalam radius | Laporan tetap tersimpan (201); sistem otomatis membuat baris `FASILITAS_UMUM` baru dengan kode `FASUM-WRG-...`, kategori **Lainnya**, lokasi *Dilaporkan warga di Kecamatan Kartasura*. Fasilitas baru muncul di daftar fasilitas `/app`, `/petugas/qr`, dan filter kategori dashboard **Lainnya**. |
| Login petugas lalu buka `/petugas/qr` | — | Tampil **satu** kartu **QR Akses Website** (`{APP_URL}/`) siap cetak + daftar fasilitas terdaftar, termasuk fasilitas baru hasil ketikan warga (tanpa QR per fasilitas). |
| (Opsional) Paksa lapor dari luar radius dengan mematikan validasi klien | Kirim langsung ke API | Server menolak **HTTP 422** dengan pesan persis yang sama; tidak ada baris `LAPORAN`/berkas baru tersimpan. |

### Skenario 3 — Upvote

| Langkah | Input | Hasil yang diharapkan |
| --- | --- | --- |
| Di `/app`, pada kartu laporan aktif klik **Upvote** | — | Jumlah naik +1, label berubah menjadi **"Sudah Didukung"**, tombol nonaktif, teks bantuan *"Anda sudah mendukung laporan ini"*, toast sukses. |
| Muat ulang `/app` | — | Tombol tetap **"Sudah Didukung"** dengan jumlah yang sama (status dari database). |
| Kirim upvote kedua untuk laporan & akun yang sama (mis. dari tab lain / Postman dengan cookie & CSRF yang sama) | `POST /api/laporan/ID/upvote` | **HTTP 409** `ALREADY_VOTED`, pesan persis **`Anda sudah mendukung laporan ini`**; `Jumlah_Upvote` dan jumlah baris `UPVOTE` tidak bertambah. |
| Login petugas → dashboard | Dua laporan dengan jumlah upvote berbeda | Antrean terurut dari **Jumlah_Upvote terbanyak** ke terkecil. |

### Skenario 4 — Penanganan Petugas, Email Selesai & Galeri

| Langkah | Input | Hasil yang diharapkan |
| --- | --- | --- |
| Login `/petugas/login` dengan `admin@laporfasum.id` / `Admin123!` | — | Masuk ke `/petugas/dashboard`; laporan baru tampil di antrean. |
| Klik ID laporan → halaman detail | — | Status **Pending**; tombol **Ubah Status ke Diproses** & **Tolak Laporan** tersedia. |
| Klik **Ubah Status ke Diproses** | — | Halaman dimuat ulang, status menjadi **Diproses**, muncul form **Foto After** + **Catatan Perbaikan**. |
| Klik **Selesaikan Laporan** tanpa mengisi | — | Alert panel aksi: **`Maaf, silahkan lengkapi data`**; status tetap Diproses. |
| Isi catatan perbaikan + unggah foto After, klik **Selesaikan Laporan** | — | Redirect ke detail `?selesai=1`; status **Selesai**; tampil kartu *Penanganan Selesai* (Before/After, catatan, nama petugas, tanggal, ID penanganan). |
| Cek email | Outbox / inbox | Email penyelesaian berisi catatan perbaikan, nama petugas, tautan galeri. |
| Buka `/galeri` (tanpa login) | — | Kartu laporan tampil dengan slider **Before/After** yang dapat digeser, catatan perbaikan, nama petugas, dan tanggal selesai. |
| Dashboard → filter **Kategori** = *Penerangan Jalan* / *Jalan & Jembatan*, filter status | — | Daftar terfilter sesuai kategori fasilitas (`FASILITAS_UMUM.Kategori_Fasilitas`); kategori tanpa laporan menampilkan estado kosong. |
| Coba selesaikan laporan lain yang masih **Pending** melalui API | `POST /api/petugas/laporan/ID/selesai` | **HTTP 409** *"Ubah status laporan menjadi Diproses terlebih dahulu…"*; tidak ada `PENANGANAN` tersimpan. |

---

## 14. Pengujian Otomatis (`npm test`)

```bash
npm test
```

Skrip menjalankan `node --test --test-force-exit tests/blackbox.test.js` dan menguji aplikasi Express **sungguhan melalui HTTP**:

- **Database uji terpisah**: `laporfasum_test` (diinisialisasi ulang dari `database.sql` setiap kali tes jalan; database `laporfasum` tidak disentuh). Bila ingin nama lain, set `TEST_DB_NAME`.
- **Server SMTP penangkap lokal** (`smtp-server`) pada port acak; aplikasi diarahkan ke server tersebut melalui variabel lingkungan, sehingga email konfirmasi & penyelesaian diverifikasi isinya.
- **Port acak** untuk server uji, jadi tidak bentrok dengan `npm start` yang sedang berjalan.
- **Pembersihan**: berkas unggahan yang dibuat selama tes dihapus di akhir; sesi tabel database uji dibiarkan (akan di-reset pada run berikutnya).
- `--test-force-exit` (Node ≥ 20.14) dipakai agar proses langsung berhenti setelah semua tes selesai; di Windows, koneksi soket SMTP lokal kadang tertahan beberapa detik. Flag ini tidak mengubah hasil: kode keluar tetap `1` bila ada tes gagal.

Cakupan tes (5 blok):

| Blok | Isi |
| --- | --- |
| Skenario 0 — Skema database | 6 tabel `InnoDB`, 6 FK `ON DELETE CASCADE ON UPDATE CASCADE`, `unique_user_upvote`, tidak ada kolom kategori di `LAPORAN`, data dummy (1 admin, 1 warga, 2 fasilitas). |
| Skenario 1 — Autentikasi | Pesan persis untuk field kosong & kredensial salah, tolak POST tanpa CSRF, register (hash Bcrypt) & login, email duplikat, logout. |
| Skenario 2 — QR akses website & nama fasilitas teks bebas | Landing tamu berisi QR akses website (`data-site-qr`, URL `{APP_URL}/`) & tanpa form `kode_qr`; parameter `?kode_qr=` lama diabaikan; `/laporan/baru` dapat diakses langsung dengan input teks `nama_fasilitas` (tanpa `<select name="id_fasilitas">`/`data-facility-select` dan tanpa input `kategori`), `maxlength="120"`, bantuan `?fasilitas=2` mengisi awal nama *Jembatan Penyeberangan Kertonatan*; luar radius 422 (pesan persis, tanpa baris laporan/fasilitas/berkas/email); deskripsi kosong, `nama_fasilitas` kosong, dan field tidak dikirim → 400 `Maaf, silahkan lengkapi data`; nama > 120 karakter → 400 `Nama fasilitas maksimal 120 karakter.` + upload dibersihkan; dalam radius 201 dengan nama terdaftar beda kapitalisasi/spasi (ID `LAP-YYYYMMDD-XXX`, Pending, `ID_Fasilitas=1`, `fasilitas_baru=false`, tanpa duplikasi fasilitas, berkas ada, email konfirmasi tertangkap SMTP); nama *Jembatan Penyeberangan Kertonatan* → `ID_Fasilitas=2` + email dengan kategori *Jalan & Jembatan*; nama baru *Taman Bermain Uji Kartasura* (dengan spasi berlebih) → 201, baris `FASILITAS_UMUM` baru (`Kode_QR` `FASUM-WRG-...`, kategori `Lainnya`, lokasi *Dilaporkan warga di Kecamatan Kartasura*), laporan tertaut, email menyebut nama baru & kategori `Lainnya`; `/app` menampilkan laporan semua fasilitas; `/app?fasilitas=2` hanya laporan fasilitas 2; `/app?fasilitas=<baru>` hanya laporan fasilitas baru; laporan tampil history-first dengan penanda *"Baru saja dikirim"*. |
| Skenario 3 — Upvote | 401 tamu, +1 dukungan, duplikat 409 pesan persis & jumlah tetap, antrean `Jumlah_Upvote DESC`, halaman QR petugas (QR akses website + daftar fasilitas termasuk fasilitas baru hasil ketikan warga). |
| Skenario 4 — Penanganan | Gagal selesai sebelum Diproses (409, berkas dibersihkan), proses → Diproses (proses ulang 409), selesai tanpa data 400 pesan persis, selesai lengkap (status Selesai, baris `PENANGANAN`, berkas After, email penyelesaian), tampil di `/galeri` (laporan Pending termasuk fasilitas baru belum tampil), upvote laporan selesai ditolak, filter dashboard per kategori (`Penerangan Jalan` vs `Jalan & Jembatan` vs `Lainnya`) & status, halaman *Laporan Saya* (termasuk laporan fasilitas baru). |

Prasyarat: MySQL/MariaDB berjalan sesuai `.env` dan user database berhak membuat database `laporfasum_test`.

---

## 15. Catatan Teknis & Keamanan

- **Sesi**: `express-session` dengan `MemoryStore` (cukup untuk prototipe/tugas; sesi hilang saat server restart). Untuk produksi gunakan session store persisten (mis. `express-mysql-session`, Redis). Cookie `laporfasum.sid` bersifat `httpOnly`, `sameSite=lax`, berlaku 8 jam (rolling); `secure` aktif bila `NODE_ENV=production`. Sesi **diregenerasi saat login/register** untuk mencegah session fixation. Tidak ada state fasilitas terkunci di sesi — nama fasilitas selalu diketik bebas di formulir laporan.
- **CSRF**: setiap sesi memiliki token acak; token disematkan di `<meta name="csrf-token">` dan wajib dikirim pada semua request non-GET melalui header `X-CSRF-Token`. Token berubah setelah sesi diregenerasi, dan halaman berikutnya selalu memuat token baru.
- **Password**: `bcryptjs` cost 10. Pesan gagal login selalu sama (`Data tidak valid`) dan pemeriksaan tetap menjalankan `bcrypt.compare` terhadap hash dummy saat email tidak ditemukan (mengurangi timing leak). Rate limit login/register: 40 percobaan per 10 menit per IP (request sukses tidak dihitung).
- **XSS & CSP**: semua output EJS di-escape (`<%= %>`), tidak ada inline script maupun atribut `onclick`; CSP `script-src 'self'`, `script-src-attr 'none'`, `img-src 'self' data: blob:`. Semua kode klien berada di berkas `public/js/*.js`.
- **Unggahan**: hanya `image/jpeg`, `image/png`, `image/webp`, maks. 5 MB per berkas, satu berkas per request; nama berkas `<timestamp>-<uuid>.<ext>` sehingga tidak dapat ditebak/di-overwrite. Path di database relatif (`uploads/laporan/...`). Berkas yang gagal validasi (radius, data kosong, transisi status) langsung dihapus.
- **Kategori laporan & fasilitas teks bebas**: tidak ada kolom kategori di `LAPORAN`; kategori selalu berasal dari `FASILITAS_UMUM` melalui relasi `ID_Fasilitas`. Saat lapor, klien mengirim `nama_fasilitas` (teks bebas, wajib, maks. 120 karakter setelah spasi berlebih dirapikan). Server mencari baris `FASILITAS_UMUM` dengan nama yang sama (collation `utf8mb4_unicode_ci`, tidak peka huruf besar/kecil); bila belum ada, server membuat fasilitas baru (`Kode_QR` unik `FASUM-WRG-<stempel>-<acak>`, `Kategori_Fasilitas = 'Lainnya'`, `Lokasi_Deskripsi = 'Dilaporkan warga di <KECAMATAN_NAMA>'`) di dalam transaksi yang sama dengan `INSERT LAPORAN`, dengan retry bila `Kode_QR`/`ID_Laporan` bentrok. Field `kategori` dari klien diabaikan. Dashboard memfilter lewat join `FASILITAS_UMUM.Kategori_Fasilitas`.
- **QR akses website**: satu QR berisi `{APP_URL}/` dibuat di server oleh `buildSiteQr()` (paket `qrcode`, data URL PNG) dan dirender di landing serta `/petugas/qr`. Tidak ada QR per fasilitas; kolom `Kode_QR` di `FASILITAS_UMUM` hanya berfungsi sebagai kode identitas fasilitas.
- **Integritas data**: pembuatan `ID_Laporan`, upvote, perubahan status, dan penyimpanan `PENANGANAN` memakai transaksi + `SELECT ... FOR UPDATE`; upvote ganda dicegah pula oleh `UNIQUE KEY unique_user_upvote`.
- **Email**: pengiriman dilakukan setelah data laporan/penanganan tersimpan; kegagalan SMTP tidak membatalkan data, hanya ditandai `email_sent: false`.
- **Performa**: CSS/JS/font lokal tanpa CDN, font di-preload, gambar laporan `loading="lazy"`, peta mini berupa SVG ringan yang digambar di klien tanpa library eksternal.
- **Mode pengembangan**: `logs/email-outbox.log` dan berkas di `public/uploads/laporan/` tidak di-commit (lihat `.gitignore`).

---

## 16. Troubleshooting

| Gejala | Penyebab & solusi |
| --- | --- |
| `Gagal terhubung ke database MySQL` saat `npm start` | MySQL/MariaDB belum berjalan, kredensial `.env` salah, atau database belum dibuat. Jalankan MySQL lalu `npm run db:init`. |
| `ECONNREFUSED 127.0.0.1:3306` saat `npm test` | Server database mati. Nyalakan MySQL/MariaDB lalu ulangi `npm test`. |
| `Port 3000 sudah dipakai` | Hentikan proses lain di port 3000 atau ubah `PORT` di `.env`. |
| `npm : File ... npm.ps1 cannot be loaded` (PowerShell) | Gunakan `npm.cmd` (mis. `npm.cmd start`) atau ubah ExecutionPolicy. |
| Tombol **Kirim Laporan** tidak aktif / kartu GPS merah | GPS di luar radius, izin lokasi ditolak, atau halaman dibuka lewat `http://` non-localhost di perangkat lain. Periksa Sensors DevTools, izin situs, dan gunakan `localhost`/HTTPS. |
| Browser tidak memunculkan prompt lokasi | Pastikan izin Location untuk situs diatur *Allow* (ikon gembok di address bar → Site settings → Location). |
| Email tidak masuk, konsol menampilkan `mode outbox` | `SMTP_HOST` masih kosong. Isi konfigurasi SMTP lalu jalankan ulang server; untuk pengembangan lihat `logs/email-outbox.log`. |
| QR di landing / `/petugas/qr` mengarah ke alamat yang salah | `APP_URL` di `.env` belum sesuai alamat yang dapat dijangkau ponsel. Ubah `APP_URL`, jalankan ulang server, lalu cetak ulang QR. |
| Titik uji "luar radius" ternyata dianggap di dalam radius | `KECAMATAN_RADIUS_M` di `.env` lebih besar dari default (mis. `5500`). Gunakan titik `-7.6300, 110.8000` atau sesuaikan radius. |
| Gmail menolak login SMTP (`535 Username and Password not accepted`) | Gunakan **App Password** (bukan password akun) dan pastikan 2FA aktif; `SMTP_USER` = alamat Gmail lengkap. |
| `Table 'laporfasum.laporan' doesn't exist` | Database belum diinisialisasi. Jalankan `npm run db:init` atau impor `database.sql`. |
| Foto tidak tampil (404) | Pastikan berkas ada di `public/uploads/laporan/` dan kolom `Foto_Before`/`Foto_After` berisi path `uploads/laporan/<nama>`. Setelah reset database, foto lama tidak otomatis terhapus. |
| Ingin mengulang demo dari awal | `npm run db:init`, lalu hapus isi `public/uploads/laporan/` (kecuali `.gitkeep`) dan `logs/email-outbox.log` bila ada. |
| `npm test` terasa menggantung di Windows | Sudah ditangani dengan `--test-force-exit` di skrip `npm test` (butuh Node ≥ 20.14). |

---

© LaporFasum — Sistem Informasi Pelaporan dan Pemantauan Fasilitas Publik Rusak.
