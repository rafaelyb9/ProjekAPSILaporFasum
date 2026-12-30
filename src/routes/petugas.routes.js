'use strict';

const express = require('express');
const { query, withTransaction } = require('../db');
const { requirePetugasPage, requirePetugasApi } = require('../middleware/auth');
const { upload } = require('../middleware/upload');
const { asyncHandler, cleanString, httpError } = require('../utils/http');
const { safeUnlink, publicUploadPath } = require('../utils/files');
const { sendReportCompletedEmail } = require('../mailer');
const { buildSiteQr } = require('./public.routes');

const router = express.Router();

const REPORT_ID_PATTERN = /^LAP-\d{8}-\d{3}$/;
const STATUSES = ['Pending', 'Diproses', 'Selesai', 'Ditolak'];

async function loadReportForOfficer(id) {
  const rows = await query(
    `SELECT l.ID_Laporan, l.ID_Masyarakat, l.ID_Fasilitas, l.Deskripsi_Kerusakan, l.Foto_Before,
            l.Latitude, l.Longitude, l.Jumlah_Upvote, l.Status_Laporan, l.Tanggal_Lapor,
            f.Kode_QR, f.Nama_Fasilitas, f.Kategori_Fasilitas, f.Lokasi_Deskripsi,
            m.Nama_Lengkap AS Nama_Pelapor, m.Email AS Email_Pelapor, m.No_HP,
            p.ID_Penanganan, p.Foto_After, p.Catatan_Perbaikan, p.Tanggal_Selesai,
            pt.ID_Petugas AS ID_Petugas_Penanganan, pt.Nama_Petugas AS Nama_Petugas
       FROM LAPORAN l
       JOIN FASILITAS_UMUM f ON f.ID_Fasilitas = l.ID_Fasilitas
       JOIN MASYARAKAT m ON m.ID_Masyarakat = l.ID_Masyarakat
       LEFT JOIN PENANGANAN p ON p.ID_Laporan = l.ID_Laporan
       LEFT JOIN PETUGAS pt ON pt.ID_Petugas = p.ID_Petugas
      WHERE l.ID_Laporan = ?
      LIMIT 1`,
    [id]
  );
  return rows[0] || null;
}

// ---------------------------------------------------------------------
// Dashboard Petugas / Admin Kecamatan
// ---------------------------------------------------------------------
router.get(
  '/petugas/dashboard',
  requirePetugasPage,
  asyncHandler(async (req, res) => {
    const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const status = STATUSES.includes(rawStatus) ? rawStatus : '';
    const rawKategori = typeof req.query.kategori === 'string' ? req.query.kategori.trim() : '';
    const kategori = rawKategori.length <= 50 ? rawKategori : '';

    const statRows = await query(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(Status_Laporan = 'Pending'), 0) AS pending,
              COALESCE(SUM(Status_Laporan = 'Diproses'), 0) AS diproses,
              COALESCE(SUM(Status_Laporan = 'Selesai'), 0) AS selesai,
              COALESCE(SUM(Status_Laporan = 'Ditolak'), 0) AS ditolak
         FROM LAPORAN`
    );
    const s = statRows[0] || {};
    const stats = {
      total: Number(s.total || 0),
      pending: Number(s.pending || 0),
      diproses: Number(s.diproses || 0),
      selesai: Number(s.selesai || 0),
      ditolak: Number(s.ditolak || 0),
    };

    const categories = (
      await query('SELECT DISTINCT Kategori_Fasilitas FROM FASILITAS_UMUM ORDER BY Kategori_Fasilitas ASC')
    ).map((row) => row.Kategori_Fasilitas);

    if (kategori && !categories.includes(kategori)) {
      // Kategori tidak dikenal -> anggap filter kosong.
      return res.redirect('/petugas/dashboard');
    }

    const conditions = [];
    const params = [];
    if (status) {
      conditions.push('l.Status_Laporan = ?');
      params.push(status);
    }
    if (kategori) {
      conditions.push('f.Kategori_Fasilitas = ?');
      params.push(kategori);
    }

    // Antrean otomatis terurut berdasarkan Jumlah_Upvote DESC.
    const reports = await query(
      `SELECT l.ID_Laporan, l.Deskripsi_Kerusakan, l.Foto_Before, l.Jumlah_Upvote, l.Status_Laporan,
              l.Tanggal_Lapor, f.Nama_Fasilitas, f.Kategori_Fasilitas, f.Lokasi_Deskripsi,
              m.Nama_Lengkap
         FROM LAPORAN l
         JOIN FASILITAS_UMUM f ON f.ID_Fasilitas = l.ID_Fasilitas
         JOIN MASYARAKAT m ON m.ID_Masyarakat = l.ID_Masyarakat
        ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
        ORDER BY l.Jumlah_Upvote DESC, l.Tanggal_Lapor ASC, l.ID_Laporan ASC`,
      params
    );

    return res.render('petugas/dashboard', {
      title: 'Dashboard Petugas — LaporFasum',
      description: 'Dashboard petugas untuk memantau dan menindaklanjuti laporan fasilitas publik.',
      bodyClass: 'page-dashboard',
      activeNav: 'dashboard',
      stats,
      reports,
      categories,
      filters: { status, kategori },
      hasFilter: Boolean(status || kategori),
    });
  })
);

// ---------------------------------------------------------------------
// Detail Laporan Petugas
// ---------------------------------------------------------------------
router.get(
  '/petugas/laporan/:id',
  requirePetugasPage,
  asyncHandler(async (req, res, next) => {
    const report = await loadReportForOfficer(String(req.params.id || ''));
    if (!report) {
      return res.status(404).render('errors/404', {
        title: 'Laporan tidak ditemukan — LaporFasum',
        description: 'Laporan yang Anda cari tidak ditemukan.',
        bodyClass: 'page-error',
        message: 'Laporan yang Anda cari tidak ditemukan atau telah dihapus.',
        backUrl: '/petugas/dashboard',
        backLabel: 'Kembali ke Dashboard',
      });
    }
    return res.render('petugas/laporan-detail', {
      title: `${report.ID_Laporan} — Tindak Lanjut — LaporFasum`,
      description: `Tindak lanjut laporan ${report.ID_Laporan} di ${report.Nama_Fasilitas}.`,
      bodyClass: 'page-dashboard page-officer-detail',
      activeNav: 'dashboard',
      report,
    });
  })
);

// ---------------------------------------------------------------------
// Halaman QR Akses Website (untuk dicetak & dibagikan)
// ---------------------------------------------------------------------
router.get(
  '/petugas/qr',
  requirePetugasPage,
  asyncHandler(async (req, res) => {
    const facilities = await query(
      'SELECT ID_Fasilitas, Kode_QR, Nama_Fasilitas, Kategori_Fasilitas, Lokasi_Deskripsi FROM FASILITAS_UMUM ORDER BY ID_Fasilitas ASC'
    );
    const siteQr = await buildSiteQr();
    return res.render('petugas/qr', {
      title: 'QR Akses Website — LaporFasum',
      description: 'Cetak QR code untuk membuka halaman web LaporFasum.',
      bodyClass: 'page-dashboard page-qr',
      activeNav: 'qr',
      siteQr,
      facilities,
    });
  })
);

// ---------------------------------------------------------------------
// POST /api/petugas/laporan/:id/proses — Pending -> Diproses
// ---------------------------------------------------------------------
router.post(
  '/api/petugas/laporan/:id/proses',
  requirePetugasApi,
  asyncHandler(async (req, res) => {
    const id = String(req.params.id || '');
    if (!REPORT_ID_PATTERN.test(id)) {
      return res.status(404).json({ success: false, message: 'Laporan tidak ditemukan.' });
    }

    try {
      await withTransaction(async (conn) => {
        const [rows] = await conn.execute(
          'SELECT Status_Laporan FROM LAPORAN WHERE ID_Laporan = ? FOR UPDATE',
          [id]
        );
        if (!rows.length) throw httpError(404, 'Laporan tidak ditemukan.');
        const status = rows[0].Status_Laporan;
        if (status === 'Diproses') throw httpError(409, 'Laporan sudah berstatus Diproses.');
        if (status !== 'Pending') {
          throw httpError(409, 'Hanya laporan berstatus Pending yang dapat diubah menjadi Diproses.');
        }
        await conn.execute("UPDATE LAPORAN SET Status_Laporan = 'Diproses' WHERE ID_Laporan = ?", [id]);
      });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ success: false, message: error.message });
      throw error;
    }

    req.session.flash = {
      type: 'success',
      message: `Status laporan ${id} diubah menjadi Diproses. Petugas dapat mulai bekerja di lapangan.`,
    };
    return res.json({
      success: true,
      message: 'Status laporan diubah menjadi Diproses.',
      data: { id_laporan: id, status: 'Diproses', redirect: `/petugas/laporan/${encodeURIComponent(id)}` },
    });
  })
);

// ---------------------------------------------------------------------
// POST /api/petugas/laporan/:id/selesai — Diproses -> Selesai + PENANGANAN
// ---------------------------------------------------------------------
router.post(
  '/api/petugas/laporan/:id/selesai',
  requirePetugasApi,
  upload.single('foto_after'),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id || '');
    const file = req.file || null;
    const uploadedPath = file ? file.path : null;
    const rejectUpload = async (status, payload) => {
      await safeUnlink(uploadedPath);
      return res.status(status).json({ success: false, ...payload });
    };

    if (!REPORT_ID_PATTERN.test(id)) {
      return rejectUpload(404, { message: 'Laporan tidak ditemukan.' });
    }

    const catatan = cleanString(req.body?.catatan);
    if (!catatan || !file) {
      return rejectUpload(400, { message: 'Maaf, silahkan lengkapi data' });
    }
    if (catatan.length > 1000) {
      return rejectUpload(400, { message: 'Catatan perbaikan maksimal 1000 karakter.' });
    }

    const petugas = req.session.petugas;
    let completion;
    try {
      completion = await withTransaction(async (conn) => {
        const [rows] = await conn.execute(
          `SELECT l.ID_Laporan, l.Status_Laporan, l.ID_Masyarakat, l.ID_Fasilitas, l.Deskripsi_Kerusakan,
                  l.Tanggal_Lapor, m.Nama_Lengkap AS Nama_Pelapor, m.Email AS Email_Pelapor,
                  f.Nama_Fasilitas, f.Kategori_Fasilitas, f.Lokasi_Deskripsi
             FROM LAPORAN l
             JOIN MASYARAKAT m ON m.ID_Masyarakat = l.ID_Masyarakat
             JOIN FASILITAS_UMUM f ON f.ID_Fasilitas = l.ID_Fasilitas
            WHERE l.ID_Laporan = ?
            FOR UPDATE`,
          [id]
        );
        if (!rows.length) throw httpError(404, 'Laporan tidak ditemukan.');
        const laporan = rows[0];

        if (laporan.Status_Laporan === 'Pending') {
          throw httpError(409, 'Ubah status laporan menjadi Diproses terlebih dahulu sebelum menyelesaikannya.');
        }
        if (laporan.Status_Laporan !== 'Diproses') {
          throw httpError(409, 'Hanya laporan berstatus Diproses yang dapat diselesaikan.');
        }

        const [existing] = await conn.execute(
          'SELECT ID_Penanganan FROM PENANGANAN WHERE ID_Laporan = ? LIMIT 1',
          [id]
        );
        if (existing.length) throw httpError(409, 'Laporan ini sudah memiliki data penanganan.');

        const fotoAfterPath = publicUploadPath(file.filename);
        await conn.execute(
          `INSERT INTO PENANGANAN (ID_Laporan, ID_Petugas, Foto_After, Catatan_Perbaikan, Tanggal_Selesai)
           VALUES (?, ?, ?, ?, NOW())`,
          [id, petugas.id, fotoAfterPath, catatan]
        );
        await conn.execute("UPDATE LAPORAN SET Status_Laporan = 'Selesai' WHERE ID_Laporan = ?", [id]);

        const [handlingRows] = await conn.execute(
          'SELECT ID_Penanganan, ID_Laporan, ID_Petugas, Foto_After, Catatan_Perbaikan, Tanggal_Selesai FROM PENANGANAN WHERE ID_Laporan = ? LIMIT 1',
          [id]
        );
        const [petugasRows] = await conn.execute(
          'SELECT ID_Petugas, Nama_Petugas FROM PETUGAS WHERE ID_Petugas = ? LIMIT 1',
          [petugas.id]
        );

        return {
          laporan: {
            ID_Laporan: laporan.ID_Laporan,
            Deskripsi_Kerusakan: laporan.Deskripsi_Kerusakan,
            Tanggal_Lapor: laporan.Tanggal_Lapor,
          },
          fasilitas: {
            Nama_Fasilitas: laporan.Nama_Fasilitas,
            Kategori_Fasilitas: laporan.Kategori_Fasilitas,
            Lokasi_Deskripsi: laporan.Lokasi_Deskripsi,
          },
          pelapor: {
            Nama_Lengkap: laporan.Nama_Pelapor,
            Email: laporan.Email_Pelapor,
          },
          penanganan: handlingRows[0],
          petugas: petugasRows[0] || { ID_Petugas: petugas.id, Nama_Petugas: petugas.nama },
        };
      });
    } catch (error) {
      await safeUnlink(uploadedPath);
      if (error.status) return res.status(error.status).json({ success: false, message: error.message });
      throw error;
    }

    // Transaksi selesai: status 'Selesai' + PENANGANAN tersimpan. Kirim email notifikasi.
    const email = await sendReportCompletedEmail({
      warga: completion.pelapor,
      laporan: completion.laporan,
      fasilitas: completion.fasilitas,
      penanganan: completion.penanganan,
      petugas: completion.petugas,
    });

    req.session.flash = email.sent
      ? {
          type: 'success',
          message: `Laporan ${id} selesai ditangani. Email notifikasi telah dikirim ke ${completion.pelapor.Email} dan laporan tampil di Galeri Publik.`,
        }
      : {
          type: 'warning',
          message: `Laporan ${id} selesai ditangani dan tampil di Galeri Publik. Namun email notifikasi ke pelapor gagal dikirim.`,
        };

    return res.json({
      success: true,
      message: email.sent
        ? 'Laporan selesai ditangani dan email notifikasi telah dikirim ke pelapor.'
        : 'Laporan selesai ditangani, namun email notifikasi gagal dikirim.',
      data: {
        id_laporan: id,
        status: 'Selesai',
        email_sent: email.sent,
        redirect: `/petugas/laporan/${encodeURIComponent(id)}?selesai=1`,
      },
    });
  })
);

// ---------------------------------------------------------------------
// POST /api/petugas/laporan/:id/tolak — Pending -> Ditolak
// ---------------------------------------------------------------------
router.post(
  '/api/petugas/laporan/:id/tolak',
  requirePetugasApi,
  asyncHandler(async (req, res) => {
    const id = String(req.params.id || '');
    if (!REPORT_ID_PATTERN.test(id)) {
      return res.status(404).json({ success: false, message: 'Laporan tidak ditemukan.' });
    }

    try {
      await withTransaction(async (conn) => {
        const [rows] = await conn.execute(
          'SELECT Status_Laporan FROM LAPORAN WHERE ID_Laporan = ? FOR UPDATE',
          [id]
        );
        if (!rows.length) throw httpError(404, 'Laporan tidak ditemukan.');
        if (rows[0].Status_Laporan !== 'Pending') {
          throw httpError(409, 'Hanya laporan berstatus Pending yang dapat ditolak.');
        }
        await conn.execute("UPDATE LAPORAN SET Status_Laporan = 'Ditolak' WHERE ID_Laporan = ?", [id]);
      });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ success: false, message: error.message });
      throw error;
    }

    req.session.flash = {
      type: 'info',
      message: `Laporan ${id} ditolak. Laporan tidak akan diproses lebih lanjut.`,
    };
    return res.json({
      success: true,
      message: 'Laporan ditolak.',
      data: { id_laporan: id, status: 'Ditolak', redirect: `/petugas/laporan/${encodeURIComponent(id)}` },
    });
  })
);

module.exports = router;
