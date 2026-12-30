/* LaporFasum — form Buat Laporan Baru: verifikasi GPS (Haversine) + unggah foto */
(function () {
  'use strict';

  const LF = window.LaporFasum;
  if (!LF) return;

  const MAX_BYTES = 5 * 1024 * 1024;
  const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  const EMPTY_MESSAGE = 'Maaf, silahkan lengkapi data';
  const OUTSIDE_MESSAGE = 'Anda berada di luar radius lokasi fasilitas';
  const DEFAULT_HINT = 'Tombol aktif setelah lokasi GPS terverifikasi berada di dalam radius layanan.';
  const OFFLINE_MESSAGE = 'Tidak dapat terhubung ke server. Periksa koneksi Anda lalu coba lagi.';

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / (1024 * 1024)).toFixed(1).replace('.', ',') + ' MB';
  }

  function geoErrorMessage(error) {
    const code = error && typeof error.code === 'number' ? error.code : 0;
    if (code === 1) {
      return 'Izin lokasi ditolak. Aktifkan izin lokasi untuk situs ini di pengaturan browser, lalu tekan "Baca Ulang".';
    }
    if (code === 2) {
      return 'Lokasi tidak tersedia. Pastikan GPS / Layanan Lokasi perangkat aktif, lalu tekan "Baca Ulang".';
    }
    if (code === 3) {
      return 'Waktu membaca lokasi habis. Coba lagi di area terbuka atau tekan "Baca Ulang".';
    }
    return 'Lokasi GPS tidak dapat dibaca pada perangkat ini.';
  }

  function validateImageFile(file) {
    if (!file) return EMPTY_MESSAGE;
    if (!ALLOWED_TYPES.includes(file.type)) return 'Format foto harus JPG, PNG, atau WEBP.';
    if (file.size > MAX_BYTES) return 'Ukuran foto maksimal 5 MB.';
    if (file.size === 0) return 'Berkas foto kosong atau rusak. Pilih foto lain.';
    return null;
  }

  function init() {
    const form = document.querySelector('[data-report-form]');
    if (!form) return;

    const gpsCard = document.querySelector('[data-gps-card]');
    const miniMap = (gpsCard && gpsCard.querySelector('[data-mini-map]')) || document.querySelector('[data-mini-map]');

    const geo = {
      title: gpsCard ? gpsCard.querySelector('[data-geo-title]') : null,
      detail: gpsCard ? gpsCard.querySelector('[data-geo-detail]') : null,
      symbol: gpsCard ? gpsCard.querySelector('[data-geo-symbol]') : null,
      alert: gpsCard ? gpsCard.querySelector('[data-geo-alert]') : null,
      lat: gpsCard ? gpsCard.querySelector('[data-geo-lat]') : null,
      lng: gpsCard ? gpsCard.querySelector('[data-geo-lng]') : null,
      distance: gpsCard ? gpsCard.querySelector('[data-geo-distance]') : null,
      retry: gpsCard ? gpsCard.querySelector('[data-geo-retry]') : null,
    };

    const submitBtn = form.querySelector('[data-report-submit]');
    const submitLabel = form.querySelector('[data-report-submit-label]');
    const submitHint = form.querySelector('[data-submit-hint]');
    const formAlert = form.querySelector('[data-form-alert]');
    const descInput = form.querySelector('[data-desc-input]');
    const descCount = form.querySelector('[data-desc-count]');
    const facilityInput = form.querySelector('[data-facility-input]');

    const zone = form.querySelector('[data-upload-zone]');
    const fileInput = form.querySelector('[data-foto-input]');
    const emptyEl = form.querySelector('[data-upload-empty]');
    const previewEl = form.querySelector('[data-upload-preview]');
    const previewImg = form.querySelector('[data-upload-image]');
    const fileNameEl = form.querySelector('[data-upload-filename]');
    const fileSizeEl = form.querySelector('[data-upload-filesize]');
    const removeBtn = form.querySelector('[data-upload-remove]');

    const centerLat = parseFloat(form.dataset.centerLat);
    const centerLng = parseFloat(form.dataset.centerLng);
    const radius = parseFloat(form.dataset.radius) || 1000;

    let position = null; // { lat, lng, distance, inside }
    let state = 'loading'; // loading | inside | outside | error
    let selectedFile = null;
    let objectUrl = null;
    let submitting = false;
    let reading = false;
    const submitDefaultLabel = submitLabel ? submitLabel.textContent : 'Kirim Laporan';

    /* ---------------------------- Alert form ---------------------------- */
    function showFormAlert(message) {
      if (!formAlert) {
        LF.toast(message, 'error');
        return;
      }
      formAlert.textContent = message;
      formAlert.hidden = false;
    }

    function hideFormAlert() {
      if (!formAlert) return;
      formAlert.hidden = true;
      formAlert.textContent = '';
    }

    /* --------------------------- Status tombol -------------------------- */
    function updateSubmitState() {
      if (!submitBtn) return;
      const canSubmit = !submitting && state === 'inside' && position && position.inside;
      submitBtn.disabled = !canSubmit;
      if (submitLabel) {
        submitLabel.textContent = submitting
          ? submitLabel.dataset.loadingLabel || 'Mengirim Laporan...'
          : submitDefaultLabel;
      }
      if (submitHint) submitHint.textContent = DEFAULT_HINT;
    }

    /* --------------------------- Render status GPS ---------------------- */
    function setGeoAlert(message) {
      if (!geo.alert) return;
      if (message) {
        geo.alert.textContent = message;
        geo.alert.hidden = false;
      } else {
        geo.alert.hidden = true;
        geo.alert.textContent = '';
      }
    }

    function renderState(nextState, data) {
      state = nextState;
      if (gpsCard) gpsCard.dataset.state = nextState;

      const p = data && data.position ? data.position : null;
      const dist = data && Number.isFinite(data.distance) ? data.distance : p ? p.distance : null;

      if (nextState === 'loading') {
        if (geo.symbol) geo.symbol.textContent = '…';
        if (geo.title) geo.title.textContent = 'Membaca lokasi GPS...';
        if (geo.detail) geo.detail.textContent = 'Izinkan akses lokasi bila browser meminta, lalu tunggu beberapa saat.';
        setGeoAlert('');
        if (geo.lat) geo.lat.textContent = '—';
        if (geo.lng) geo.lng.textContent = '—';
        if (geo.distance) geo.distance.textContent = '—';
      } else if (nextState === 'inside' && p) {
        if (geo.symbol) geo.symbol.textContent = '✓';
        if (geo.title) geo.title.textContent = 'Anda berada di dalam radius layanan';
        if (geo.detail) {
          geo.detail.textContent =
            'Jarak Anda ' + LF.formatMeters(dist) + ' dari pusat layanan (radius ' + LF.formatMeters(radius) +
            '). Lokasi terverifikasi, laporan siap dikirim.';
        }
        setGeoAlert('');
        if (geo.lat) geo.lat.textContent = p.lat.toFixed(6);
        if (geo.lng) geo.lng.textContent = p.lng.toFixed(6);
        if (geo.distance) geo.distance.textContent = LF.formatMeters(dist);
      } else if (nextState === 'outside' && p) {
        if (geo.symbol) geo.symbol.textContent = '!';
        if (geo.title) geo.title.textContent = 'Anda berada di luar radius layanan';
        if (geo.detail) {
          geo.detail.textContent =
            'Jarak Anda ' + LF.formatMeters(dist) + ' dari pusat layanan, melebihi radius layanan ' +
            LF.formatMeters(radius) + '. Mendekatlah ke lokasi fasilitas lalu tekan "Baca Ulang".';
        }
        setGeoAlert(OUTSIDE_MESSAGE);
        if (geo.lat) geo.lat.textContent = p.lat.toFixed(6);
        if (geo.lng) geo.lng.textContent = p.lng.toFixed(6);
        if (geo.distance) geo.distance.textContent = LF.formatMeters(dist);
      } else {
        // error
        if (geo.symbol) geo.symbol.textContent = '!';
        if (geo.title) geo.title.textContent = 'Lokasi GPS tidak dapat dibaca';
        if (geo.detail) {
          geo.detail.textContent =
            (data && data.message) || 'Izinkan akses lokasi lalu tekan "Baca Ulang" untuk mencoba lagi.';
        }
        setGeoAlert('');
        if (geo.lat) geo.lat.textContent = '—';
        if (geo.lng) geo.lng.textContent = '—';
        if (geo.distance) geo.distance.textContent = '—';
      }

      // Peta mini: tampilkan titik pengguna hanya bila koordinat tersedia.
      if (miniMap) {
        if (p) LF.renderMiniMap(miniMap, { userLat: p.lat, userLng: p.lng });
        else LF.renderMiniMap(miniMap);
      }

      updateSubmitState();
    }

    /* --------------------------- Pembacaan GPS -------------------------- */
    function readPosition() {
      if (reading) return;
      reading = true;
      position = null;
      if (geo.retry) geo.retry.disabled = true;
      renderState('loading');

      if (!('geolocation' in navigator)) {
        reading = false;
        if (geo.retry) geo.retry.disabled = false;
        renderState('error', {
          message: 'Browser ini tidak mendukung Geolocation. Gunakan browser modern (Chrome, Firefox, Edge, Safari).',
        });
        return;
      }

      navigator.geolocation.getCurrentPosition(
        function (pos) {
          reading = false;
          if (geo.retry) geo.retry.disabled = false;
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          const distance = LF.haversine(lat, lng, centerLat, centerLng);
          const inside = Number.isFinite(distance) && distance <= radius;
          position = { lat: lat, lng: lng, distance: distance, inside: inside };
          renderState(inside ? 'inside' : 'outside', { position: position, distance: distance });
          if (inside) LF.toast('Lokasi terverifikasi di dalam radius layanan.', 'success');
          else LF.toast(OUTSIDE_MESSAGE, 'error');
        },
        function (error) {
          reading = false;
          if (geo.retry) geo.retry.disabled = false;
          position = null;
          renderState('error', { message: geoErrorMessage(error) });
          LF.toast(geoErrorMessage(error), 'error');
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      );
    }

    if (geo.retry) {
      geo.retry.addEventListener('click', function () {
        hideFormAlert();
        readPosition();
      });
    }

    /* ------------------- Nama fasilitas (teks bebas) -------------------- */
    function normalizeFacilityName() {
      return facilityInput ? facilityInput.value.replace(/\s+/g, ' ').trim() : '';
    }

    if (facilityInput) {
      facilityInput.addEventListener('input', function () {
        facilityInput.classList.remove('is-invalid');
        hideFormAlert();
      });
    }

    /* ------------------------- Deskripsi: counter ----------------------- */
    function updateDescCount() {
      if (descInput && descCount) descCount.textContent = String(descInput.value.length);
    }
    if (descInput) {
      descInput.addEventListener('input', function () {
        updateDescCount();
        descInput.classList.remove('is-invalid');
      });
    }
    updateDescCount();

    /* --------------------------- Unggah foto ---------------------------- */
    function clearPreview() {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
      if (previewImg) previewImg.removeAttribute('src');
    }

    function resetFile() {
      selectedFile = null;
      clearPreview();
      if (fileInput) fileInput.value = '';
      if (previewEl) previewEl.hidden = true;
      if (emptyEl) emptyEl.hidden = false;
    }

    function applyFile(file) {
      const error = validateImageFile(file);
      if (error) {
        resetFile();
        showFormAlert(error);
        LF.toast(error, 'error');
        return false;
      }
      selectedFile = file;
      hideFormAlert();
      clearPreview();
      objectUrl = URL.createObjectURL(file);
      if (previewImg) {
        previewImg.src = objectUrl;
        previewImg.alt = 'Pratinjau foto kerusakan: ' + file.name;
      }
      if (fileNameEl) fileNameEl.textContent = file.name;
      if (fileSizeEl) fileSizeEl.textContent = formatBytes(file.size) + ' · ' + (file.type.split('/')[1] || '').toUpperCase();
      if (emptyEl) emptyEl.hidden = true;
      if (previewEl) previewEl.hidden = false;
      return true;
    }

    if (fileInput) {
      fileInput.addEventListener('change', function () {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        if (!applyFile(file)) fileInput.value = '';
      });
    }

    if (removeBtn) {
      removeBtn.addEventListener('click', function () {
        if (fileInput) fileInput.click();
      });
    }

    if (zone) {
      ['dragenter', 'dragover'].forEach(function (type) {
        zone.addEventListener(type, function (event) {
          event.preventDefault();
          zone.classList.add('is-dragover');
        });
      });
      ['dragleave', 'dragend'].forEach(function (type) {
        zone.addEventListener(type, function () {
          zone.classList.remove('is-dragover');
        });
      });
      zone.addEventListener('drop', function (event) {
        event.preventDefault();
        zone.classList.remove('is-dragover');
        const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
        if (!file) return;
        applyFile(file);
      });
    }

    /* ----------------------------- Submit ------------------------------- */
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (submitting) return;

      hideFormAlert();

      // 1. Verifikasi ulang geofencing (Haversine) di sisi klien sebelum mengirim.
      if (position) {
        const distance = LF.haversine(position.lat, position.lng, centerLat, centerLng);
        position.distance = distance;
        position.inside = Number.isFinite(distance) && distance <= radius;
        state = position.inside ? 'inside' : 'outside';
        if (gpsCard) gpsCard.dataset.state = state;
      }

      if (!position || !position.inside) {
        if (position) {
          renderState('outside', { position: position, distance: position.distance });
          LF.toast(OUTSIDE_MESSAGE, 'error');
        } else {
          showFormAlert(
            state === 'loading'
              ? 'Lokasi GPS masih dibaca. Tunggu hingga verifikasi selesai.'
              : 'Lokasi GPS belum terverifikasi. Tekan "Baca Ulang" dan izinkan akses lokasi.'
          );
          if (geo.retry) geo.retry.focus();
        }
        return;
      }

      // 2. Validasi kelengkapan data (pesan harus sama persis dengan server).
      const deskripsi = descInput ? descInput.value.trim() : '';
      const namaFasilitas = normalizeFacilityName();
      if (!namaFasilitas || !deskripsi || !selectedFile) {
        showFormAlert(EMPTY_MESSAGE);
        if (!namaFasilitas && facilityInput) {
          facilityInput.classList.add('is-invalid');
          facilityInput.focus();
        } else if (!deskripsi && descInput) {
          descInput.classList.add('is-invalid');
          descInput.focus();
        } else if (zone) {
          zone.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        return;
      }

      const fileError = validateImageFile(selectedFile);
      if (fileError) {
        showFormAlert(fileError);
        return;
      }

      // 3. Kirim laporan sebagai multipart/form-data.
      const formData = new FormData();
      formData.append('nama_fasilitas', namaFasilitas);
      formData.append('deskripsi', deskripsi);
      formData.append('latitude', String(position.lat));
      formData.append('longitude', String(position.lng));
      formData.append('foto', selectedFile, selectedFile.name);

      submitting = true;
      if (submitBtn) submitBtn.classList.add('is-loading');
      if (submitLabel) {
        submitLabel.dataset.loadingLabel = 'Mengirim Laporan...';
        submitLabel.textContent = 'Mengirim Laporan...';
      }
      updateSubmitState();

      try {
        const result = await LF.api('/api/laporan', { formData: formData });

        if (result.ok && result.data && result.data.success) {
          const redirect = (result.data.data && result.data.data.redirect) || '/app';
          if (submitLabel) submitLabel.textContent = 'Mengalihkan...';
          if (submitHint) submitHint.textContent = 'Laporan berhasil dikirim. Mengalihkan ke halaman utama...';
          window.location.href = redirect;
          return;
        }

        const payload = result.data || {};

        // Di luar radius menurut server: kunci kembali form & tampilkan pesan persis.
        if (result.status === 422 && payload.code === 'OUTSIDE_RADIUS') {
          const serverDistance =
            payload.data && Number.isFinite(Number(payload.data.distance_m))
              ? Number(payload.data.distance_m)
              : position.distance;
          position.distance = serverDistance;
          position.inside = false;
          submitting = false;
          if (submitBtn) submitBtn.classList.remove('is-loading');
          renderState('outside', { position: position, distance: serverDistance });
          LF.toast(OUTSIDE_MESSAGE, 'error');
          return;
        }

        submitting = false;
        if (submitBtn) submitBtn.classList.remove('is-loading');
        updateSubmitState();
        showFormAlert(payload.message || 'Laporan gagal dikirim. Silakan coba lagi.');
      } catch (error) {
        if (error && error.handled) return;
        submitting = false;
        if (submitBtn) submitBtn.classList.remove('is-loading');
        updateSubmitState();
        showFormAlert((error && error.message) || OFFLINE_MESSAGE);
      }
    });

    // Mulai: baca GPS otomatis saat halaman dibuka.
    updateSubmitState();
    readPosition();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
