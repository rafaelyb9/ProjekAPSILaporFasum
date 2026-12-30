'use strict';

const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const config = require('./config');
const { formatDateTime } = require('./utils/format');

let cachedTransporter = null;
let cachedMode = null;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getTransporter() {
  if (cachedTransporter) return { transporter: cachedTransporter, mode: cachedMode };

  if (config.smtp.host) {
    const options = {
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 15000,
    };
    if (config.smtp.user) {
      options.auth = { user: config.smtp.user, pass: config.smtp.pass };
    }
    if (config.smtp.ignoreTLS) options.ignoreTLS = true;
    if (!config.smtp.rejectUnauthorized) options.tls = { rejectUnauthorized: false };
    cachedTransporter = nodemailer.createTransport(options);
    cachedMode = 'smtp';
  } else {
    // Mode pengembangan: SMTP belum dikonfigurasi. Email ditangkap ke logs/email-outbox.log.
    cachedTransporter = nodemailer.createTransport({ jsonTransport: true });
    cachedMode = 'outbox';
  }
  return { transporter: cachedTransporter, mode: cachedMode };
}

function resetTransporterForTests() {
  cachedTransporter = null;
  cachedMode = null;
}

function emailLayout({ preheader, heading, intro, bodyHtml, ctaLabel, ctaUrl, footerNote }) {
  const safePreheader = escapeHtml(preheader);
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:#eef4f0;font-family:'Segoe UI',Tahoma,Arial,sans-serif;color:#17251f;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${safePreheader}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#eef4f0;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background-color:#ffffff;border-radius:20px;overflow:hidden;border:1px solid #dce8e2;">
          <tr>
            <td style="background-color:#0b3b30;padding:24px 32px;">
              <span style="display:inline-block;width:34px;height:34px;line-height:34px;text-align:center;border-radius:10px;background-color:#1fa383;color:#ffffff;font-weight:800;font-size:17px;vertical-align:middle;">L</span>
              <span style="display:inline-block;vertical-align:middle;margin-left:10px;color:#ffffff;font-size:19px;font-weight:700;letter-spacing:-0.2px;">LaporFasum</span>
              <span style="display:block;margin-top:6px;color:#a9d8c8;font-size:12px;">${escapeHtml(config.geofence.kecamatanName)} &middot; ${escapeHtml(config.geofence.kotaName)}</span>
            </td>
          </tr>
          <tr>
            <td style="padding:34px 32px 10px 32px;">
              <h1 style="margin:0 0 12px 0;font-size:24px;line-height:1.25;color:#0b3b30;">${escapeHtml(heading)}</h1>
              <p style="margin:0 0 22px 0;font-size:15px;line-height:1.65;color:#33473f;">${intro}</p>
              ${bodyHtml}
              ${
                ctaLabel && ctaUrl
                  ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px 0 8px 0;"><tr><td style="border-radius:999px;background-color:#16856a;"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:13px 26px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px;">${escapeHtml(ctaLabel)}</a></td></tr></table>`
                  : ''
              }
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px 28px 32px;">
              <p style="margin:0;padding-top:18px;border-top:1px solid #e3ece7;font-size:12px;line-height:1.6;color:#6b7c74;">${escapeHtml(footerNote || 'Email ini dikirim otomatis oleh sistem LaporFasum. Mohon tidak membalas email ini.')}</p>
            </td>
          </tr>
        </table>
        <p style="margin:16px 0 0 0;font-size:11px;color:#84948d;">&copy; ${new Date().getFullYear()} LaporFasum &middot; Sistem Informasi Pelaporan dan Pemantauan Fasilitas Publik</p>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function detailRows(rows) {
  const cells = rows
    .map(
      ([label, value]) => `<tr>
        <td style="padding:9px 0;font-size:13px;color:#6b7c74;width:38%;vertical-align:top;">${escapeHtml(label)}</td>
        <td style="padding:9px 0;font-size:13px;color:#17251f;font-weight:600;vertical-align:top;">${escapeHtml(value)}</td>
      </tr>`
    )
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f8f5;border:1px solid #e0ebe5;border-radius:14px;padding:10px 18px;margin:0 0 8px 0;">${cells}</table>`;
}

async function deliver({ to, subject, html, text, category }) {
  const { transporter, mode } = getTransporter();
  try {
    const info = await transporter.sendMail({
      from: config.smtp.from,
      to,
      subject,
      html,
      text,
    });

    if (mode === 'outbox') {
      try {
        fs.mkdirSync(path.dirname(config.outboxFile), { recursive: true });
        fs.appendFileSync(
          config.outboxFile,
          `${JSON.stringify({
            timestamp: new Date().toISOString(),
            mode,
            category,
            from: config.smtp.from,
            to,
            subject,
            text,
            messageId: info.messageId,
          })}\n`,
          'utf8'
        );
      } catch (logError) {
        console.error('[email:outbox] Gagal menulis log outbox:', logError.message);
      }
      console.info(`[email:outbox] "${subject}" -> ${to} (SMTP belum dikonfigurasi, lihat logs/email-outbox.log)`);
    } else {
      console.info(`[email:smtp] "${subject}" -> ${to} (${info.messageId || 'terkirim'})`);
    }
    return { sent: true, mode, messageId: info.messageId || null };
  } catch (error) {
    console.error(`[email] Gagal mengirim "${subject}" ke ${to}:`, error.message);
    return { sent: false, mode, error: error.message };
  }
}

async function sendReportReceivedEmail({ warga, laporan, fasilitas }) {
  const subject = `[LaporFasum] Laporan ${laporan.ID_Laporan} diterima - ${fasilitas.Nama_Fasilitas}`;
  const heading = 'Laporan Anda telah kami terima';
  const intro = `Halo <strong>${escapeHtml(warga.Nama_Lengkap)}</strong>, terima kasih telah melapor. Laporan Anda sudah masuk ke antrean prioritas petugas ${escapeHtml(config.geofence.kecamatanName)} dan akan ditinjau berdasarkan dukungan warga.`;
  const bodyHtml = detailRows([
    ['ID Laporan', laporan.ID_Laporan],
    ['Fasilitas', fasilitas.Nama_Fasilitas],
    ['Kategori', fasilitas.Kategori_Fasilitas],
    ['Lokasi', fasilitas.Lokasi_Deskripsi],
    ['Deskripsi kerusakan', laporan.Deskripsi_Kerusakan],
    ['Status saat ini', 'Pending (menunggu tinjauan petugas)'],
    ['Tanggal lapor', formatDateTime(laporan.Tanggal_Lapor)],
  ]);
  const html = emailLayout({
    preheader: `Laporan ${laporan.ID_Laporan} untuk ${fasilitas.Nama_Fasilitas} telah diterima.`,
    heading,
    intro,
    bodyHtml,
    ctaLabel: 'Pantau Laporan Saya',
    ctaUrl: `${config.appUrl}/laporan/saya`,
  });
  const text = [
    'LAPORFASUM - KONFIRMASI PENERIMAAN LAPORAN',
    '',
    `Halo ${warga.Nama_Lengkap},`,
    `Laporan Anda telah kami terima dan masuk ke antrean prioritas petugas ${config.geofence.kecamatanName}.`,
    '',
    `ID Laporan        : ${laporan.ID_Laporan}`,
    `Fasilitas         : ${fasilitas.Nama_Fasilitas} (${fasilitas.Kategori_Fasilitas})`,
    `Lokasi            : ${fasilitas.Lokasi_Deskripsi}`,
    `Deskripsi         : ${laporan.Deskripsi_Kerusakan}`,
    `Status            : Pending`,
    `Tanggal lapor     : ${formatDateTime(laporan.Tanggal_Lapor)}`,
    '',
    `Pantau status laporan Anda: ${config.appUrl}/laporan/saya`,
    '',
    'Email otomatis dari LaporFasum. Mohon tidak membalas email ini.',
  ].join('\n');

  return deliver({ to: warga.Email, subject, html, text, category: 'laporan_diterima' });
}

async function sendReportCompletedEmail({ warga, laporan, fasilitas, penanganan, petugas }) {
  const subject = `[LaporFasum] Laporan ${laporan.ID_Laporan} selesai ditangani`;
  const heading = 'Laporan Anda telah selesai ditangani';
  const intro = `Kabar baik, <strong>${escapeHtml(warga.Nama_Lengkap)}</strong>! Petugas kami telah menyelesaikan perbaikan atas laporan yang Anda kirimkan. Terima kasih atas kontribusi Anda untuk fasilitas publik yang lebih baik.`;
  const bodyHtml =
    detailRows([
      ['ID Laporan', laporan.ID_Laporan],
      ['Fasilitas', fasilitas.Nama_Fasilitas],
      ['Kategori', fasilitas.Kategori_Fasilitas],
      ['Status', 'Selesai'],
      ['Catatan perbaikan', penanganan.Catatan_Perbaikan],
      ['Petugas', petugas.Nama_Petugas],
      ['Tanggal selesai', formatDateTime(penanganan.Tanggal_Selesai)],
    ]) +
    `<p style="margin:18px 0 0 0;font-size:14px;line-height:1.65;color:#33473f;">Perbandingan foto <strong>Before &amp; After</strong> dapat dilihat pada Galeri Transparansi Publik.</p>`;
  const html = emailLayout({
    preheader: `Laporan ${laporan.ID_Laporan} untuk ${fasilitas.Nama_Fasilitas} telah selesai ditangani.`,
    heading,
    intro,
    bodyHtml,
    ctaLabel: 'Lihat di Galeri Publik',
    ctaUrl: `${config.appUrl}/galeri#laporan-${encodeURIComponent(laporan.ID_Laporan)}`,
  });
  const text = [
    'LAPORFASUM - NOTIFIKASI PENYELESAIAN LAPORAN',
    '',
    `Halo ${warga.Nama_Lengkap},`,
    'Laporan Anda telah selesai ditangani. Terima kasih atas kontribusi Anda.',
    '',
    `ID Laporan        : ${laporan.ID_Laporan}`,
    `Fasilitas         : ${fasilitas.Nama_Fasilitas} (${fasilitas.Kategori_Fasilitas})`,
    `Status            : Selesai`,
    `Catatan perbaikan : ${penanganan.Catatan_Perbaikan}`,
    `Petugas           : ${petugas.Nama_Petugas}`,
    `Tanggal selesai   : ${formatDateTime(penanganan.Tanggal_Selesai)}`,
    '',
    `Lihat perbandingan foto Before & After: ${config.appUrl}/galeri#laporan-${encodeURIComponent(laporan.ID_Laporan)}`,
    '',
    'Email otomatis dari LaporFasum. Mohon tidak membalas email ini.',
  ].join('\n');

  return deliver({ to: warga.Email, subject, html, text, category: 'laporan_selesai' });
}

module.exports = {
  sendReportReceivedEmail,
  sendReportCompletedEmail,
  resetTransporterForTests,
  escapeHtml,
};
