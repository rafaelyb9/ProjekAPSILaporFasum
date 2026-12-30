/* LaporFasum — panel petugas: proses, tolak, selesaikan laporan, filter otomatis */
(function () {
  'use strict';

  const LF = window.LaporFasum;
  if (!LF) return;

  const MAX_BYTES = 5 * 1024 * 1024;
  const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  const EMPTY_MESSAGE = 'Maaf, silahkan lengkapi data';
  const OFFLINE_MESSAGE = 'Tidak dapat terhubung ke server. Periksa koneksi Anda lalu coba lagi.';

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / (1024 * 1024)).toFixed(1).replace('.', ',') + ' MB';
  }

  function validateImageFile(file) {
    if (!file) return EMPTY_MESSAGE;
    if (!ALLOWED_TYPES.includes(file.type)) return 'Format foto harus JPG, PNG, atau WEBP.';
    if (file.size > MAX_BYTES) return 'Ukuran foto maksimal 5 MB.';
    if (file.size === 0) return 'Berkas foto kosong atau rusak. Pilih foto lain.';
    return null;
  }

  /* --------------------------- Alert panel aksi ------------------------- */
  function showActionAlert(message) {
    const alertEl = document.querySelector('[data-action-alert]');
    if (!alertEl) {
      LF.toast(message, 'error');
      return;
    }
    alertEl.textContent = message;
    alertEl.hidden = false;
    alertEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function hideActionAlert() {
    const alertEl = document.querySelector('[data-action-alert]');
    if (!alertEl) return;
    alertEl.hidden = true;
    alertEl.textContent = '';
  }

  function setBtnBusy(btn, busy, busyText) {
    if (!btn) return;
    const labelEl = btn.querySelector('[data-btn-label]');
    if (labelEl) {
      if (!btn.dataset.originalLabelHtml) btn.dataset.originalLabelHtml = labelEl.innerHTML;
      if (busy) {
        labelEl.textContent = busyText;
      } else {
        labelEl.innerHTML = btn.dataset.originalLabelHtml;
      }
    }
    btn.disabled = busy;
    btn.classList.toggle('is-loading', busy);
    btn.setAttribute('aria-busy', String(busy));
  }

  /* --------------------------------------------------------------------
     Ubah status Pending -> Diproses
     -------------------------------------------------------------------- */
  function initProcess() {
    document.querySelectorAll('[data-process-btn]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        if (btn.disabled || btn.dataset.busy === '1') return;
        const id = btn.dataset.laporanId;
        if (!id) return;

        hideActionAlert();
        btn.dataset.busy = '1';
        setBtnBusy(btn, true, 'Memproses laporan...');

        try {
          const result = await LF.api('/api/petugas/laporan/' + encodeURIComponent(id) + '/proses', {
            method: 'POST',
          });
          if (result.ok && result.data && result.data.success) {
            const redirect = (result.data.data && result.data.data.redirect) || '/petugas/dashboard';
            setBtnBusy(btn, true, 'Mengalihkan...');
            window.location.href = redirect;
            return;
          }
          btn.dataset.busy = '';
          setBtnBusy(btn, false);
          showActionAlert((result.data && result.data.message) || 'Gagal mengubah status laporan.');
        } catch (error) {
          if (error && error.handled) return;
          btn.dataset.busy = '';
          setBtnBusy(btn, false);
          showActionAlert((error && error.message) || OFFLINE_MESSAGE);
        }
      });
    });
  }

  /* --------------------------------------------------------------------
     Tolak laporan (Pending -> Ditolak)
     -------------------------------------------------------------------- */
  function initReject() {
    document.querySelectorAll('[data-reject-btn]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        if (btn.disabled || btn.dataset.busy === '1') return;
        const id = btn.dataset.laporanId;
        if (!id) return;

        const confirmed = window.confirm(
          'Tolak laporan ' + id + '?\n\nLaporan yang ditolak tidak akan diproses lebih lanjut dan tidak tampil di Galeri Publik.'
        );
        if (!confirmed) return;

        hideActionAlert();
        const originalHtml = btn.innerHTML;
        btn.dataset.busy = '1';
        btn.disabled = true;
        btn.textContent = 'Menolak laporan...';

        try {
          const result = await LF.api('/api/petugas/laporan/' + encodeURIComponent(id) + '/tolak', {
            method: 'POST',
          });
          if (result.ok && result.data && result.data.success) {
            const redirect = (result.data.data && result.data.data.redirect) || '/petugas/dashboard';
            btn.textContent = 'Mengalihkan...';
            window.location.href = redirect;
            return;
          }
          btn.dataset.busy = '';
          btn.disabled = false;
          btn.innerHTML = originalHtml;
          showActionAlert((result.data && result.data.message) || 'Gagal menolak laporan.');
        } catch (error) {
          if (error && error.handled) return;
          btn.dataset.busy = '';
          btn.disabled = false;
          btn.innerHTML = originalHtml;
          showActionAlert((error && error.message) || OFFLINE_MESSAGE);
        }
      });
    });
  }

  /* --------------------------------------------------------------------
     Selesaikan laporan (Diproses -> Selesai + PENANGANAN)
     -------------------------------------------------------------------- */
  function initComplete() {
    const form = document.querySelector('[data-complete-form]');
    if (!form) return;

    const id = form.dataset.laporanId;
    const catatanInput = form.querySelector('[data-catatan-input]');
    const catatanCount = form.querySelector('[data-catatan-count]');
    const submitBtn = form.querySelector('[data-complete-submit]');

    const zone = form.querySelector('[data-after-zone]');
    const fileInput = form.querySelector('[data-after-input]');
    const emptyEl = form.querySelector('[data-after-empty]');
    const previewEl = form.querySelector('[data-after-preview]');
    const previewImg = form.querySelector('[data-after-image]');
    const fileNameEl = form.querySelector('[data-after-filename]');
    const fileSizeEl = form.querySelector('[data-after-filesize]');
    const removeBtn = form.querySelector('[data-after-remove]');

    let selectedFile = null;
    let objectUrl = null;
    let submitting = false;

    function updateCount() {
      if (catatanInput && catatanCount) catatanCount.textContent = String(catatanInput.value.length);
    }
    if (catatanInput) {
      catatanInput.addEventListener('input', updateCount);
    }
    updateCount();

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
        showActionAlert(error);
        LF.toast(error, 'error');
        return false;
      }
      selectedFile = file;
      hideActionAlert();
      clearPreview();
      objectUrl = URL.createObjectURL(file);
      if (previewImg) {
        previewImg.src = objectUrl;
        previewImg.alt = 'Pratinjau foto After: ' + file.name;
      }
      if (fileNameEl) fileNameEl.textContent = file.name;
      if (fileSizeEl) {
        fileSizeEl.textContent =
          formatBytes(file.size) + ' · ' + (file.type.split('/')[1] || '').toUpperCase();
      }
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

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (submitting) return;

      hideActionAlert();

      const catatan = catatanInput ? catatanInput.value.trim() : '';
      if (!catatan || !selectedFile) {
        showActionAlert(EMPTY_MESSAGE);
        if (!catatan && catatanInput) {
          catatanInput.classList.add('is-invalid');
          catatanInput.focus();
        } else if (zone) {
          zone.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        return;
      }
      if (catatanInput) catatanInput.classList.remove('is-invalid');

      const fileError = validateImageFile(selectedFile);
      if (fileError) {
        showActionAlert(fileError);
        return;
      }

      const formData = new FormData();
      formData.append('catatan', catatan);
      formData.append('foto_after', selectedFile, selectedFile.name);

      submitting = true;
      setBtnBusy(submitBtn, true, 'Menyimpan hasil...');

      try {
        const result = await LF.api(
          '/api/petugas/laporan/' + encodeURIComponent(id) + '/selesai',
          { formData: formData }
        );

        if (result.ok && result.data && result.data.success) {
          const redirect = (result.data.data && result.data.data.redirect) || '/petugas/dashboard';
          const labelEl = submitBtn ? submitBtn.querySelector('[data-btn-label]') : null;
          if (labelEl) labelEl.textContent = 'Mengalihkan...';
          window.location.href = redirect;
          return;
        }

        submitting = false;
        setBtnBusy(submitBtn, false);
        showActionAlert((result.data && result.data.message) || 'Gagal menyelesaikan laporan.');
      } catch (error) {
        if (error && error.handled) return;
        submitting = false;
        setBtnBusy(submitBtn, false);
        showActionAlert((error && error.message) || OFFLINE_MESSAGE);
      }
    });

    // Pengguna menekan "Ganti" lalu membatalkan dialog: tidak ada perubahan.
    resetFile();
  }

  /* --------------------------------------------------------------------
     Filter dashboard: kirim otomatis saat pilihan berubah
     -------------------------------------------------------------------- */
  function initAutoFilter() {
    document.querySelectorAll('[data-auto-filter]').forEach(function (select) {
      select.addEventListener('change', function () {
        const form = select.form || select.closest('form');
        if (!form) return;
        if (typeof form.requestSubmit === 'function') form.requestSubmit();
        else form.submit();
      });
    });
  }

  function init() {
    initProcess();
    initReject();
    initComplete();
    initAutoFilter();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
