'use strict';

const BULAN = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
];

function parseDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const text = String(value).trim();
  // DATETIME MySQL ('YYYY-MM-DD HH:mm:ss') diperlakukan sebagai waktu lokal server.
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!match) {
    const fallback = new Date(text);
    return Number.isNaN(fallback.getTime()) ? null : fallback;
  }
  return new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4] || 0),
    Number(match[5] || 0),
    Number(match[6] || 0)
  );
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatDate(value) {
  const d = parseDate(value);
  if (!d) return '-';
  return `${pad2(d.getDate())} ${BULAN[d.getMonth()]} ${d.getFullYear()}`;
}

function formatDateTime(value) {
  const d = parseDate(value);
  if (!d) return '-';
  return `${pad2(d.getDate())} ${BULAN[d.getMonth()]} ${d.getFullYear()}, ${pad2(d.getHours())}.${pad2(d.getMinutes())}`;
}

function formatNumber(value) {
  const n = Number(value || 0);
  return new Intl.NumberFormat('id-ID').format(Number.isFinite(n) ? n : 0);
}

function excerpt(text, max = 120) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

function roleLabel(role) {
  if (role === 'Admin_Kecamatan') return 'Admin Kecamatan';
  if (role === 'Petugas_Lapangan') return 'Petugas Lapangan';
  return role || 'Petugas';
}

function initial(name) {
  return String(name || '?').trim().charAt(0).toUpperCase() || '?';
}

function uploadUrl(relativePath) {
  if (!relativePath) return '';
  const normalized = String(relativePath).replace(/\\/g, '/').replace(/^\/+/, '');
  return `/${normalized}`;
}

function formatMeters(meters) {
  const n = Number(meters);
  if (!Number.isFinite(n)) return '-';
  if (n < 1000) return `${Math.round(n)} m`;
  return `${(n / 1000).toFixed(2).replace('.', ',')} km`;
}

module.exports = {
  parseDate,
  formatDate,
  formatDateTime,
  formatNumber,
  excerpt,
  roleLabel,
  initial,
  uploadUrl,
  formatMeters,
};
