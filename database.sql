-- =====================================================================
-- LaporFasum - Skema Basis Data MySQL (6 Tabel, ENGINE=InnoDB)
-- Sistem Informasi Pelaporan dan Pemantauan Fasilitas Publik Rusak
-- =====================================================================
-- Catatan:
--   * Semua Foreign Key memakai ON DELETE CASCADE ON UPDATE CASCADE.
--   * Kolom waktu memakai DEFAULT CURRENT_TIMESTAMP.
--   * Password dummy disimpan sebagai hash Bcrypt (bukan plain text).
--   * Akun demo:
--       Admin  : admin@laporfasum.id / Admin123!
--       Warga  : warga@laporfasum.id / Warga123!
-- =====================================================================

CREATE DATABASE IF NOT EXISTS laporfasum
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE laporfasum;

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

DROP TABLE IF EXISTS PENANGANAN;
DROP TABLE IF EXISTS UPVOTE;
DROP TABLE IF EXISTS LAPORAN;
DROP TABLE IF EXISTS PETUGAS;
DROP TABLE IF EXISTS FASILITAS_UMUM;
DROP TABLE IF EXISTS MASYARAKAT;

SET FOREIGN_KEY_CHECKS = 1;

-- ---------------------------------------------------------------------
-- 1. MASYARAKAT
-- ---------------------------------------------------------------------
CREATE TABLE MASYARAKAT (
  ID_Masyarakat   VARCHAR(16)  NOT NULL,
  Nama_Lengkap    VARCHAR(100) NOT NULL,
  Email           VARCHAR(100) NOT NULL,
  Password_Hash   VARCHAR(255) NOT NULL,
  No_HP           VARCHAR(15)  NOT NULL,
  Created_At      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (ID_Masyarakat),
  UNIQUE KEY uq_masyarakat_email (Email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 2. FASILITAS_UMUM
-- ---------------------------------------------------------------------
CREATE TABLE FASILITAS_UMUM (
  ID_Fasilitas       INT          NOT NULL AUTO_INCREMENT,
  Kode_QR            VARCHAR(50)  NOT NULL,
  Nama_Fasilitas     VARCHAR(120) NOT NULL,
  Kategori_Fasilitas VARCHAR(50)  NOT NULL,
  Lokasi_Deskripsi   VARCHAR(255) NOT NULL,
  PRIMARY KEY (ID_Fasilitas),
  UNIQUE KEY uq_fasilitas_kode_qr (Kode_QR),
  KEY idx_fasilitas_kategori (Kategori_Fasilitas)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 3. PETUGAS
-- ---------------------------------------------------------------------
CREATE TABLE PETUGAS (
  ID_Petugas     VARCHAR(15)  NOT NULL,
  Nama_Petugas   VARCHAR(100) NOT NULL,
  Email          VARCHAR(100) NOT NULL,
  Password_Hash  VARCHAR(255) NOT NULL,
  Role           ENUM('Admin_Kecamatan', 'Petugas_Lapangan') NOT NULL DEFAULT 'Petugas_Lapangan',
  PRIMARY KEY (ID_Petugas),
  UNIQUE KEY uq_petugas_email (Email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 4. LAPORAN
-- ---------------------------------------------------------------------
CREATE TABLE LAPORAN (
  ID_Laporan         VARCHAR(20)  NOT NULL,
  ID_Masyarakat      VARCHAR(16)  NOT NULL,
  ID_Fasilitas       INT          NOT NULL,
  Deskripsi_Kerusakan TEXT        NOT NULL,
  Foto_Before        VARCHAR(255) NOT NULL,
  Latitude           DECIMAL(10,8) NOT NULL,
  Longitude          DECIMAL(11,8) NOT NULL,
  Jumlah_Upvote      INT          NOT NULL DEFAULT 0,
  Status_Laporan     ENUM('Pending', 'Diproses', 'Selesai', 'Ditolak') NOT NULL DEFAULT 'Pending',
  Tanggal_Lapor      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (ID_Laporan),
  KEY idx_laporan_masyarakat (ID_Masyarakat),
  KEY idx_laporan_fasilitas (ID_Fasilitas),
  KEY idx_laporan_antrean (Status_Laporan, Jumlah_Upvote),
  CONSTRAINT fk_laporan_masyarakat
    FOREIGN KEY (ID_Masyarakat) REFERENCES MASYARAKAT (ID_Masyarakat)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_laporan_fasilitas
    FOREIGN KEY (ID_Fasilitas) REFERENCES FASILITAS_UMUM (ID_Fasilitas)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 5. UPVOTE
-- ---------------------------------------------------------------------
CREATE TABLE UPVOTE (
  ID_Upvote      INT         NOT NULL AUTO_INCREMENT,
  ID_Laporan     VARCHAR(20) NOT NULL,
  ID_Masyarakat  VARCHAR(16) NOT NULL,
  Waktu_Upvote   DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (ID_Upvote),
  UNIQUE KEY unique_user_upvote (ID_Laporan, ID_Masyarakat),
  KEY idx_upvote_masyarakat (ID_Masyarakat),
  CONSTRAINT fk_upvote_laporan
    FOREIGN KEY (ID_Laporan) REFERENCES LAPORAN (ID_Laporan)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_upvote_masyarakat
    FOREIGN KEY (ID_Masyarakat) REFERENCES MASYARAKAT (ID_Masyarakat)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 6. PENANGANAN
-- ---------------------------------------------------------------------
CREATE TABLE PENANGANAN (
  ID_Penanganan      INT          NOT NULL AUTO_INCREMENT,
  ID_Laporan         VARCHAR(20)  NOT NULL,
  ID_Petugas         VARCHAR(15)  NOT NULL,
  Foto_After         VARCHAR(255) NOT NULL,
  Catatan_Perbaikan  TEXT         NOT NULL,
  Tanggal_Selesai    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (ID_Penanganan),
  UNIQUE KEY uq_penanganan_laporan (ID_Laporan),
  KEY idx_penanganan_petugas (ID_Petugas),
  CONSTRAINT fk_penanganan_laporan
    FOREIGN KEY (ID_Laporan) REFERENCES LAPORAN (ID_Laporan)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_penanganan_petugas
    FOREIGN KEY (ID_Petugas) REFERENCES PETUGAS (ID_Petugas)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =====================================================================
-- DATA DUMMY (1 Admin Kecamatan, 2 Fasilitas dengan Kode_QR, 1 Warga)
-- =====================================================================

-- Password: Admin123! (Bcrypt cost 10)
INSERT INTO PETUGAS (ID_Petugas, Nama_Petugas, Email, Password_Hash, Role) VALUES
  ('PTG-ADM-001', 'Rina Kartika', 'admin@laporfasum.id',
   '$2b$10$VH7Lz07qTpP9JMANXYJGLO42RD4yI.8hRGHhDlHYSc.W1B/Y8kc2i', 'Admin_Kecamatan');

-- Password: Warga123! (Bcrypt cost 10)
INSERT INTO MASYARAKAT (ID_Masyarakat, Nama_Lengkap, Email, Password_Hash, No_HP) VALUES
  ('MSY0000000000001', 'Andi Pratama', 'warga@laporfasum.id',
   '$2b$10$HHljW2r9aAGAJnKoIn55keSjSEbWt0nw5qYQcqG5iBLkou8gJydz.', '081234567890');

INSERT INTO FASILITAS_UMUM (Kode_QR, Nama_Fasilitas, Kategori_Fasilitas, Lokasi_Deskripsi) VALUES
  ('FASUM-KEC-001', 'Lampu Penerangan Jalan Simpang Kartasura', 'Penerangan Jalan',
   'Jl. Raya Solo–Yogyakarta, Simpang Kartasura, Kelurahan Kartasura'),
  ('FASUM-KEC-002', 'Jembatan Penyeberangan Kertonatan', 'Jalan & Jembatan',
   'Jl. Raya Solo–Kartasura, dekat Stasiun Kartasura, Kelurahan Kertonatan');
