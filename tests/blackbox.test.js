'use strict';

/**
 * LaporFasum — Pengujian Black Box End-to-End
 * ---------------------------------------------------------------------
 * Menjalankan aplikasi Express sungguhan (HTTP) di atas database uji
 * terpisah (`laporfasum_test`) dan server SMTP penangkap lokal, lalu
 * memverifikasi 4 skenario utama:
 *
 *   1. Autentikasi  : validasi field kosong, kredensial salah, register & login.
 *   2. Pelaporan    : QR hanya membuka website, nama fasilitas diketik bebas
 *                     di formulir (dicocokkan dengan data atau dibuat baru
 *                     berkategori Lainnya), geofencing Haversine (dalam & luar
 *                     radius), email konfirmasi via SMTP.
 *   3. Upvote       : +1 dukungan, duplikat ditolak, antrean urut upvote DESC.
 *   4. Penanganan   : Pending → Diproses → Selesai (PENANGANAN + email +
 *                     galeri publik) dan filter dashboard per kategori fasilitas.
 *
 * Jalankan: npm test   (membutuhkan MySQL/MariaDB yang berjalan sesuai .env)
 * Database `laporfasum` milik aplikasi TIDAK disentuh; pengujian memakai
 * database terpisah yang diinisialisasi ulang dari database.sql.
 *
 * Catatan: skrip npm memakai flag `--test-force-exit` (Node >= 20.14) karena
 * pada Windows sebagian koneksi soket SMTP lokal kadang tertahan beberapa
 * detik setelah semua tes selesai. Flag ini tidak mengubah hasil pengujian:
 * kode keluar tetap 1 bila ada tes yang gagal.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SMTPServer } = require('smtp-server');

const ROOT = path.resolve(__dirname, '..');
const TEST_DB = process.env.TEST_DB_NAME || 'laporfasum_test';

// --- Konfigurasi lingkungan uji (harus diset SEBELUM src/config dimuat) -----
process.env.NODE_ENV = 'test';
process.env.DB_NAME = TEST_DB;
process.env.KECAMATAN_NAMA = 'Kecamatan Kartasura';
process.env.KOTA_NAMA = 'Kabupaten Sukoharjo';
process.env.KECAMATAN_LAT = '-7.5521';
process.env.KECAMATAN_LNG = '110.7405';
process.env.KECAMATAN_RADIUS_M = '1500';
process.env.SESSION_SECRET = 'test-secret-laporfasum-jangan-dipakai-di-produksi';
process.env.SHOW_DEMO_CREDENTIALS = 'false';
process.env.PORT = '3100';
process.env.APP_URL = 'http://localhost:3100';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';
process.env.SMTP_FROM = '"LaporFasum Uji" <no-reply@laporfasum.test>';

// Titik koordinat uji relatif terhadap pusat geofencing.
const CENTER = { lat: -7.5521, lng: 110.7405, radius: 1500 };
const INSIDE = { lat: -7.5501, lng: 110.7425 }; // ± 313 m dari pusat (dalam radius)
const OUTSIDE = { lat: -7.575, lng: 110.77 }; // ± 4,13 km dari pusat (luar radius)

// Dua berkas PNG 1x1 valid (Before & After) untuk diunggah via multipart.
const PNG_BEFORE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);
const PNG_AFTER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const DEMO = {
  admin: { email: 'admin@laporfasum.id', password: 'Admin123!' },
  warga: { email: 'warga@laporfasum.id', password: 'Warga123!' },
};

// --- State bersama antar-tes ------------------------------------------------
let baseUrl = '';
let appServer = null;
let smtpServer = null;
let pool = null;
let query = null;
let uploadsDir = '';
let initialUploadFiles = new Set();

const capturedEmails = [];

let guestClient = null;
let wargaClient = null; // warga baru hasil registrasi (pelapor)
let warga2Client = null; // akun demo warga (pendukung)
let petugasClient = null;
let wargaEmail = '';
let wargaId = '';
let laporanId = '';
let laporanId2 = '';
let laporanId3 = '';
let laporanId4 = '';
let newFacilityId = 0;
let newFacilityKode = '';
let beforePhotoPath = '';
let afterPhotoPath = '';

/* --------------------------------------------------------------------------
   Klien HTTP dengan cookie jar manual + token CSRF dari <meta>
   -------------------------------------------------------------------------- */
function createClient() {
  const jar = new Map();
  let csrf = '';

  async function request(urlPath, options = {}) {
    const method = options.method || 'GET';
    const headers = new Headers(options.headers || {});
    if (jar.size) {
      headers.set(
        'Cookie',
        Array.from(jar.entries())
          .map(([name, value]) => `${name}=${value}`)
          .join('; ')
      );
    }
    if (!headers.has('Accept')) headers.set('Accept', 'application/json, text/html');

    let body;
    if (options.json !== undefined) {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(options.json);
    } else if (options.form !== undefined) {
      body = options.form;
    }
    if (method !== 'GET' && method !== 'HEAD' && csrf) {
      headers.set('X-CSRF-Token', csrf);
    }

    const res = await fetch(baseUrl + urlPath, { method, headers, body, redirect: 'manual' });

    const setCookies =
      typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const rawCookie of setCookies) {
      const parts = rawCookie.split(';');
      const pair = parts.shift();
      const eq = pair.indexOf('=');
      if (eq === -1) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const attrs = parts.map((p) => p.trim().toLowerCase());
      const expired = attrs.some((a) => {
        if (!a.startsWith('expires=')) return false;
        return new Date(a.slice('expires='.length)).getTime() < Date.now();
      });
      const maxAgeZero = attrs.some((a) => /^max-age=0$/.test(a.replace(/\s+/g, '')));
      if (!value || expired || maxAgeZero) jar.delete(name);
      else jar.set(name, value);
    }

    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch (_) {
      data = null;
    }
    const meta = text.match(/<meta name="csrf-token" content="([^"]*)"/);
    if (meta && meta[1]) csrf = meta[1];

    return { status: res.status, location: res.headers.get('location'), text, data, headers: res.headers };
  }

  return {
    get: (urlPath) => request(urlPath),
    postJson: (urlPath, json) => request(urlPath, { method: 'POST', json: json === undefined ? {} : json }),
    postForm: (urlPath, form) => request(urlPath, { method: 'POST', form }),
    get csrf() {
      return csrf;
    },
    cookies: jar,
  };
}

function buildReportForm({
  deskripsi,
  latitude,
  longitude,
  namaFasilitas = 'Lampu Penerangan Jalan Simpang Kartasura',
  file = PNG_BEFORE,
  filename = 'before.png',
  includeFile = true,
}) {
  const form = new FormData();
  if (namaFasilitas !== null && namaFasilitas !== undefined) {
    form.append('nama_fasilitas', String(namaFasilitas));
  }
  form.append('deskripsi', deskripsi);
  form.append('latitude', String(latitude));
  form.append('longitude', String(longitude));
  if (includeFile) form.append('foto', new Blob([file], { type: 'image/png' }), filename);
  return form;
}

function buildCompleteForm({ catatan, file = PNG_AFTER, filename = 'after.png', includeFile = true }) {
  const form = new FormData();
  form.append('catatan', catatan);
  if (includeFile) form.append('foto_after', new Blob([file], { type: 'image/png' }), filename);
  return form;
}

function listUploads() {
  return new Set(fs.readdirSync(uploadsDir));
}

function diffUploads(beforeSet) {
  return fs.readdirSync(uploadsDir).filter((name) => !beforeSet.has(name));
}

async function rowCount(table, where = '', params = []) {
  const rows = await query(`SELECT COUNT(*) AS total FROM ${table} ${where}`, params);
  return Number(rows[0].total);
}

/* --------------------------------------------------------------------------
   Setup & teardown
   -------------------------------------------------------------------------- */
before(async () => {
  // 1. Server SMTP lokal untuk menangkap email yang dikirim Nodemailer.
  await new Promise((resolve, reject) => {
    smtpServer = new SMTPServer({
      secure: false,
      authOptional: true,
      disabledCommands: ['STARTTLS', 'AUTH'],
      closeTimeout: 1000,
      onData(stream, session, callback) {
        const chunks = [];
        stream.on('data', (chunk) => chunks.push(chunk));
        stream.on('end', () => {
          capturedEmails.push({
            from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '',
            to: (session.envelope.rcptTo || []).map((rcpt) => rcpt.address),
            raw: Buffer.concat(chunks).toString('utf8'),
          });
          callback();
        });
      },
    });
    smtpServer.on('error', reject);
    smtpServer.listen(0, '127.0.0.1', () => resolve());
  });

  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(smtpServer.server.address().port);
  process.env.SMTP_SECURE = 'false';
  process.env.SMTP_IGNORE_TLS = 'true';
  process.env.SMTP_TLS_REJECT_UNAUTHORIZED = 'false';

  // 2. Inisialisasi database uji dari database.sql (database `laporfasum` tidak disentuh).
  const { initDatabase } = require('../scripts/init-db');
  const info = await initDatabase();
  assert.equal(info.database, TEST_DB);
  assert.equal(info.tables.length, 6);

  // 3. Muat aplikasi & mulai mendengarkan pada port acak.
  const db = require('../src/db');
  pool = db.pool;
  query = db.query;

  const createApp = require('../src/app');
  const app = createApp();
  appServer = await new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
  baseUrl = `http://127.0.0.1:${appServer.address().port}`;

  uploadsDir = path.join(ROOT, 'public', 'uploads', 'laporan');
  fs.mkdirSync(uploadsDir, { recursive: true });
  initialUploadFiles = listUploads();
});

after(async () => {
  try {
    if (appServer) {
      await new Promise((resolve) => {
        appServer.close(resolve);
        if (typeof appServer.closeAllConnections === 'function') appServer.closeAllConnections();
      });
    }
  } catch (_) {
    /* ignore */
  }
  try {
    if (pool) await pool.end();
  } catch (_) {
    /* ignore */
  }
  try {
    if (smtpServer) await new Promise((resolve) => smtpServer.close(resolve));
  } catch (_) {
    /* ignore */
  }
  // Bersihkan hanya berkas unggahan yang dibuat selama pengujian.
  try {
    for (const name of fs.readdirSync(uploadsDir)) {
      if (!initialUploadFiles.has(name)) fs.unlinkSync(path.join(uploadsDir, name));
    }
  } catch (_) {
    /* ignore */
  }
});

/* ==========================================================================
   SKENARIO 0 — Struktur database (6 tabel InnoDB, FK CASCADE, unique upvote)
   ========================================================================== */
test('Skenario 0 — Skema database: 6 tabel InnoDB, FK CASCADE, unique_user_upvote, tanpa kolom kategori di LAPORAN', async () => {
  const tables = await query(
    `SELECT TABLE_NAME AS name, ENGINE AS engine
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'
      ORDER BY TABLE_NAME`,
    [TEST_DB]
  );
  const names = tables.map((t) => String(t.name).toUpperCase()).sort();
  assert.deepEqual(names, ['FASILITAS_UMUM', 'LAPORAN', 'MASYARAKAT', 'PENANGANAN', 'PETUGAS', 'UPVOTE']);
  for (const t of tables) {
    assert.equal(String(t.engine).toUpperCase(), 'INNODB', `Tabel ${t.name} harus ENGINE=InnoDB`);
  }

  const fks = await query(
    `SELECT CONSTRAINT_NAME AS name, DELETE_RULE AS deleteRule, UPDATE_RULE AS updateRule
       FROM information_schema.REFERENTIAL_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA = ?`,
    [TEST_DB]
  );
  assert.equal(fks.length, 6, 'Harus ada 6 foreign key (LAPORAN 2, UPVOTE 2, PENANGANAN 2)');
  for (const fk of fks) {
    assert.equal(String(fk.deleteRule).toUpperCase(), 'CASCADE', `${fk.name} ON DELETE harus CASCADE`);
    assert.equal(String(fk.updateRule).toUpperCase(), 'CASCADE', `${fk.name} ON UPDATE harus CASCADE`);
  }

  const idx = await query(
    `SELECT COLUMN_NAME AS col, NON_UNIQUE AS nonUnique
       FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'UPVOTE' AND INDEX_NAME = 'unique_user_upvote'
      ORDER BY SEQ_IN_INDEX`,
    [TEST_DB]
  );
  assert.equal(idx.length, 2);
  assert.deepEqual(idx.map((i) => String(i.col)), ['ID_Laporan', 'ID_Masyarakat']);
  assert.ok(idx.every((i) => Number(i.nonUnique) === 0), 'unique_user_upvote harus UNIQUE');

  const kategoriCols = await query(
    `SELECT COLUMN_NAME AS col FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'LAPORAN' AND COLUMN_NAME LIKE 'Kategori%'`,
    [TEST_DB]
  );
  assert.equal(kategoriCols.length, 0, 'LAPORAN tidak boleh punya kolom kategori');

  // Data dummy: 1 admin, 2 fasilitas ber-Kode_QR, 1 warga.
  assert.equal(await rowCount('PETUGAS'), 1);
  assert.equal(await rowCount('MASYARAKAT'), 1);
  assert.equal(await rowCount('FASILITAS_UMUM'), 2);
  const fasilitas = await query('SELECT Kode_QR FROM FASILITAS_UMUM ORDER BY ID_Fasilitas');
  assert.deepEqual(fasilitas.map((f) => f.Kode_QR), ['FASUM-KEC-001', 'FASUM-KEC-002']);
});

/* ==========================================================================
   SKENARIO 1 — Autentikasi
   ========================================================================== */
test('Skenario 1 — Autentikasi: field kosong & kredensial salah ditolak dengan pesan persis, register/login berhasil', async () => {
  guestClient = createClient();

  // Halaman autentikasi & token CSRF
  let res = await guestClient.get('/auth');
  assert.equal(res.status, 200);
  assert.ok(guestClient.csrf, 'Token CSRF harus tersedia di halaman');

  // Register dengan field kosong → pesan persis
  res = await guestClient.postJson('/api/auth/register', { nama: '', email: '', password: '', no_hp: '' });
  assert.equal(res.status, 400);
  assert.equal(res.data.success, false);
  assert.equal(res.data.message, 'Maaf, silahkan lengkapi data');

  // Login dengan field kosong → pesan persis
  res = await guestClient.postJson('/api/auth/login', { email: '', password: '' });
  assert.equal(res.status, 400);
  assert.equal(res.data.message, 'Maaf, silahkan lengkapi data');

  // Login warga dengan kredensial salah → "Data tidak valid"
  res = await guestClient.postJson('/api/auth/login', {
    email: DEMO.warga.email,
    password: 'PasswordSalah123!',
  });
  assert.equal(res.status, 401);
  assert.equal(res.data.message, 'Data tidak valid');

  // Login petugas dengan kredensial salah → "Data tidak valid"
  res = await guestClient.postJson('/api/petugas/login', {
    email: DEMO.admin.email,
    password: 'PasswordSalah123!',
  });
  assert.equal(res.status, 401);
  assert.equal(res.data.message, 'Data tidak valid');

  // POST tanpa token CSRF ditolak (perlindungan CSRF)
  const noCsrf = await fetch(baseUrl + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: DEMO.warga.email, password: DEMO.warga.password }),
  });
  assert.equal(noCsrf.status, 403);
  assert.equal((await noCsrf.json()).code, 'CSRF_INVALID');

  // Register akun warga baru (valid) → langsung login (sesi baru)
  wargaClient = createClient();
  await wargaClient.get('/auth');
  wargaEmail = `warga.uji.${Date.now()}@laporfasum.test`;
  res = await wargaClient.postJson('/api/auth/register', {
    nama: 'Warga Uji',
    email: wargaEmail,
    no_hp: '081234567899',
    password: 'Rahasia123!',
  });
  assert.equal(res.status, 201);
  assert.equal(res.data.success, true);
  assert.equal(res.data.redirect, '/app');
  assert.ok(wargaClient.cookies.has('laporfasum.sid'), 'Cookie sesi harus diberikan setelah register');

  // Password tersimpan sebagai hash Bcrypt, bukan plain text
  const baru = await query('SELECT ID_Masyarakat, Password_Hash FROM MASYARAKAT WHERE Email = ?', [wargaEmail]);
  assert.equal(baru.length, 1);
  assert.match(baru[0].Password_Hash, /^\$2[aby]\$\d{2}\$/);
  assert.notEqual(baru[0].Password_Hash, 'Rahasia123!');
  wargaId = baru[0].ID_Masyarakat;

  // Halaman utama: history-first untuk semua fasilitas, tanpa scan QR
  res = await wargaClient.get('/app');
  assert.equal(res.status, 200);
  assert.match(res.text, /Halaman Utama Warga/);
  assert.match(res.text, /Buat Laporan Baru/);
  assert.match(res.text, /Lampu Penerangan Jalan Simpang Kartasura/);
  assert.match(res.text, /Jembatan Penyeberangan Kertonatan/);
  assert.doesNotMatch(res.text, /Pindai QR fasilitas untuk memulai/);
  assert.ok(wargaClient.csrf, 'Token CSRF diperbarui dari halaman setelah sesi diregenerasi');
  assert.notEqual(wargaClient.csrf, guestClient.csrf);

  // Register email duplikat ditolak
  const dup = createClient();
  await dup.get('/auth');
  res = await dup.postJson('/api/auth/register', {
    nama: 'Duplikat',
    email: wargaEmail,
    no_hp: '081234567890',
    password: 'Rahasia123!',
  });
  assert.equal(res.status, 409);
  assert.match(res.data.message, /sudah terdaftar/i);

  // Login akun demo warga (akun kedua untuk pengujian upvote)
  warga2Client = createClient();
  await warga2Client.get('/auth');
  res = await warga2Client.postJson('/api/auth/login', {
    email: DEMO.warga.email,
    password: DEMO.warga.password,
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.success, true);
  assert.equal(res.data.redirect, '/app');
  res = await warga2Client.get('/app');
  assert.equal(res.status, 200);

  // Logout menghapus sesi & melindungi halaman warga
  const sementara = createClient();
  await sementara.get('/auth');
  res = await sementara.postJson('/api/auth/login', {
    email: DEMO.warga.email,
    password: DEMO.warga.password,
  });
  assert.equal(res.status, 200);
  res = await sementara.get('/app');
  assert.equal(res.status, 200);
  res = await sementara.postJson('/api/auth/logout', {});
  assert.equal(res.status, 200);
  res = await sementara.get('/app');
  assert.equal(res.status, 302);
  assert.equal(res.location, '/auth');
});

/* ==========================================================================
   SKENARIO 2 — QR akses website, nama fasilitas teks bebas, geofencing, email
   ========================================================================== */
test('Skenario 2 — QR hanya membuka website; nama fasilitas diketik bebas di form; luar radius ditolak, dalam radius tersimpan + email konfirmasi', async () => {
  // 1) Landing publik (tamu) menampilkan QR akses website, bukan QR per fasilitas
  const tamu = createClient();
  let res = await tamu.get('/');
  assert.equal(res.status, 200);
  assert.match(res.text, /data-site-qr/);
  assert.match(res.text, /data-site-url[^>]*>http:\/\/localhost:3100\/</);
  assert.match(res.text, /QR Akses Website/);
  assert.match(res.text, /Lampu Penerangan Jalan Simpang Kartasura/);
  assert.match(res.text, /Jembatan Penyeberangan Kertonatan/);
  assert.doesNotMatch(res.text, /name="kode_qr"/, 'Landing tidak lagi memakai form kode QR fasilitas');

  // Parameter ?kode_qr lama diabaikan: tamu tetap melihat landing, warga login diarahkan ke /app
  res = await tamu.get('/?kode_qr=FASUM-KEC-001');
  assert.equal(res.status, 200);
  assert.match(res.text, /data-site-qr/);
  res = await tamu.get('/?kode_qr=KODE-TIDAK-ADA');
  assert.equal(res.status, 200);
  assert.match(res.text, /data-site-qr/);
  assert.doesNotMatch(res.text, /Kode QR tidak dikenali/);

  res = await wargaClient.get('/?kode_qr=FASUM-KEC-001');
  assert.equal(res.status, 302);
  assert.equal(res.location, '/app');

  // 2) Form laporan baru dapat diakses langsung tanpa scan QR; fasilitas berupa input teks bebas
  res = await wargaClient.get('/laporan/baru');
  assert.equal(res.status, 200);
  assert.match(res.text, /data-report-form/);
  assert.match(res.text, /<input[^>]*name="nama_fasilitas"/);
  assert.match(res.text, /data-facility-input/);
  assert.match(res.text, /maxlength="120"/);
  assert.doesNotMatch(res.text, /name="id_fasilitas"/, 'Fasilitas tidak lagi berupa dropdown/list id_fasilitas');
  assert.doesNotMatch(res.text, /data-facility-select/);
  assert.doesNotMatch(res.text, /<select[^>]*name="nama_fasilitas"/, 'Nama fasilitas harus input teks, bukan list pilihan');
  assert.doesNotMatch(res.text, /name="kategori"/, 'Kategori bukan input bebas/hidden dari klien');
  assert.match(res.text, /data-center-lat="-7\.5521"/);
  assert.match(res.text, /data-radius="1500"/);

  // Bantuan tampilan ?fasilitas=2 hanya mengisi awal kolom nama fasilitas (tetap dapat diubah)
  res = await wargaClient.get('/laporan/baru?fasilitas=2');
  assert.equal(res.status, 200);
  assert.match(res.text, /<input[^>]*name="nama_fasilitas"[^>]*value="Jembatan Penyeberangan Kertonatan"/);
  assert.match(res.text, /<input[^>]*name="nama_fasilitas"[^>]*data-facility-input/);

  const rowsBefore = await rowCount('LAPORAN');
  const facilitiesBefore = await rowCount('FASILITAS_UMUM');
  const filesBefore = listUploads();
  const emailsBefore = capturedEmails.length;

  // (a) Lapor dari LUAR radius → 422 dengan pesan persis, tidak ada data/berkas tersimpan
  res = await wargaClient.postForm(
    '/api/laporan',
    buildReportForm({
      deskripsi: 'Lampu penerangan mati total sejak tiga malam.',
      latitude: OUTSIDE.lat,
      longitude: OUTSIDE.lng,
      filename: 'luar-radius.png',
    })
  );
  assert.equal(res.status, 422);
  assert.equal(res.data.success, false);
  assert.equal(res.data.code, 'OUTSIDE_RADIUS');
  assert.equal(res.data.message, 'Anda berada di luar radius lokasi fasilitas');
  assert.ok(res.data.data.distance_m > CENTER.radius, 'Jarak server harus melebihi radius');
  assert.equal(await rowCount('LAPORAN'), rowsBefore, 'Tidak boleh ada baris LAPORAN baru');
  assert.equal(
    await rowCount('FASILITAS_UMUM'),
    facilitiesBefore,
    'Fasilitas baru tidak boleh dibuat untuk laporan yang ditolak radius'
  );
  assert.deepEqual(listUploads(), filesBefore, 'Berkas unggahan luar radius harus dihapus');
  assert.equal(capturedEmails.length, emailsBefore, 'Tidak boleh ada email untuk laporan yang ditolak');

  // (b) Data tidak lengkap (deskripsi kosong) → pesan persis, tidak ada data/berkas tersimpan
  res = await wargaClient.postForm(
    '/api/laporan',
    buildReportForm({
      deskripsi: '   ',
      latitude: INSIDE.lat,
      longitude: INSIDE.lng,
      filename: 'kosong.png',
    })
  );
  assert.equal(res.status, 400);
  assert.equal(res.data.message, 'Maaf, silahkan lengkapi data');
  assert.equal(await rowCount('LAPORAN'), rowsBefore);
  assert.deepEqual(listUploads(), filesBefore);

  // (b2) nama_fasilitas kosong → 400 "Maaf, silahkan lengkapi data", tanpa fasilitas/laporan baru
  res = await wargaClient.postForm(
    '/api/laporan',
    buildReportForm({
      deskripsi: 'Deskripsi terisi namun nama fasilitas kosong.',
      latitude: INSIDE.lat,
      longitude: INSIDE.lng,
      namaFasilitas: '   ',
      filename: 'tanpa-fasilitas.png',
    })
  );
  assert.equal(res.status, 400);
  assert.equal(res.data.message, 'Maaf, silahkan lengkapi data');
  assert.equal(await rowCount('LAPORAN'), rowsBefore);
  assert.equal(await rowCount('FASILITAS_UMUM'), facilitiesBefore);
  assert.deepEqual(listUploads(), filesBefore);

  // (b2b) field nama_fasilitas tidak dikirim sama sekali → 400 pesan persis
  res = await wargaClient.postForm(
    '/api/laporan',
    buildReportForm({
      deskripsi: 'Deskripsi terisi tanpa field nama fasilitas.',
      latitude: INSIDE.lat,
      longitude: INSIDE.lng,
      namaFasilitas: null,
      filename: 'tanpa-field-fasilitas.png',
    })
  );
  assert.equal(res.status, 400);
  assert.equal(res.data.message, 'Maaf, silahkan lengkapi data');
  assert.equal(await rowCount('LAPORAN'), rowsBefore);
  assert.equal(await rowCount('FASILITAS_UMUM'), facilitiesBefore);
  assert.deepEqual(listUploads(), filesBefore);

  // (b3) nama_fasilitas lebih dari 120 karakter → 400 + upload dibersihkan, tanpa data baru
  res = await wargaClient.postForm(
    '/api/laporan',
    buildReportForm({
      deskripsi: 'Deskripsi terisi namun nama fasilitas terlalu panjang.',
      latitude: INSIDE.lat,
      longitude: INSIDE.lng,
      namaFasilitas: 'Fasilitas '.repeat(15),
      filename: 'fasilitas-terlalu-panjang.png',
    })
  );
  assert.equal(res.status, 400);
  assert.equal(res.data.message, 'Nama fasilitas maksimal 120 karakter.');
  assert.equal(await rowCount('LAPORAN'), rowsBefore);
  assert.equal(await rowCount('FASILITAS_UMUM'), facilitiesBefore);
  assert.deepEqual(listUploads(), filesBefore, 'Upload untuk nama fasilitas tidak valid harus dihapus');

  // (c) Lapor dari DALAM radius dengan nama fasilitas yang sudah terdaftar (beda kapitalisasi & spasi)
  //     → 201 Pending, menempel ke fasilitas 1 tanpa membuat baris FASILITAS_UMUM baru
  const deskripsi =
    'Lampu penerangan jalan mati sejak tiga malam terakhir. Kabel terkelupas di bagian bawah tiang.';
  res = await wargaClient.postForm(
    '/api/laporan',
    buildReportForm({
      deskripsi,
      latitude: INSIDE.lat,
      longitude: INSIDE.lng,
      namaFasilitas: '  lampu   penerangan jalan simpang kartasura  ',
      filename: 'before-kartasura.png',
    })
  );
  assert.equal(res.status, 201);
  assert.equal(res.data.success, true);
  laporanId = res.data.data.id_laporan;
  assert.match(laporanId, /^LAP-\d{8}-\d{3}$/, 'Format ID_Laporan harus LAP-YYYYMMDD-XXX');
  assert.equal(res.data.data.status, 'Pending');
  assert.equal(res.data.data.jumlah_upvote, 0);
  assert.equal(res.data.data.email_sent, true);
  assert.equal(res.data.data.id_fasilitas, 1, 'Nama terdaftar harus menempel ke ID_Fasilitas yang ada');
  assert.equal(res.data.data.nama_fasilitas, 'Lampu Penerangan Jalan Simpang Kartasura');
  assert.equal(res.data.data.kategori_fasilitas, 'Penerangan Jalan');
  assert.equal(res.data.data.fasilitas_baru, false);
  assert.equal(await rowCount('FASILITAS_UMUM'), facilitiesBefore, 'Tidak boleh membuat fasilitas duplikat');
  assert.equal(res.data.data.redirect, `/app?laporan=${laporanId}`);

  const rows = await query('SELECT * FROM LAPORAN WHERE ID_Laporan = ?', [laporanId]);
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.Status_Laporan, 'Pending');
  assert.equal(Number(row.Jumlah_Upvote), 0);
  assert.equal(Number(row.ID_Fasilitas), 1, 'Laporan harus menempel pada fasilitas pilihan FASUM-KEC-001');
  assert.equal(row.ID_Masyarakat, wargaId, 'Laporan harus mencatat pelapor yang login');
  assert.equal(row.Deskripsi_Kerusakan, deskripsi);
  assert.match(row.Foto_Before, /^uploads\/laporan\/[A-Za-z0-9-]+\.png$/);
  beforePhotoPath = row.Foto_Before;
  assert.ok(fs.existsSync(path.join(ROOT, 'public', beforePhotoPath)), 'Berkas foto Before harus ada di disk');

  const newFiles = diffUploads(filesBefore);
  assert.equal(newFiles.length, 1, 'Tepat satu berkas baru tersimpan');
  assert.equal(path.basename(beforePhotoPath), newFiles[0]);

  // Email konfirmasi tertangkap server SMTP lokal
  assert.equal(capturedEmails.length, emailsBefore + 1, 'Satu email konfirmasi harus terkirim via SMTP');
  const mail = capturedEmails[capturedEmails.length - 1];
  assert.ok(mail.to.includes(wargaEmail), 'Email konfirmasi dikirim ke email pelapor');
  assert.ok(mail.raw.includes(laporanId), 'Email memuat ID laporan');
  assert.match(mail.raw, /Laporan .* diterima/i);
  assert.match(mail.raw, /Lampu Penerangan Jalan Simpang Kartasura/);
  assert.match(mail.raw, /Penerangan Jalan/);
  assert.match(mail.raw, /Pending/);

  // History-first: halaman utama langsung menampilkan laporan baru
  res = await wargaClient.get(`/app?laporan=${laporanId}`);
  assert.equal(res.status, 200);
  assert.ok(res.text.includes(laporanId));
  assert.match(res.text, /Baru saja dikirim/);

  // (d) Laporan untuk fasilitas 2 (nama diketik bebas, sudah terdaftar): kategori mengikuti data fasilitas
  const deskripsi2 = 'Railing jembatan penyeberangan lepas dan berlubang di sisi timur.';
  const filesBefore2 = listUploads();
  const emailsBefore2 = capturedEmails.length;
  res = await wargaClient.postForm(
    '/api/laporan',
    buildReportForm({
      deskripsi: deskripsi2,
      latitude: INSIDE.lat,
      longitude: INSIDE.lng,
      namaFasilitas: '  Jembatan Penyeberangan Kertonatan  ',
      filename: 'before-jembatan.png',
    })
  );
  assert.equal(res.status, 201);
  assert.equal(res.data.success, true);
  laporanId3 = res.data.data.id_laporan;
  assert.ok(laporanId3 !== laporanId);
  assert.equal(res.data.data.id_fasilitas, 2, 'Nama fasilitas terdaftar menempel ke ID_Fasilitas 2');
  assert.equal(res.data.data.fasilitas_baru, false);
  assert.equal(await rowCount('FASILITAS_UMUM'), facilitiesBefore);
  const rows3 = await query('SELECT * FROM LAPORAN WHERE ID_Laporan = ?', [laporanId3]);
  assert.equal(rows3.length, 1);
  assert.equal(Number(rows3[0].ID_Fasilitas), 2, 'Fasilitas mengikuti nama yang diketik warga');
  assert.equal(diffUploads(filesBefore2).length, 1);
  assert.equal(capturedEmails.length, emailsBefore2 + 1, 'Email konfirmasi laporan fasilitas 2 terkirim');
  const mail2 = capturedEmails[capturedEmails.length - 1];
  assert.ok(mail2.to.includes(wargaEmail));
  assert.ok(mail2.raw.includes(laporanId3));
  assert.match(mail2.raw, /Jembatan Penyeberangan Kertonatan/);
  assert.match(mail2.raw, /Jalan &(?:amp;)? Jembatan/);

  // (e) Nama fasilitas yang BELUM terdaftar → dibuat baris FASILITAS_UMUM baru (kategori Lainnya)
  const newFacilityName = 'Taman Bermain Uji Kartasura';
  const filesBefore4 = listUploads();
  const emailsBefore4 = capturedEmails.length;
  res = await wargaClient.postForm(
    '/api/laporan',
    buildReportForm({
      deskripsi: 'Ayunan dan perosotan taman rusak serta membahayakan anak-anak.',
      latitude: INSIDE.lat,
      longitude: INSIDE.lng,
      namaFasilitas: '  Taman   Bermain Uji Kartasura  ',
      filename: 'before-taman.png',
    })
  );
  assert.equal(res.status, 201);
  assert.equal(res.data.success, true);
  laporanId4 = res.data.data.id_laporan;
  assert.match(laporanId4, /^LAP-\d{8}-\d{3}$/);
  assert.equal(res.data.data.fasilitas_baru, true);
  assert.equal(res.data.data.nama_fasilitas, newFacilityName, 'Spasi berlebih dirapikan, nama tersimpan sesuai ketikan');
  assert.equal(res.data.data.kategori_fasilitas, 'Lainnya');

  const newFacilityRows = await query('SELECT * FROM FASILITAS_UMUM WHERE Nama_Fasilitas = ?', [newFacilityName]);
  assert.equal(newFacilityRows.length, 1, 'Tepat satu baris fasilitas baru dibuat');
  const newFacility = newFacilityRows[0];
  newFacilityId = Number(newFacility.ID_Fasilitas);
  newFacilityKode = newFacility.Kode_QR;
  assert.ok(newFacilityId > 2);
  assert.match(newFacilityKode, /^FASUM-WRG-[A-Z0-9-]+$/, 'Kode fasilitas baru dibuat unik oleh sistem');
  assert.ok(newFacilityKode.length <= 50);
  assert.equal(newFacility.Kategori_Fasilitas, 'Lainnya');
  assert.equal(newFacility.Lokasi_Deskripsi, 'Dilaporkan warga di Kecamatan Kartasura');
  assert.equal(await rowCount('FASILITAS_UMUM'), facilitiesBefore + 1);

  const rows4 = await query('SELECT * FROM LAPORAN WHERE ID_Laporan = ?', [laporanId4]);
  assert.equal(rows4.length, 1);
  assert.equal(Number(rows4[0].ID_Fasilitas), newFacilityId, 'Laporan tertaut ke fasilitas baru');
  assert.equal(rows4[0].ID_Masyarakat, wargaId);
  assert.equal(diffUploads(filesBefore4).length, 1);
  assert.equal(capturedEmails.length, emailsBefore4 + 1, 'Email konfirmasi laporan fasilitas baru terkirim');
  const mail4 = capturedEmails[capturedEmails.length - 1];
  assert.ok(mail4.to.includes(wargaEmail));
  assert.ok(mail4.raw.includes(laporanId4));
  assert.match(mail4.raw, /Taman Bermain Uji Kartasura/);
  assert.match(mail4.raw, /Lainnya/);

  // Tanpa filter, /app menampilkan laporan semua fasilitas (termasuk fasilitas baru).
  // Request ini juga menghabiskan flash sukses dari laporan terakhir agar tidak terbawa ke pengecekan filter.
  res = await wargaClient.get('/app');
  assert.equal(res.status, 200);
  assert.ok(res.text.includes(laporanId));
  assert.ok(res.text.includes(laporanId3));
  assert.ok(res.text.includes(laporanId4));
  assert.match(res.text, /Lampu Penerangan Jalan Simpang Kartasura/);
  assert.match(res.text, /Jembatan Penyeberangan Kertonatan/);
  assert.match(res.text, /Taman Bermain Uji Kartasura/);

  // Filter tampilan /app?fasilitas=2 hanya menampilkan laporan fasilitas 2
  res = await wargaClient.get('/app?fasilitas=2');
  assert.equal(res.status, 200);
  assert.match(res.text, /Menampilkan riwayat fasilitas/);
  assert.match(res.text, /Jembatan Penyeberangan Kertonatan/);
  assert.ok(res.text.includes(laporanId3));
  assert.ok(!res.text.includes(laporanId), 'Laporan fasilitas 1 tidak tampil saat filter fasilitas 2');
  assert.ok(!res.text.includes(laporanId4), 'Laporan fasilitas baru tidak tampil saat filter fasilitas 2');

  // Filter tampilan /app?fasilitas=<baru> hanya menampilkan laporan fasilitas baru
  res = await wargaClient.get(`/app?fasilitas=${newFacilityId}`);
  assert.equal(res.status, 200);
  assert.match(res.text, /Menampilkan riwayat fasilitas/);
  assert.match(res.text, /Taman Bermain Uji Kartasura/);
  assert.match(res.text, /Lainnya/);
  assert.ok(res.text.includes(laporanId4));
  assert.ok(!res.text.includes(laporanId));
  assert.ok(!res.text.includes(laporanId3));

  // Tanpa filter (tanpa flash), /app tetap menampilkan laporan semua fasilitas
  res = await wargaClient.get('/app');
  assert.equal(res.status, 200);
  assert.ok(res.text.includes(laporanId));
  assert.ok(res.text.includes(laporanId3));
  assert.ok(res.text.includes(laporanId4));
});

/* ==========================================================================
   SKENARIO 3 — Upvote
   ========================================================================== */
test('Skenario 3 — Upvote menambah 1 dukungan, akun sama ditolak 409 dengan pesan persis, antrean urut Jumlah_Upvote DESC', async () => {
  // Tamu tidak dapat melakukan upvote (401 + login_url)
  const anon = createClient();
  await anon.get('/auth');
  let res = await anon.postJson(`/api/laporan/${laporanId}/upvote`, {});
  assert.equal(res.status, 401);
  assert.equal(res.data.login_url, '/auth');

  // Upvote pertama oleh akun kedua → +1
  res = await warga2Client.postJson(`/api/laporan/${laporanId}/upvote`, {});
  assert.equal(res.status, 200);
  assert.equal(res.data.success, true);
  assert.equal(res.data.data.jumlah_upvote, 1);

  let rows = await query('SELECT Jumlah_Upvote FROM LAPORAN WHERE ID_Laporan = ?', [laporanId]);
  assert.equal(Number(rows[0].Jumlah_Upvote), 1);
  let upvotes = await query('SELECT * FROM UPVOTE WHERE ID_Laporan = ?', [laporanId]);
  assert.equal(upvotes.length, 1);

  // Upvote kedua oleh akun yang sama → 409 "Anda sudah mendukung laporan ini", jumlah tetap
  res = await warga2Client.postJson(`/api/laporan/${laporanId}/upvote`, {});
  assert.equal(res.status, 409);
  assert.equal(res.data.success, false);
  assert.equal(res.data.code, 'ALREADY_VOTED');
  assert.equal(res.data.message, 'Anda sudah mendukung laporan ini');
  assert.equal(res.data.data.jumlah_upvote, 1);

  rows = await query('SELECT Jumlah_Upvote FROM LAPORAN WHERE ID_Laporan = ?', [laporanId]);
  assert.equal(Number(rows[0].Jumlah_Upvote), 1, 'Jumlah upvote tidak boleh bertambah');
  assert.equal(await rowCount('UPVOTE', 'WHERE ID_Laporan = ?', [laporanId]), 1);

  // Laporan kedua (masih fasilitas yang sama) untuk menguji prioritas antrean
  const filesBefore = listUploads();
  res = await wargaClient.postForm(
    '/api/laporan',
    buildReportForm({
      deskripsi: 'Kabel panel lampu jalan terkelupas dan berkilat saat hujan.',
      latitude: INSIDE.lat + 0.0005,
      longitude: INSIDE.lng - 0.0005,
      filename: 'before-kabel.png',
      file: PNG_AFTER,
    })
  );
  assert.equal(res.status, 201);
  laporanId2 = res.data.data.id_laporan;
  assert.ok(laporanId2 !== laporanId);
  assert.equal(diffUploads(filesBefore).length, 1);

  // Dua akun mendukung laporan kedua → 2 upvote (lebih tinggi dari laporan pertama = 1)
  res = await warga2Client.postJson(`/api/laporan/${laporanId2}/upvote`, {});
  assert.equal(res.status, 200);
  assert.equal(res.data.data.jumlah_upvote, 1);
  res = await wargaClient.postJson(`/api/laporan/${laporanId2}/upvote`, {});
  assert.equal(res.status, 200);
  assert.equal(res.data.data.jumlah_upvote, 2);

  // Login petugas (admin kecamatan)
  petugasClient = createClient();
  res = await petugasClient.get('/petugas/login');
  assert.equal(res.status, 200);
  res = await petugasClient.postJson('/api/petugas/login', {
    email: DEMO.admin.email,
    password: DEMO.admin.password,
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.success, true);
  assert.equal(res.data.redirect, '/petugas/dashboard');

  // Dashboard: antrean terurut Jumlah_Upvote DESC (laporan 2 upvote tampil lebih dulu)
  res = await petugasClient.get('/petugas/dashboard');
  assert.equal(res.status, 200);
  const posLaporan2 = res.text.indexOf(laporanId2);
  const posLaporan1 = res.text.indexOf(laporanId);
  assert.ok(posLaporan2 > -1 && posLaporan1 > -1, 'Kedua laporan harus tampil di antrean');
  assert.ok(posLaporan2 < posLaporan1, 'Laporan dengan 2 upvote harus berada di atas laporan dengan 1 upvote');
  // Kategori pada antrean berasal dari FASILITAS_UMUM
  assert.match(res.text, /Penerangan Jalan/);

  // Halaman QR akses website (satu QR) + daftar fasilitas dapat diakses petugas
  res = await petugasClient.get('/petugas/qr');
  assert.equal(res.status, 200);
  assert.match(res.text, /QR Akses Website/);
  assert.match(res.text, /data-site-qr/);
  assert.match(res.text, /data:image\/png;base64,/);
  assert.match(res.text, /data-site-url[^>]*>http:\/\/localhost:3100\/</);
  assert.match(res.text, /FASUM-KEC-001/);
  assert.match(res.text, /FASUM-KEC-002/);
  assert.ok(res.text.includes(newFacilityKode), 'Fasilitas baru hasil ketikan warga tampil di daftar fasilitas petugas');
  assert.match(res.text, /Taman Bermain Uji Kartasura/);
  assert.doesNotMatch(res.text, /\/\?kode_qr=/, 'QR website tidak boleh mengarah ke kode QR fasilitas');
});

/* ==========================================================================
   SKENARIO 4 — Penanganan petugas & galeri publik
   ========================================================================== */
test('Skenario 4 — Petugas: Pending → Diproses → Selesai (PENANGANAN, email, galeri), aturan transisi & filter kategori', async () => {
  // Tidak bisa menyelesaikan laporan yang masih Pending (harus Diproses dulu)
  const filesBeforeEarly = listUploads();
  let res = await petugasClient.postForm(
    `/api/petugas/laporan/${laporanId}/selesai`,
    buildCompleteForm({ catatan: 'Perbaikan selesai.', filename: 'after-too-early.png' })
  );
  assert.equal(res.status, 409);
  assert.match(res.data.message, /Diproses terlebih dahulu/i);
  assert.equal((await query('SELECT Status_Laporan FROM LAPORAN WHERE ID_Laporan = ?', [laporanId]))[0].Status_Laporan, 'Pending');
  assert.equal(await rowCount('PENANGANAN', 'WHERE ID_Laporan = ?', [laporanId]), 0);
  assert.deepEqual(listUploads(), filesBeforeEarly, 'Berkas after yang gagal harus dihapus');

  // Filter status Pending memuat laporan pertama sebelum diproses
  res = await petugasClient.get('/petugas/dashboard?status=Pending');
  assert.equal(res.status, 200);
  assert.ok(res.text.includes(laporanId));

  // Pending → Diproses
  res = await petugasClient.postJson(`/api/petugas/laporan/${laporanId}/proses`, {});
  assert.equal(res.status, 200);
  assert.equal(res.data.success, true);
  assert.equal(res.data.data.status, 'Diproses');
  assert.equal((await query('SELECT Status_Laporan FROM LAPORAN WHERE ID_Laporan = ?', [laporanId]))[0].Status_Laporan, 'Diproses');

  // Proses dua kali → 409
  res = await petugasClient.postJson(`/api/petugas/laporan/${laporanId}/proses`, {});
  assert.equal(res.status, 409);

  // Halaman detail menampilkan form penyelesaian
  res = await petugasClient.get(`/petugas/laporan/${laporanId}`);
  assert.equal(res.status, 200);
  assert.match(res.text, /Selesaikan Penanganan/);
  assert.match(res.text, /data-complete-form/);
  assert.match(res.text, /Pending/);

  // Selesai tanpa catatan/foto → pesan persis & status tetap Diproses
  res = await petugasClient.postForm(
    `/api/petugas/laporan/${laporanId}/selesai`,
    buildCompleteForm({ catatan: '   ', includeFile: false })
  );
  assert.equal(res.status, 400);
  assert.equal(res.data.message, 'Maaf, silahkan lengkapi data');
  assert.equal((await query('SELECT Status_Laporan FROM LAPORAN WHERE ID_Laporan = ?', [laporanId]))[0].Status_Laporan, 'Diproses');
  assert.equal(await rowCount('PENANGANAN', 'WHERE ID_Laporan = ?', [laporanId]), 0);

  // Diproses → Selesai dengan Foto After + catatan
  const emailsBeforeDone = capturedEmails.length;
  const filesBeforeDone = listUploads();
  const catatan = 'Lampu LED dan MCB diganti baru, kabel diperbaiki, penerangan kembali normal.';
  res = await petugasClient.postForm(
    `/api/petugas/laporan/${laporanId}/selesai`,
    buildCompleteForm({ catatan, filename: 'after-kartasura.png' })
  );
  assert.equal(res.status, 200);
  assert.equal(res.data.success, true);
  assert.equal(res.data.data.status, 'Selesai');
  assert.equal(res.data.data.email_sent, true);
  assert.equal(res.data.data.redirect, `/petugas/laporan/${laporanId}?selesai=1`);

  // Verifikasi database: status Selesai + baris PENANGANAN
  const laporan = (await query('SELECT * FROM LAPORAN WHERE ID_Laporan = ?', [laporanId]))[0];
  assert.equal(laporan.Status_Laporan, 'Selesai');
  const penanganan = await query('SELECT * FROM PENANGANAN WHERE ID_Laporan = ?', [laporanId]);
  assert.equal(penanganan.length, 1);
  assert.equal(penanganan[0].ID_Petugas, 'PTG-ADM-001');
  assert.equal(penanganan[0].Catatan_Perbaikan, catatan);
  assert.match(penanganan[0].Foto_After, /^uploads\/laporan\/[A-Za-z0-9-]+\.png$/);
  assert.ok(penanganan[0].Tanggal_Selesai, 'Tanggal_Selesai harus terisi');
  afterPhotoPath = penanganan[0].Foto_After;
  assert.ok(fs.existsSync(path.join(ROOT, 'public', afterPhotoPath)), 'Berkas foto After harus ada di disk');

  const newAfterFiles = diffUploads(filesBeforeDone);
  assert.equal(newAfterFiles.length, 1, 'Tepat satu berkas After baru tersimpan');
  assert.equal(path.basename(afterPhotoPath), newAfterFiles[0]);

  // Email penyelesaian tertangkap SMTP
  assert.equal(capturedEmails.length, emailsBeforeDone + 1, 'Satu email penyelesaian harus terkirim via SMTP');
  const mail = capturedEmails[capturedEmails.length - 1];
  assert.ok(mail.to.includes(wargaEmail), 'Email penyelesaian dikirim ke pelapor');
  assert.ok(mail.raw.includes(laporanId));
  assert.match(mail.raw, /selesai ditangani/i);
  assert.match(mail.raw, /Catatan perbaikan/i);

  // Halaman detail petugas setelah Selesai
  res = await petugasClient.get(`/petugas/laporan/${laporanId}`);
  assert.equal(res.status, 200);
  assert.match(res.text, /Penanganan Selesai/);
  assert.match(res.text, /Laporan Tuntas/);
  assert.ok(res.text.includes(afterPhotoPath));
  assert.ok(res.text.includes(catatan));

  // Galeri publik (dapat diakses tanpa login) menampilkan Before/After + catatan + petugas
  const publik = createClient();
  res = await publik.get('/galeri');
  assert.equal(res.status, 200);
  assert.ok(res.text.includes(laporanId));
  assert.ok(res.text.includes('data-compare'));
  assert.ok(res.text.includes(beforePhotoPath));
  assert.ok(res.text.includes(afterPhotoPath));
  assert.ok(res.text.includes(catatan));
  assert.ok(res.text.includes('Rina Kartika'));
  assert.ok(!res.text.includes(laporanId2), 'Laporan yang masih Pending belum tampil di galeri');
  assert.ok(!res.text.includes(laporanId4), 'Laporan fasilitas baru yang masih Pending belum tampil di galeri');

  // Laporan Selesai tidak dapat di-upvote lagi oleh akun yang belum pernah mendukungnya
  res = await wargaClient.postJson(`/api/laporan/${laporanId}/upvote`, {});
  assert.equal(res.status, 409);
  assert.equal(res.data.code, 'REPORT_CLOSED');
  assert.equal(await rowCount('UPVOTE', 'WHERE ID_Laporan = ?', [laporanId]), 1, 'Jumlah upvote laporan selesai tidak berubah');

  // Akun yang sudah pernah mendukung tetap mendapat pesan duplikat persis
  res = await warga2Client.postJson(`/api/laporan/${laporanId}/upvote`, {});
  assert.equal(res.status, 409);
  assert.equal(res.data.message, 'Anda sudah mendukung laporan ini');

  // Filter dashboard berdasarkan kategori FASILITAS_UMUM
  res = await petugasClient.get('/petugas/dashboard?kategori=' + encodeURIComponent('Penerangan Jalan'));
  assert.equal(res.status, 200);
  assert.ok(res.text.includes(laporanId));
  assert.ok(res.text.includes(laporanId2));
  assert.ok(!res.text.includes(laporanId3), 'Laporan kategori Jalan & Jembatan tidak tampil di filter Penerangan Jalan');
  assert.ok(!res.text.includes(laporanId4), 'Laporan kategori Lainnya tidak tampil di filter Penerangan Jalan');

  res = await petugasClient.get('/petugas/dashboard?kategori=' + encodeURIComponent('Jalan & Jembatan'));
  assert.equal(res.status, 200);
  assert.ok(!res.text.includes(laporanId));
  assert.ok(!res.text.includes(laporanId2));
  assert.ok(res.text.includes(laporanId3), 'Laporan fasilitas 2 tampil di filter Jalan & Jembatan');
  assert.ok(!res.text.includes(laporanId4), 'Laporan kategori Lainnya tidak tampil di filter Jalan & Jembatan');
  assert.match(res.text, /Jembatan Penyeberangan Kertonatan/);

  // Fasilitas baru hasil ketikan warga otomatis muncul di filter kategori Lainnya
  res = await petugasClient.get('/petugas/dashboard?kategori=' + encodeURIComponent('Lainnya'));
  assert.equal(res.status, 200);
  assert.ok(res.text.includes(laporanId4), 'Laporan fasilitas baru tampil di filter Lainnya');
  assert.ok(!res.text.includes(laporanId));
  assert.ok(!res.text.includes(laporanId2));
  assert.ok(!res.text.includes(laporanId3));
  assert.match(res.text, /Taman Bermain Uji Kartasura/);

  res = await petugasClient.get(
    '/petugas/dashboard?status=Selesai&kategori=' + encodeURIComponent('Penerangan Jalan')
  );
  assert.equal(res.status, 200);
  assert.ok(res.text.includes(laporanId));
  assert.ok(!res.text.includes(laporanId2));

  res = await petugasClient.get('/petugas/dashboard?status=Pending');
  assert.equal(res.status, 200);
  assert.ok(!res.text.includes(laporanId));
  assert.ok(res.text.includes(laporanId2));

  // Halaman "Laporan Saya" pelapor menampilkan hasil akhir
  res = await wargaClient.get('/laporan/saya');
  assert.equal(res.status, 200);
  assert.ok(res.text.includes(laporanId));
  assert.ok(res.text.includes(laporanId2));
  assert.ok(res.text.includes(laporanId3));
  assert.ok(res.text.includes(laporanId4));
  assert.match(res.text, /Taman Bermain Uji Kartasura/);
  assert.match(res.text, /Selesai pada/);
  assert.ok(res.text.includes(catatan));
});
