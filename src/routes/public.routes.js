'use strict';

const express = require('express');
const QRCode = require('qrcode');
const config = require('../config');
const { query } = require('../db');
const { asyncHandler } = require('../utils/http');

const router = express.Router();

/**
 * QR tunggal untuk membuka halaman web LaporFasum.
 * QR hanya mengarah ke beranda ({APP_URL}/), bukan mengunci fasilitas tertentu.
 */
async function buildSiteQr() {
  const url = `${config.appUrl}/`;
  const qrDataUrl = await QRCode.toDataURL(url, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 360,
    color: { dark: '#0b3b30', light: '#ffffff' },
  });
  return { url, qrDataUrl };
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    // Warga yang sudah login langsung diarahkan ke halaman utama.
    if (req.session.warga) return res.redirect('/app');

    const facilities = await query(
      'SELECT ID_Fasilitas, Kode_QR, Nama_Fasilitas, Kategori_Fasilitas, Lokasi_Deskripsi FROM FASILITAS_UMUM ORDER BY ID_Fasilitas ASC'
    );
    const siteQr = await buildSiteQr();
    const completedRows = await query(
      "SELECT COUNT(*) AS total FROM LAPORAN WHERE Status_Laporan = 'Selesai'"
    );

    return res.render('landing', {
      title: 'LaporFasum — Laporkan Fasilitas Publik Rusak di Kecamatan Anda',
      description:
        'LaporFasum adalah sistem informasi pelaporan dan pemantauan fasilitas publik rusak berbasis web. Pindai QR untuk membuka halaman LaporFasum, masuk, lalu laporkan atau dukung laporan dan pantau perbaikannya secara transparan.',
      bodyClass: 'page-landing',
      facilities,
      siteQr,
      completedCount: Number(completedRows[0]?.total || 0),
    });
  })
);

router.get(
  '/galeri',
  asyncHandler(async (req, res) => {
    const items = await query(
      `SELECT l.ID_Laporan, l.Deskripsi_Kerusakan, l.Foto_Before, l.Tanggal_Lapor, l.Jumlah_Upvote,
              f.Nama_Fasilitas, f.Kategori_Fasilitas, f.Lokasi_Deskripsi,
              p.Foto_After, p.Catatan_Perbaikan, p.Tanggal_Selesai,
              pt.Nama_Petugas
         FROM LAPORAN l
         JOIN FASILITAS_UMUM f ON f.ID_Fasilitas = l.ID_Fasilitas
         JOIN PENANGANAN p ON p.ID_Laporan = l.ID_Laporan
         JOIN PETUGAS pt ON pt.ID_Petugas = p.ID_Petugas
        WHERE l.Status_Laporan = 'Selesai'
        ORDER BY p.Tanggal_Selesai DESC, l.ID_Laporan DESC`
    );

    return res.render('galeri', {
      title: 'Galeri Transparansi Publik — LaporFasum',
      description:
        'Lihat perbandingan foto Before & After serta catatan perbaikan fasilitas publik yang telah ditangani petugas kecamatan.',
      bodyClass: 'page-galeri',
      items,
    });
  })
);

module.exports = router;
module.exports.buildSiteQr = buildSiteQr;
