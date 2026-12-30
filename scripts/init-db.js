'use strict';

/**
 * Inisialisasi database LaporFasum dari berkas database.sql.
 *
 *   npm run db:init
 *
 * Skrip membaca konfigurasi koneksi dari .env (DB_HOST, DB_PORT, DB_USER,
 * DB_PASSWORD, DB_NAME), lalu menjalankan seluruh isi database.sql
 * (membuat database, 6 tabel InnoDB, dan data dummy).
 *
 * Catatan: database.sql memakai nama database `laporfasum`. Bila DB_NAME
 * berbeda (mis. database uji `laporfasum_test`), hanya nama database pada
 * perintah CREATE DATABASE dan USE yang diganti; data dummy (termasuk email
 * demo) tidak diubah.
 */

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const ROOT = path.resolve(__dirname, '..');
const SQL_FILE = path.join(ROOT, 'database.sql');
const DEFAULT_DB = 'laporfasum';

function prepareSql(sql, dbName) {
  const name = String(dbName || DEFAULT_DB).trim();
  if (!/^[A-Za-z0-9_]+$/.test(name)) {
    throw new Error(`Nama database tidak valid: "${name}". Gunakan huruf, angka, atau garis bawah.`);
  }
  if (name === DEFAULT_DB) return sql;

  const createRe = /CREATE\s+DATABASE\s+IF\s+NOT\s+EXISTS\s+`?laporfasum`?/i;
  const useRe = /USE\s+`?laporfasum`?\s*;/i;
  if (!createRe.test(sql) || !useRe.test(sql)) {
    throw new Error('Format database.sql tidak dikenali: perintah CREATE DATABASE / USE tidak ditemukan.');
  }
  return sql
    .replace(createRe, `CREATE DATABASE IF NOT EXISTS \`${name}\``)
    .replace(useRe, `USE \`${name}\`;`);
}

async function initDatabase(overrides) {
  const config = require('../src/config');
  const db = { ...config.db, ...(overrides || {}) };

  if (!fs.existsSync(SQL_FILE)) {
    throw new Error(`Berkas SQL tidak ditemukan: ${SQL_FILE}`);
  }

  const sql = prepareSql(fs.readFileSync(SQL_FILE, 'utf8'), db.name);
  const connection = await mysql.createConnection({
    host: db.host,
    port: db.port,
    user: db.user,
    password: db.password,
    multipleStatements: true,
    charset: 'utf8mb4',
  });

  try {
    await connection.query(sql);
    const [tables] = await connection.query(
      `SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME`,
      [db.name]
    );
    const counts = {};
    for (const table of ['MASYARAKAT', 'FASILITAS_UMUM', 'PETUGAS', 'LAPORAN', 'UPVOTE', 'PENANGANAN']) {
      const [rows] = await connection.query(`SELECT COUNT(*) AS total FROM \`${db.name}\`.\`${table}\``);
      counts[table] = Number(rows[0].total);
    }
    return { database: db.name, tables: tables.map((t) => t.TABLE_NAME || t.table_name), counts };
  } finally {
    await connection.end();
  }
}

async function main() {
  const config = require('../src/config');
  console.log(
    `[db:init] Menghubungkan ke MySQL ${config.db.user}@${config.db.host}:${config.db.port} ` +
      `untuk database "${config.db.name}"...`
  );
  const result = await initDatabase();
  console.log(`[db:init] Database "${result.database}" siap.`);
  console.log(`[db:init] Tabel (${result.tables.length}): ${result.tables.join(', ')}`);
  console.log(
    '[db:init] Jumlah baris dummy: ' +
      Object.entries(result.counts)
        .map(([table, total]) => `${table}=${total}`)
        .join(', ')
  );
  console.log('[db:init] Akun demo: admin@laporfasum.id / Admin123!  |  warga@laporfasum.id / Warga123!');
}

if (require.main === module) {
  main()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error('[db:init] Gagal:', error.message);
      if (error.code) console.error('[db:init] Kode:', error.code);
      process.exit(1);
    });
}

module.exports = { initDatabase, prepareSql, SQL_FILE, DEFAULT_DB };
