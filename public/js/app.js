/* LaporFasum — halaman utama warga (history-first): upvote + cek posisi GPS */
(function () {
  'use strict';

  const LF = window.LaporFasum;
  if (!LF) return;

  const VOTED_LABEL = 'Sudah Didukung';
  const VOTED_HINT = 'Anda sudah mendukung laporan ini';
  const OFFLINE_MESSAGE = 'Tidak dapat terhubung ke server. Periksa koneksi Anda lalu coba lagi.';

  function updateCounts(id, count) {
    if (count === undefined || count === null || !Number.isFinite(Number(count))) return;
    document.querySelectorAll('[data-upvote-count="' + id + '"]').forEach(function (el) {
      el.textContent = String(Number(count));
    });
  }

  function markVoted(btn, hintEl) {
    btn.classList.add('is-voted');
    btn.classList.remove('is-loading');
    btn.disabled = true;
    const label = btn.querySelector('[data-upvote-label]');
    if (label) label.textContent = VOTED_LABEL;
    if (hintEl) {
      hintEl.textContent = VOTED_HINT;
      hintEl.classList.add('upvote-hint--voted');
    }
  }

  /* ------------------------------------------------------------------
     Upvote laporan aktif
     ------------------------------------------------------------------ */
  function initUpvote() {
    document.querySelectorAll('[data-upvote-btn]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        if (btn.disabled || btn.classList.contains('is-loading')) return;
        const id = btn.dataset.laporanId;
        if (!id) return;

        const foot = btn.closest('.report-card-foot') || btn.parentElement;
        const hintEl = foot ? foot.querySelector('[data-upvote-hint]') : null;

        btn.classList.add('is-loading');
        btn.disabled = true;

        try {
          const result = await LF.api('/api/laporan/' + encodeURIComponent(id) + '/upvote', {
            method: 'POST',
          });

          if (result.ok && result.data && result.data.success) {
            const data = result.data.data || {};
            updateCounts(id, data.jumlah_upvote);
            markVoted(btn, hintEl);
            LF.toast(result.data.message || 'Dukungan Anda berhasil ditambahkan.', 'success');
            return;
          }

          const payload = result.data || {};
          const message = payload.message || 'Gagal menambahkan dukungan. Coba lagi.';

          if (result.status === 409 && payload.code === 'ALREADY_VOTED') {
            // Sudah pernah mendukung (mis. dari tab/perangkat lain): sinkronkan tampilan.
            if (payload.data && payload.data.jumlah_upvote !== null) {
              updateCounts(id, payload.data.jumlah_upvote);
            }
            markVoted(btn, hintEl);
            LF.toast(message, 'error');
            return;
          }

          if (result.status === 409 && payload.code === 'REPORT_CLOSED') {
            // Laporan sudah selesai/ditolak: tidak bisa didukung lagi.
            btn.classList.remove('is-loading');
            btn.disabled = true;
            if (hintEl) {
              hintEl.textContent = 'Laporan sudah tidak aktif';
              hintEl.classList.remove('upvote-hint--voted');
            }
            LF.toast(message, 'error');
            return;
          }

          // Kesalahan lain (404, 500, CSRF, dsb.): pulihkan tombol agar bisa dicoba lagi.
          btn.classList.remove('is-loading');
          btn.disabled = false;
          LF.toast(message, 'error');
        } catch (error) {
          if (error && error.handled) return;
          btn.classList.remove('is-loading');
          btn.disabled = false;
          LF.toast((error && error.message) || OFFLINE_MESSAGE, 'error');
        }
      });
    });
  }

  /* ------------------------------------------------------------------
     Cek posisi saya (peta mini banner)
     ------------------------------------------------------------------ */
  function geoErrorMessage(error) {
    const code = error && typeof error.code === 'number' ? error.code : 0;
    if (code === 1) {
      return 'Izin lokasi ditolak. Aktifkan izin lokasi di pengaturan browser lalu coba lagi.';
    }
    if (code === 2) {
      return 'Lokasi tidak tersedia. Pastikan GPS/Layanan Lokasi perangkat aktif.';
    }
    if (code === 3) {
      return 'Waktu membaca lokasi habis. Coba lagi di area terbuka.';
    }
    return 'Lokasi GPS tidak dapat dibaca pada perangkat ini.';
  }

  function initGeoCheck() {
    document.querySelectorAll('[data-geo-check]').forEach(function (btn) {
      const card = btn.closest('.banner-map-card') || btn.closest('.map-card-foot');
      const mapEl = card ? card.querySelector('[data-mini-map]') : document.querySelector('[data-mini-map]');
      const statusEl = card ? card.querySelector('[data-geo-inline-status]') : null;
      if (!mapEl) return;

      const centerLat = parseFloat(mapEl.dataset.centerLat);
      const centerLng = parseFloat(mapEl.dataset.centerLng);
      const radius = parseFloat(mapEl.dataset.radius) || 1000;
      const originalLabel = btn.innerHTML;
      let busy = false;

      function setStatus(text, kind) {
        if (!statusEl) return;
        statusEl.textContent = text;
        statusEl.classList.remove('is-inside', 'is-outside');
        if (kind === 'inside' || kind === 'outside') statusEl.classList.add('is-' + kind);
      }

      btn.addEventListener('click', function () {
        if (busy) return;
        if (!('geolocation' in navigator)) {
          setStatus('Browser ini tidak mendukung pembacaan lokasi GPS.', null);
          LF.toast('Browser ini tidak mendukung pembacaan lokasi GPS.', 'error');
          return;
        }

        busy = true;
        btn.disabled = true;
        btn.textContent = 'Membaca lokasi...';
        setStatus('Membaca posisi GPS Anda...', null);

        navigator.geolocation.getCurrentPosition(
          function (position) {
            busy = false;
            btn.disabled = false;
            btn.innerHTML = originalLabel;

            const userLat = position.coords.latitude;
            const userLng = position.coords.longitude;
            const distance = LF.haversine(userLat, userLng, centerLat, centerLng);
            const inside = distance <= radius;

            LF.renderMiniMap(mapEl, { userLat: userLat, userLng: userLng });
            setStatus(
              (inside
                ? 'Anda berada di dalam radius layanan'
                : 'Anda berada di luar radius layanan') +
                ' (' +
                LF.formatMeters(distance) +
                ' dari pusat kecamatan)',
              inside ? 'inside' : 'outside'
            );
            LF.toast(
              inside
                ? 'Lokasi Anda terverifikasi di dalam radius layanan.'
                : 'Anda berada di luar radius lokasi fasilitas',
              inside ? 'success' : 'error'
            );
          },
          function (error) {
            busy = false;
            btn.disabled = false;
            btn.innerHTML = originalLabel;
            const message = geoErrorMessage(error);
            setStatus(message, null);
            LF.toast(message, 'error');
          },
          { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
        );
      });
    });
  }

  function init() {
    initUpvote();
    initGeoCheck();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
