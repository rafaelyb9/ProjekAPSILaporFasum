'use strict';

const config = require('./src/config');
const { pool } = require('./src/db');
const createApp = require('./src/app');

async function start() {
  try {
    await pool.query('SELECT 1');
  } catch (error) {
    console.error('Gagal terhubung ke database MySQL.');
    console.error(`Pastikan MySQL berjalan dan database "${config.db.name}" sudah dibuat dengan database.sql.`);
    console.error('Detail:', error.message);
    process.exit(1);
  }

  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log('');
    console.log('  LaporFasum siap digunakan');
    console.log(`  URL aplikasi : ${config.appUrl}`);
    console.log(`  Mode         : ${config.nodeEnv}`);
    console.log(`  Database     : ${config.db.user}@${config.db.host}:${config.db.port}/${config.db.name}`);
    console.log(
      `  Geofencing   : ${config.geofence.kecamatanName} (${config.geofence.centerLat}, ${config.geofence.centerLng}) radius ${config.geofence.radiusMeters} m`
    );
    console.log(
      `  Email        : ${config.smtp.host ? `SMTP ${config.smtp.host}:${config.smtp.port}` : 'mode outbox (SMTP belum dikonfigurasi)'}`
    );
    console.log('');
  });

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${config.port} sudah dipakai. Ubah PORT di .env lalu jalankan ulang.`);
    } else {
      console.error('Server error:', error.message);
    }
    process.exit(1);
  });

  const shutdown = async () => {
    server.close(async () => {
      try {
        await pool.end();
      } catch (_) {
        /* ignore */
      }
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start();
