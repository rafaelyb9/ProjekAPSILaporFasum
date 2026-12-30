'use strict';

const fs = require('fs/promises');
const path = require('path');

async function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    await fs.unlink(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('[file] Gagal menghapus berkas:', error.message);
    }
  }
}

function publicUploadPath(filename) {
  return `uploads/laporan/${filename}`;
}

function absoluteUploadPath(relativePath, rootDir) {
  if (!relativePath) return null;
  const normalized = String(relativePath).replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(rootDir, 'public', normalized);
  const uploadsRoot = path.resolve(rootDir, 'public', 'uploads');
  if (!resolved.startsWith(uploadsRoot + path.sep)) return null;
  return resolved;
}

module.exports = { safeUnlink, publicUploadPath, absoluteUploadPath };
