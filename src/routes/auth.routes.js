'use strict';

const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const config = require('../config');
const { query, pool } = require('../db');
const {
  asyncHandler,
  cleanString,
  saveSession,
  regenerateSession,
  destroySession,
  DUMMY_BCRYPT_HASH,
  generateMasyarakatId,
} = require('../utils/http');

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (req, res) =>
    res.status(429).json({
      success: false,
      message: 'Terlalu banyak percobaan. Silakan coba lagi beberapa saat lagi.',
    }),
});

const EMPTY_FORM_MESSAGE = 'Maaf, silahkan lengkapi data';
const INVALID_CREDENTIALS_MESSAGE = 'Data tidak valid';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9]{9,15}$/;

async function activateWargaSession(req, warga) {
  await regenerateSession(req);
  req.session.warga = {
    id: warga.ID_Masyarakat,
    nama: warga.Nama_Lengkap,
    email: warga.Email,
  };
  req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  await saveSession(req);
}

function clearSessionCookie(res) {
  res.clearCookie('laporfasum.sid', { path: '/' });
}

// ---------------------------------------------------------------------
// Halaman autentikasi warga (Login/Register inklusif)
// ---------------------------------------------------------------------
router.get(
  '/auth',
  asyncHandler(async (req, res) => {
    if (req.session.warga) return res.redirect('/app');
    return res.render('auth', {
      title: 'Masuk atau Daftar — LaporFasum',
      description: 'Masuk atau daftar akun LaporFasum untuk melaporkan dan memantau fasilitas publik rusak.',
      bodyClass: 'page-auth',
    });
  })
);

// ---------------------------------------------------------------------
// POST /api/auth/register
// ---------------------------------------------------------------------
router.post(
  '/api/auth/register',
  authLimiter,
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const nama = cleanString(body.nama);
    const email = cleanString(body.email).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const noHpRaw = cleanString(body.no_hp || body.noHP);
    const noHp = noHpRaw.replace(/[\s\-().]/g, '');

    if (!nama || !email || !password.trim() || !noHpRaw) {
      return res.status(400).json({ success: false, message: EMPTY_FORM_MESSAGE });
    }
    if (nama.length > 100) {
      return res.status(400).json({ success: false, message: 'Nama lengkap maksimal 100 karakter.' });
    }
    if (email.length > 100 || !EMAIL_PATTERN.test(email)) {
      return res.status(400).json({ success: false, message: 'Format email tidak valid' });
    }
    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'Kata sandi minimal 6 karakter.' });
    }
    if (Buffer.byteLength(password, 'utf8') > 72) {
      return res.status(400).json({ success: false, message: 'Kata sandi maksimal 72 karakter.' });
    }
    if (!PHONE_PATTERN.test(noHp)) {
      return res.status(400).json({
        success: false,
        message: 'Nomor HP harus 9–15 digit angka (boleh diawali tanda +).',
      });
    }

    const existing = await query('SELECT ID_Masyarakat FROM MASYARAKAT WHERE Email = ? LIMIT 1', [email]);
    if (existing.length) {
      return res.status(409).json({ success: false, message: 'Email sudah terdaftar. Silakan masuk.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    let created = null;

    for (let attempt = 0; attempt < 6 && !created; attempt += 1) {
      const id = generateMasyarakatId();
      try {
        await pool.execute(
          'INSERT INTO MASYARAKAT (ID_Masyarakat, Nama_Lengkap, Email, Password_Hash, No_HP) VALUES (?, ?, ?, ?, ?)',
          [id, nama, email, passwordHash, noHp]
        );
        created = { ID_Masyarakat: id, Nama_Lengkap: nama, Email: email };
      } catch (error) {
        if (error.code === 'ER_DUP_ENTRY' && /PRIMARY/i.test(error.message)) continue;
        if (error.code === 'ER_DUP_ENTRY') {
          return res.status(409).json({ success: false, message: 'Email sudah terdaftar. Silakan masuk.' });
        }
        throw error;
      }
    }

    if (!created) {
      return res.status(500).json({ success: false, message: 'Gagal membuat akun. Silakan coba lagi.' });
    }

    await activateWargaSession(req, created);
    return res.status(201).json({
      success: true,
      message: 'Pendaftaran berhasil. Mengarahkan ke halaman utama...',
      redirect: '/app',
    });
  })
);

// ---------------------------------------------------------------------
// POST /api/auth/login
// ---------------------------------------------------------------------
router.post(
  '/api/auth/login',
  authLimiter,
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const email = cleanString(body.email).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email || !password.trim()) {
      return res.status(400).json({ success: false, message: EMPTY_FORM_MESSAGE });
    }

    const rows = await query(
      'SELECT ID_Masyarakat, Nama_Lengkap, Email, Password_Hash FROM MASYARAKAT WHERE Email = ? LIMIT 1',
      [email]
    );
    const warga = rows[0] || null;
    let valid = false;
    if (warga) {
      valid = await bcrypt.compare(password, warga.Password_Hash);
    } else {
      await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
    }

    if (!warga || !valid) {
      return res.status(401).json({ success: false, message: INVALID_CREDENTIALS_MESSAGE });
    }

    await activateWargaSession(req, warga);
    return res.json({
      success: true,
      message: 'Login berhasil. Mengarahkan ke halaman utama...',
      redirect: '/app',
    });
  })
);

router.post(
  '/api/auth/logout',
  asyncHandler(async (req, res) => {
    if (req.session) await destroySession(req);
    clearSessionCookie(res);
    return res.json({ success: true, message: 'Anda telah keluar.', redirect: '/' });
  })
);

// ---------------------------------------------------------------------
// Portal Petugas
// ---------------------------------------------------------------------
router.get('/petugas/login', (req, res) => {
  if (req.session.petugas) return res.redirect('/petugas/dashboard');
  return res.render('petugas/login', {
    title: 'Portal Petugas — LaporFasum',
    description: 'Masuk ke portal petugas LaporFasum untuk menindaklanjuti laporan fasilitas publik.',
    bodyClass: 'page-officer-login',
  });
});

router.post(
  '/api/petugas/login',
  authLimiter,
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const email = cleanString(body.email).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email || !password.trim()) {
      return res.status(400).json({ success: false, message: EMPTY_FORM_MESSAGE });
    }

    const rows = await query(
      'SELECT ID_Petugas, Nama_Petugas, Email, Password_Hash, Role FROM PETUGAS WHERE Email = ? LIMIT 1',
      [email]
    );
    const petugas = rows[0] || null;
    let valid = false;
    if (petugas) {
      valid = await bcrypt.compare(password, petugas.Password_Hash);
    } else {
      await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
    }

    if (!petugas || !valid) {
      return res.status(401).json({ success: false, message: INVALID_CREDENTIALS_MESSAGE });
    }

    await regenerateSession(req);
    req.session.petugas = {
      id: petugas.ID_Petugas,
      nama: petugas.Nama_Petugas,
      email: petugas.Email,
      role: petugas.Role,
    };
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    await saveSession(req);

    return res.json({
      success: true,
      message: 'Login berhasil. Mengarahkan ke dashboard petugas...',
      redirect: '/petugas/dashboard',
    });
  })
);

router.post(
  '/api/petugas/logout',
  asyncHandler(async (req, res) => {
    if (req.session) await destroySession(req);
    clearSessionCookie(res);
    return res.json({ success: true, message: 'Anda telah keluar dari portal petugas.', redirect: '/petugas/login' });
  })
);

module.exports = router;
