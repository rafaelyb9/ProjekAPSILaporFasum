'use strict';

const crypto = require('crypto');

function ensureCsrfToken(req, res, next) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }
  res.locals.csrfToken = req.session.csrfToken;
  next();
}

function verifyCsrfToken(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  const provided = req.get('x-csrf-token') || (req.body && req.body._csrf) || '';
  const expected = req.session.csrfToken || '';

  const valid =
    typeof provided === 'string' &&
    expected.length > 0 &&
    provided.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));

  if (!valid) {
    return res.status(403).json({
      success: false,
      code: 'CSRF_INVALID',
      message: 'Sesi keamanan tidak valid. Muat ulang halaman lalu coba lagi.',
    });
  }
  return next();
}

module.exports = { ensureCsrfToken, verifyCsrfToken };
