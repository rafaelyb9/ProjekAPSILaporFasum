'use strict';

const crypto = require('crypto');

function asyncHandler(fn) {
  return function wrapped(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function cleanString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function saveSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((error) => (error ? reject(error) : resolve()));
  });
}

function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => (error ? reject(error) : resolve()));
  });
}

function destroySession(req) {
  return new Promise((resolve, reject) => {
    req.session.destroy((error) => (error ? reject(error) : resolve()));
  });
}

function httpError(status, message, code) {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  return error;
}

const DUMMY_BCRYPT_HASH = '$2b$10$VH7Lz07qTpP9JMANXYJGLO42RD4yI.8hRGHhDlHYSc.W1B/Y8kc2i';

function generateMasyarakatId() {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const random = String(crypto.randomInt(0, 10000000)).padStart(7, '0');
  // 3 + 2 + 2 + 2 + 7 = 16 karakter (sesuai VARCHAR(16))
  return `MSY${yy}${mm}${dd}${random}`;
}

module.exports = {
  asyncHandler,
  cleanString,
  saveSession,
  regenerateSession,
  destroySession,
  httpError,
  DUMMY_BCRYPT_HASH,
  generateMasyarakatId,
};
