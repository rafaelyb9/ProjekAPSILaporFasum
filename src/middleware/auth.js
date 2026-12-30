'use strict';

function requireWargaPage(req, res, next) {
  if (!req.session.warga) return res.redirect('/auth');
  return next();
}

function requireWargaApi(req, res, next) {
  if (!req.session.warga) {
    return res.status(401).json({
      success: false,
      code: 'UNAUTHENTICATED',
      message: 'Sesi Anda telah berakhir. Silakan masuk kembali.',
      login_url: '/auth',
    });
  }
  return next();
}

function requirePetugasPage(req, res, next) {
  if (!req.session.petugas) return res.redirect('/petugas/login');
  return next();
}

function requirePetugasApi(req, res, next) {
  if (!req.session.petugas) {
    return res.status(401).json({
      success: false,
      code: 'UNAUTHENTICATED',
      message: 'Sesi petugas telah berakhir. Silakan masuk kembali.',
      login_url: '/petugas/login',
    });
  }
  return next();
}

module.exports = { requireWargaPage, requireWargaApi, requirePetugasPage, requirePetugasApi };
