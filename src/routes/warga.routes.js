'use strict';

const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const { query, withTransaction } = require('../db');
const { requireWargaPage, requireWargaApi } = require('../middleware/auth');
const { upload } = require('../middleware/upload');
const { asyncHandler, cleanString, httpError } = require('../utils/http');
const { isValidCoordinate, checkGeofence } = require('../utils/geofence');
const { safeUnlink, publicUploadPath } = require('../utils/files');
const { sendReportReceivedEmail } = require('../mailer');

const router = express.Router();

const REPORT_ID_PATTERN = /^LAP-\d{8}-\d{3}$/;
const ACTIVE_STATUSES = ['Pending', 'Diproses'];

async function generateLaporanId(conn) {
  const [dateRows] = await conn.execute("SELECT DATE_FORMAT(NOW(), '%Y%m%d') AS ymd");
  const ymd = dateRows[0].ymd;
  const prefix = `LAP-${ymd}-`;
  const [rows] = await conn.execute(
    'SELECT ID_Laporan FROM LAPORAN WHERE ID_Laporan LIKE ? ORDER BY ID_Laporan DESC LIMIT 1 FOR UPDATE',
    [`${prefix}%`]
  );
  let sequence = 1;
  if (rows.length) {
    sequence = Number.parseInt(rows[0].ID_Laporan.slice(-3), 10) + 1;
  }
  if (!Number.isFinite(sequence) || sequence > 999) {
    throw new Error('Kuota nomor laporan harian telah habis.');
  }
  return `${prefix}${String(sequence).padStart(3, '0')}`;
}

const FACILITY_NAME_MAX = 120;
const FACILITY_DEFAULT_CATEGORY = 'Lainnya';

function normalizeFacilityName(value) {
  return cleanString(value).replace(/\s+/g, ' ');
}

async function generateKodeFasilitas(conn) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const stamp = Date.now().toString(36).toUpperCase();
    const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    const kode = `FASUM-WRG-${stamp}-${suffix}`;
    const [rows] = await conn.execute('SELECT 1 FROM FASILITAS_UMUM WHERE Kode_QR = ? LIMIT 1', [kode]);
    if (!rows.length) return kode;
  }
  throw new Error('Gagal membuat kode fasilitas unik. Silakan coba lagi.');
}

/**
 * Mencari fasilitas berdasarkan nama yang diketik pelapor (tidak peka huruf besar/kecil,
 * mengikuti collation utf8mb4_unicode_ci). Bila belum terdaftar, dibuat baris FASILITAS_UMUM
 * baru dengan Kode_QR unik, kategori default 'Lainnya', dan deskripsi lokasi umum kecamatan.
 */
async function resolveFacilityByName(conn, namaFasilitas) {
  const [rows] = await conn.execute(
    `SELECT ID_Fasilitas, Kode_QR, Nama_Fasilitas, Kategori_Fasilitas, Lokasi_Deskripsi
       FROM FASILITAS_UMUM
      WHERE Nama_Fasilitas = ?
      ORDER BY ID_Fasilitas ASC
      LIMIT 1`,
    [namaFasilitas]
  );
  if (rows.length) return { facility: rows[0], created: false };

  const kodeQr = await generateKodeFasilitas(conn);
  const lokasiDeskripsi = `Dilaporkan warga di ${config.geofence.kecamatanName}`;
  const [result] = await conn.execute(
    `INSERT INTO FASILITAS_UMUM (Kode_QR, Nama_Fasilitas, Kategori_Fasilitas, Lokasi_Deskripsi)
     VALUES (?, ?, ?, ?)`,
    [kodeQr, namaFasilitas, FACILITY_DEFAULT_CATEGORY, lokasiDeskripsi]
  );
  const [createdRows] = await conn.execute(
    `SELECT ID_Fasilitas, Kode_QR, Nama_Fasilitas, Kategori_Fasilitas, Lokasi_Deskripsi
       FROM FASILITAS_UMUM
      WHERE ID_Fasilitas = ?
      LIMIT 1`,
    [result.insertId]
  );
  return { facility: createdRows[0], created: true };
}

async function insertLaporan({ idMasyarakat, namaFasilitas, deskripsi, fotoPath, latitude, longitude }) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      return await withTransaction(async (conn) => {
        // Fasilitas dicari/dibuat dalam transaksi yang sama dengan laporan agar tidak ada data yatim.
        const { facility, created } = await resolveFacilityByName(conn, namaFasilitas);
        const id = await generateLaporanId(conn);
        await conn.execute(
          `INSERT INTO LAPORAN
             (ID_Laporan, ID_Masyarakat, ID_Fasilitas, Deskripsi_Kerusakan, Foto_Before,
              Latitude, Longitude, Jumlah_Upvote, Status_Laporan)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'Pending')`,
          [id, idMasyarakat, facility.ID_Fasilitas, deskripsi, fotoPath, latitude, longitude]
        );
        const [rows] = await conn.execute('SELECT * FROM LAPORAN WHERE ID_Laporan = ? LIMIT 1', [id]);
        return { laporan: rows[0], facility, facilityCreated: created };
      });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY' && /PRIMARY|uq_fasilitas_kode_qr/i.test(error.message)) continue;
      throw error;
    }
  }
  throw new Error('Gagal membuat nomor laporan unik. Silakan coba lagi.');
}

// ---------------------------------------------------------------------
// Halaman Utama Warga (History-First)
// ---------------------------------------------------------------------
router.get(
  '/app',
  requireWargaPage,
  asyncHandler(async (req, res) => {
    const user = req.session.warga;
    const facilities = await query(
      'SELECT ID_Fasilitas, Kode_QR, Nama_Fasilitas, Kategori_Fasilitas, Lokasi_Deskripsi FROM FASILITAS_UMUM ORDER BY ID_Fasilitas ASC'
    );

    // Filter riwayat berdasarkan fasilitas (opsional, hanya untuk tampilan — tidak mengunci apa pun).
    const rawFasilitas = typeof req.query.fasilitas === 'string' ? req.query.fasilitas.trim() : '';
    const selectedFacility = /^\d+$/.test(rawFasilitas)
      ? facilities.find((f) => String(f.ID_Fasilitas) === rawFasilitas) || null
      : null;

    // Ambil laporan (semua fasilitas atau fasilitas terpilih) beserta status dukungan warga saat ini.
    const reports = await query(
      `SELECT l.ID_Laporan, l.ID_Masyarakat, l.ID_Fasilitas, l.Deskripsi_Kerusakan, l.Foto_Before,
              l.Latitude, l.Longitude, l.Jumlah_Upvote, l.Status_Laporan, l.Tanggal_Lapor,
              m.Nama_Lengkap,
              f.Nama_Fasilitas, f.Kategori_Fasilitas, f.Lokasi_Deskripsi,
              EXISTS (
                SELECT 1 FROM UPVOTE u
                 WHERE u.ID_Laporan = l.ID_Laporan AND u.ID_Masyarakat = ?
              ) AS sudah_upvote
         FROM LAPORAN l
         JOIN MASYARAKAT m ON m.ID_Masyarakat = l.ID_Masyarakat
         JOIN FASILITAS_UMUM f ON f.ID_Fasilitas = l.ID_Fasilitas
        ${selectedFacility ? 'WHERE l.ID_Fasilitas = ?' : ''}
        ORDER BY CASE l.Status_Laporan
                   WHEN 'Diproses' THEN 0
                   WHEN 'Pending' THEN 1
                   WHEN 'Selesai' THEN 2
                   ELSE 3
                 END,
                 l.Jumlah_Upvote DESC,
                 l.Tanggal_Lapor DESC,
                 l.ID_Laporan DESC`,
      selectedFacility ? [user.id, selectedFacility.ID_Fasilitas] : [user.id]
    );

    const decorate = (report) => ({
      ...report,
      sudah_upvote: Boolean(Number(report.sudah_upvote)),
      is_mine: report.ID_Masyarakat === user.id,
    });

    const activeReports = reports.filter((r) => ACTIVE_STATUSES.includes(r.Status_Laporan)).map(decorate);
    const resolvedReports = reports
      .filter((r) => !ACTIVE_STATUSES.includes(r.Status_Laporan))
      .map(decorate)
      .sort((a, b) => String(b.Tanggal_Lapor).localeCompare(String(a.Tanggal_Lapor)));

    const rawNew = typeof req.query.laporan === 'string' ? req.query.laporan.trim() : '';
    const newReportId = REPORT_ID_PATTERN.test(rawNew) ? rawNew : null;

    return res.render('warga/app', {
      title: 'Halaman Utama — LaporFasum',
      description: `Pantau laporan aktif dan riwayat fasilitas publik di ${config.geofence.kecamatanName}, lalu dukung atau buat laporan baru.`,
      bodyClass: 'page-app',
      facilities,
      selectedFacility,
      activeReports,
      resolvedReports,
      newReportId,
    });
  })
);

// ---------------------------------------------------------------------
// Form Buat Laporan Baru (nama fasilitas diketik bebas oleh pelapor)
// ---------------------------------------------------------------------
router.get(
  '/laporan/baru',
  requireWargaPage,
  asyncHandler(async (req, res) => {
    // Bantuan tampilan opsional ?fasilitas=<ID> (mis. dari tautan "Laporkan Fasilitas Ini"):
    // hanya mengisi awal kolom nama fasilitas, pelapor tetap dapat mengubahnya.
    const rawFasilitas = typeof req.query.fasilitas === 'string' ? req.query.fasilitas.trim() : '';
    let selectedFacility = null;
    if (/^\d+$/.test(rawFasilitas)) {
      const rows = await query(
        'SELECT ID_Fasilitas, Nama_Fasilitas FROM FASILITAS_UMUM WHERE ID_Fasilitas = ? LIMIT 1',
        [Number(rawFasilitas)]
      );
      selectedFacility = rows[0] || null;
    }

    return res.render('warga/laporan-baru', {
      title: 'Buat Laporan Baru — LaporFasum',
      description:
        'Formulir laporan baru fasilitas publik rusak: tulis nama fasilitas, isi deskripsi, unggah foto, dan verifikasi lokasi GPS.',
      bodyClass: 'page-report-form',
      selectedFacility,
      selectedFacilityName: selectedFacility ? selectedFacility.Nama_Fasilitas : '',
    });
  })
);

// ---------------------------------------------------------------------
// Halaman Laporan Saya
// ---------------------------------------------------------------------
router.get(
  '/laporan/saya',
  requireWargaPage,
  asyncHandler(async (req, res) => {
    const user = req.session.warga;
    const reports = await query(
      `SELECT l.ID_Laporan, l.Deskripsi_Kerusakan, l.Foto_Before, l.Jumlah_Upvote, l.Status_Laporan,
              l.Tanggal_Lapor, f.Nama_Fasilitas, f.Kategori_Fasilitas, f.Lokasi_Deskripsi,
              p.Foto_After, p.Catatan_Perbaikan, p.Tanggal_Selesai
         FROM LAPORAN l
         JOIN FASILITAS_UMUM f ON f.ID_Fasilitas = l.ID_Fasilitas
         LEFT JOIN PENANGANAN p ON p.ID_Laporan = l.ID_Laporan
        WHERE l.ID_Masyarakat = ?
        ORDER BY l.Tanggal_Lapor DESC, l.ID_Laporan DESC`,
      [user.id]
    );

    const summary = {
      total: reports.length,
      aktif: reports.filter((r) => ACTIVE_STATUSES.includes(r.Status_Laporan)).length,
      selesai: reports.filter((r) => r.Status_Laporan === 'Selesai').length,
    };

    return res.render('warga/laporan-saya', {
      title: 'Laporan Saya — LaporFasum',
      description: 'Pantau status seluruh laporan fasilitas publik yang pernah Anda kirimkan.',
      bodyClass: 'page-my-reports',
      reports,
      summary,
    });
  })
);

// ---------------------------------------------------------------------
// POST /api/laporan — Kirim Laporan Baru (multipart/form-data)
// ---------------------------------------------------------------------
router.post(
  '/api/laporan',
  requireWargaApi,
  upload.single('foto'),
  asyncHandler(async (req, res) => {
    const file = req.file || null;
    const uploadedPath = file ? file.path : null;
    const rejectUpload = async (status, payload) => {
      await safeUnlink(uploadedPath);
      return res.status(status).json({ success: false, ...payload });
    };

    const user = req.session.warga;
    const deskripsi = cleanString(req.body?.deskripsi);
    const namaFasilitas = normalizeFacilityName(req.body?.nama_fasilitas);

    if (!deskripsi || !file || !namaFasilitas) {
      return rejectUpload(400, { message: 'Maaf, silahkan lengkapi data' });
    }
    if (namaFasilitas.length > FACILITY_NAME_MAX) {
      return rejectUpload(400, {
        message: `Nama fasilitas maksimal ${FACILITY_NAME_MAX} karakter.`,
      });
    }
    if (deskripsi.length > 1000) {
      return rejectUpload(400, { message: 'Deskripsi kerusakan maksimal 1000 karakter.' });
    }

    const latRaw = req.body?.latitude;
    const lngRaw = req.body?.longitude;
    if (
      latRaw === undefined ||
      lngRaw === undefined ||
      String(latRaw).trim() === '' ||
      String(lngRaw).trim() === ''
    ) {
      return rejectUpload(400, {
        message: 'Lokasi GPS belum terbaca. Aktifkan izin lokasi lalu coba lagi.',
        code: 'GPS_REQUIRED',
      });
    }

    const latitude = Number(latRaw);
    const longitude = Number(lngRaw);
    if (!isValidCoordinate(latitude, longitude)) {
      return rejectUpload(400, { message: 'Koordinat GPS tidak valid.', code: 'GPS_INVALID' });
    }

    // Validasi radius Geofencing dengan rumus Haversine (server-side, tidak percaya klaim klien).
    const geo = checkGeofence(latitude, longitude, config.geofence);
    if (!geo.inside) {
      return rejectUpload(422, {
        code: 'OUTSIDE_RADIUS',
        message: 'Anda berada di luar radius lokasi fasilitas',
        data: {
          distance_m: Math.round(geo.distanceMeters),
          radius_m: geo.radiusMeters,
        },
      });
    }

    const pelaporRows = await query(
      'SELECT ID_Masyarakat, Nama_Lengkap, Email FROM MASYARAKAT WHERE ID_Masyarakat = ? LIMIT 1',
      [user.id]
    );
    const pelapor = pelaporRows[0];
    if (!pelapor) {
      return rejectUpload(401, {
        message: 'Akun pelapor tidak ditemukan. Silakan masuk kembali.',
        login_url: '/auth',
      });
    }

    let laporan;
    let facility;
    let facilityCreated = false;
    try {
      const saved = await insertLaporan({
        idMasyarakat: pelapor.ID_Masyarakat,
        namaFasilitas,
        deskripsi,
        fotoPath: publicUploadPath(file.filename),
        latitude,
        longitude,
      });
      laporan = saved.laporan;
      facility = saved.facility;
      facilityCreated = saved.facilityCreated;
    } catch (error) {
      await safeUnlink(uploadedPath);
      throw error;
    }

    // Laporan sudah tersimpan (status Pending). Kirim email konfirmasi via SMTP.
    const email = await sendReportReceivedEmail({ warga: pelapor, laporan, fasilitas: facility });

    req.session.flash = email.sent
      ? {
          type: 'success',
          message: `Laporan ${laporan.ID_Laporan} berhasil dikirim. Email konfirmasi telah dikirim ke ${pelapor.Email}.`,
        }
      : {
          type: 'warning',
          message: `Laporan ${laporan.ID_Laporan} berhasil dikirim dan masuk antrean petugas. Namun email konfirmasi gagal dikirim.`,
        };

    return res.status(201).json({
      success: true,
      message: email.sent
        ? 'Laporan berhasil dikirim. Email konfirmasi telah dikirim ke email Anda.'
        : 'Laporan berhasil dikirim, namun email konfirmasi gagal dikirim.',
      data: {
        id_laporan: laporan.ID_Laporan,
        status: laporan.Status_Laporan,
        jumlah_upvote: Number(laporan.Jumlah_Upvote),
        email_sent: email.sent,
        distance_m: Math.round(geo.distanceMeters),
        id_fasilitas: facility.ID_Fasilitas,
        nama_fasilitas: facility.Nama_Fasilitas,
        kategori_fasilitas: facility.Kategori_Fasilitas,
        fasilitas_baru: facilityCreated,
        redirect: `/app?laporan=${encodeURIComponent(laporan.ID_Laporan)}`,
      },
    });
  })
);

// ---------------------------------------------------------------------
// POST /api/laporan/:id/upvote
// ---------------------------------------------------------------------
router.post(
  '/api/laporan/:id/upvote',
  requireWargaApi,
  asyncHandler(async (req, res) => {
    const id = String(req.params.id || '');
    const userId = req.session.warga.id;

    if (!REPORT_ID_PATTERN.test(id)) {
      return res.status(404).json({ success: false, message: 'Laporan tidak ditemukan.' });
    }

    try {
      const result = await withTransaction(async (conn) => {
        const [reportRows] = await conn.execute(
          'SELECT ID_Laporan, Jumlah_Upvote, Status_Laporan FROM LAPORAN WHERE ID_Laporan = ? FOR UPDATE',
          [id]
        );
        if (!reportRows.length) throw httpError(404, 'Laporan tidak ditemukan.');

        const report = reportRows[0];
        const [existing] = await conn.execute(
          'SELECT ID_Upvote FROM UPVOTE WHERE ID_Laporan = ? AND ID_Masyarakat = ? LIMIT 1',
          [id, userId]
        );
        if (existing.length) {
          const error = httpError(409, 'Anda sudah mendukung laporan ini', 'ALREADY_VOTED');
          error.jumlahUpvote = Number(report.Jumlah_Upvote);
          throw error;
        }

        if (!ACTIVE_STATUSES.includes(report.Status_Laporan)) {
          throw httpError(
            409,
            'Laporan sudah selesai ditangani sehingga tidak dapat didukung lagi.',
            'REPORT_CLOSED'
          );
        }

        await conn.execute('INSERT INTO UPVOTE (ID_Laporan, ID_Masyarakat) VALUES (?, ?)', [id, userId]);
        await conn.execute(
          'UPDATE LAPORAN SET Jumlah_Upvote = Jumlah_Upvote + 1 WHERE ID_Laporan = ?',
          [id]
        );
        const [updatedRows] = await conn.execute(
          'SELECT Jumlah_Upvote FROM LAPORAN WHERE ID_Laporan = ? LIMIT 1',
          [id]
        );
        return { jumlah_upvote: Number(updatedRows[0].Jumlah_Upvote) };
      });

      return res.json({
        success: true,
        message: 'Dukungan Anda berhasil ditambahkan.',
        data: result,
      });
    } catch (error) {
      if (error.code === 'ALREADY_VOTED' || error.code === 'ER_DUP_ENTRY') {
        let jumlah = error.jumlahUpvote;
        if (jumlah === undefined) {
          const rows = await query('SELECT Jumlah_Upvote FROM LAPORAN WHERE ID_Laporan = ? LIMIT 1', [id]);
          jumlah = rows.length ? Number(rows[0].Jumlah_Upvote) : null;
        }
        return res.status(409).json({
          success: false,
          code: 'ALREADY_VOTED',
          message: 'Anda sudah mendukung laporan ini',
          data: { jumlah_upvote: jumlah },
        });
      }
      if (error.status === 404) {
        return res.status(404).json({ success: false, message: error.message });
      }
      if (error.status === 409) {
        return res.status(409).json({ success: false, code: error.code || 'CONFLICT', message: error.message });
      }
      throw error;
    }
  })
);

module.exports = router;
