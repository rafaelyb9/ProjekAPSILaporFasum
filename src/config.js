'use strict';

const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

function envBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

function envNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

const rootDir = path.resolve(__dirname, '..');
const nodeEnv = process.env.NODE_ENV || 'development';
const port = Number.parseInt(process.env.PORT || '3000', 10);
const appUrl = (process.env.APP_URL || `http://localhost:${port}`).replace(/\/+$/, '');

const centerLat = envNumber(process.env.KECAMATAN_LAT, -7.5521);
const centerLng = envNumber(process.env.KECAMATAN_LNG, 110.7405);
const radiusMeters = envNumber(process.env.KECAMATAN_RADIUS_M, 1500);

if (centerLat < -90 || centerLat > 90 || centerLng < -180 || centerLng > 180) {
  throw new Error('Konfigurasi geofencing tidak valid: KECAMATAN_LAT / KECAMATAN_LNG di luar jangkauan.');
}
if (radiusMeters <= 0) {
  throw new Error('Konfigurasi geofencing tidak valid: KECAMATAN_RADIUS_M harus lebih dari 0.');
}

const config = {
  rootDir,
  nodeEnv,
  isProduction: nodeEnv === 'production',
  port: Number.isFinite(port) ? port : 3000,
  appUrl,
  sessionSecret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: envNumber(process.env.DB_PORT, 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    name: process.env.DB_NAME || 'laporfasum',
  },
  geofence: {
    kecamatanName: process.env.KECAMATAN_NAMA || 'Kecamatan Kartasura',
    kotaName: process.env.KOTA_NAMA || 'Kabupaten Sukoharjo',
    centerLat,
    centerLng,
    radiusMeters,
  },
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: envNumber(process.env.SMTP_PORT, 587),
    secure: envBool(process.env.SMTP_SECURE, false),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || '"LaporFasum" <no-reply@laporfasum.id>',
    ignoreTLS: envBool(process.env.SMTP_IGNORE_TLS, false),
    rejectUnauthorized: envBool(process.env.SMTP_TLS_REJECT_UNAUTHORIZED, true),
  },
  upload: {
    dir: path.join(rootDir, 'public', 'uploads', 'laporan'),
    maxBytes: 5 * 1024 * 1024,
  },
  outboxFile: path.join(rootDir, 'logs', 'email-outbox.log'),
  showDemoCredentials: envBool(process.env.SHOW_DEMO_CREDENTIALS, nodeEnv !== 'production'),
  demo: {
    warga: { email: 'warga@laporfasum.id', password: 'Warga123!' },
    admin: { email: 'admin@laporfasum.id', password: 'Admin123!' },
  },
};

module.exports = config;
