'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const multer = require('multer');
const config = require('./config');
const { ensureCsrfToken, verifyCsrfToken } = require('./middleware/csrf');
const { UploadError } = require('./middleware/upload');
const { icon } = require('./utils/icons');
const {
  formatDate,
  formatDateTime,
  formatNumber,
  excerpt,
  roleLabel,
  initial,
  uploadUrl,
  formatMeters,
} = require('./utils/format');

const publicRoutes = require('./routes/public.routes');
const authRoutes = require('./routes/auth.routes');
const wargaRoutes = require('./routes/warga.routes');
const petugasRoutes = require('./routes/petugas.routes');

function createApp() {
  fs.mkdirSync(config.upload.dir, { recursive: true });
  fs.mkdirSync(path.join(config.rootDir, 'logs'), { recursive: true });

  const app = express();
  app.disable('x-powered-by');
  app.set('view engine', 'ejs');
  app.set('views', path.join(config.rootDir, 'views'));
  if (config.isProduction) app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          baseUri: ["'self'"],
          fontSrc: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          objectSrc: ["'none'"],
          scriptSrc: ["'self'"],
          scriptSrcAttr: ["'none'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          upgradeInsecureRequests: config.isProduction ? [] : null,
        },
      },
      crossOriginEmbedderPolicy: false,
    })
  );
  app.use(helmet.referrerPolicy({ policy: 'same-origin' }));

  // Berkas statis dilayani lebih dulu (CSS, JS, font, foto unggahan) agar halaman cepat dimuat.
  app.use(
    express.static(path.join(config.rootDir, 'public'), {
      index: false,
      etag: true,
      maxAge: config.isProduction ? '7d' : 0,
      setHeaders(res, filePath) {
        if (/\.(woff2|css|js|svg|png|jpg|jpeg|webp)$/i.test(filePath)) {
          res.setHeader('X-Content-Type-Options', 'nosniff');
        }
      },
    })
  );

  app.use(express.json({ limit: '100kb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));

  app.use(
    session({
      name: 'laporfasum.sid',
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      rolling: true,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.isProduction,
        maxAge: 1000 * 60 * 60 * 8,
      },
    })
  );

  app.use(ensureCsrfToken);
  app.use(verifyCsrfToken);

  // Locals yang tersedia di semua template EJS.
  app.use((req, res, next) => {
    res.locals.flash = req.session.flash || null;
    if (req.session.flash) delete req.session.flash;

    res.locals.currentWarga = req.session.warga || null;
    res.locals.currentPetugas = req.session.petugas || null;
    res.locals.csrfToken = req.session.csrfToken;
    res.locals.currentPath = req.path;
    res.locals.appName = 'LaporFasum';
    res.locals.geofence = config.geofence;
    res.locals.appUrl = config.appUrl;
    res.locals.showDemoCredentials = config.showDemoCredentials;
    res.locals.demo = config.demo;
    res.locals.icon = icon;
    res.locals.formatDate = formatDate;
    res.locals.formatDateTime = formatDateTime;
    res.locals.formatNumber = formatNumber;
    res.locals.excerpt = excerpt;
    res.locals.roleLabel = roleLabel;
    res.locals.initial = initial;
    res.locals.uploadUrl = uploadUrl;
    res.locals.formatMeters = formatMeters;
    res.locals.currentYear = new Date().getFullYear();
    next();
  });

  app.use(publicRoutes);
  app.use(authRoutes);
  app.use(wargaRoutes);
  app.use(petugasRoutes);

  // 404
  app.use((req, res) => {
    if (req.originalUrl.startsWith('/api/')) {
      return res.status(404).json({ success: false, message: 'Endpoint tidak ditemukan.' });
    }
    const isPetugasArea = req.originalUrl.startsWith('/petugas');
    return res.status(404).render('errors/404', {
      title: 'Halaman tidak ditemukan — LaporFasum',
      description: 'Halaman yang Anda cari tidak ditemukan.',
      bodyClass: 'page-error',
      message: 'Halaman yang Anda cari tidak ditemukan atau sudah dipindahkan.',
      backUrl: isPetugasArea ? '/petugas/dashboard' : '/',
      backLabel: isPetugasArea ? 'Kembali ke Dashboard' : 'Kembali ke Beranda',
    });
  });

  // Error handler terpusat.
  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const isApi = req.originalUrl.startsWith('/api/');

    if (error instanceof multer.MulterError) {
      let message = 'Gagal mengunggah foto.';
      if (error.code === 'LIMIT_FILE_SIZE') message = 'Ukuran foto maksimal 5 MB.';
      else if (error.code === 'LIMIT_UNEXPECTED_FILE') message = 'Kolom unggahan foto tidak dikenali.';
      else if (error.code === 'LIMIT_FILE_COUNT') message = 'Hanya satu foto yang boleh diunggah.';
      if (isApi) return res.status(400).json({ success: false, message });
      return res.status(400).render('errors/500', {
        title: 'Unggahan gagal — LaporFasum',
        description: message,
        bodyClass: 'page-error',
        message,
        backUrl: req.get('referer') || '/',
        backLabel: 'Kembali',
      });
    }

    if (error instanceof UploadError) {
      if (isApi) return res.status(400).json({ success: false, message: error.message });
      return res.status(400).render('errors/500', {
        title: 'Unggahan gagal — LaporFasum',
        description: error.message,
        bodyClass: 'page-error',
        message: error.message,
        backUrl: req.get('referer') || '/',
        backLabel: 'Kembali',
      });
    }

    if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
      if (isApi) {
        return res.status(error.status || 400).json({
          success: false,
          message: 'Format permintaan tidak valid atau terlalu besar.',
        });
      }
    }

    const status = error.status && error.status >= 400 && error.status < 600 ? error.status : 500;
    if (status >= 500) {
      console.error('[server] Kesalahan tak terduga:', error);
    }

    if (isApi) {
      return res.status(status).json({
        success: false,
        message: status >= 500 ? 'Terjadi kesalahan pada server. Silakan coba lagi.' : error.message,
      });
    }

    return res.status(status).render('errors/500', {
      title: 'Terjadi kesalahan — LaporFasum',
      description: 'Terjadi kesalahan pada aplikasi.',
      bodyClass: 'page-error',
      message: 'Terjadi kesalahan pada server. Silakan muat ulang halaman atau coba beberapa saat lagi.',
      backUrl: '/',
      backLabel: 'Kembali ke Beranda',
    });
  });

  return app;
}

module.exports = createApp;
