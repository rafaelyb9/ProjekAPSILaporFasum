/* LaporFasum — autentikasi warga & petugas (login / register) */
(function () {
  'use strict';

  const LF = window.LaporFasum;
  if (!LF) return;

  const EMPTY_MESSAGE = 'Maaf, silahkan lengkapi data';

  const COPY = {
    login: {
      title: 'Selamat datang kembali',
      subtitle: 'Masuk untuk melanjutkan ke halaman utama LaporFasum.',
    },
    register: {
      title: 'Buat akun warga',
      subtitle: 'Daftar untuk melaporkan dan mendukung perbaikan fasilitas publik.',
    },
  };

  function showAlert(form, message, type) {
    const alertEl = form.querySelector('[data-form-alert]');
    if (!alertEl) {
      LF.toast(message, type || 'error');
      return;
    }
    alertEl.textContent = message;
    alertEl.classList.remove('form-alert-success', 'form-alert-warning', 'form-alert-info');
    if (type === 'success' || type === 'warning' || type === 'info') {
      alertEl.classList.add('form-alert-' + type);
    }
    alertEl.hidden = false;
  }

  function hideAlert(form) {
    const alertEl = form.querySelector('[data-form-alert]');
    if (!alertEl) return;
    alertEl.hidden = true;
    alertEl.textContent = '';
  }

  function setLoading(btn, loading, labelText) {
    if (!btn) return;
    const label = btn.querySelector('[data-submit-label]');
    if (label) {
      if (!btn.dataset.originalLabel) btn.dataset.originalLabel = label.textContent;
      label.textContent = loading ? labelText : btn.dataset.originalLabel;
    }
    btn.disabled = loading;
    btn.classList.toggle('is-loading', loading);
    btn.setAttribute('aria-busy', String(loading));
  }

  function clearInvalid(form) {
    form.querySelectorAll('.is-invalid').forEach(function (el) {
      el.classList.remove('is-invalid');
      el.removeAttribute('aria-invalid');
    });
  }

  /* ------------------------------------------------------------------
     Tab Masuk / Daftar (hanya di halaman autentikasi warga)
     ------------------------------------------------------------------ */
  function initTabs() {
    const panels = {
      login: document.getElementById('panel-login'),
      register: document.getElementById('panel-register'),
    };
    if (!panels.login || !panels.register) return;

    const titleEl = document.getElementById('auth-title');
    const subtitleEl = document.getElementById('auth-subtitle');

    function activate(mode, focusFirst) {
      const target = mode === 'register' ? 'register' : 'login';
      ['login', 'register'].forEach(function (name) {
        const panel = panels[name];
        const active = name === target;
        panel.hidden = !active;
        if (!active) hideAlert(panel);
      });

      document.querySelectorAll('[data-auth-tab]').forEach(function (tab) {
        const isTabButton = tab.getAttribute('role') === 'tab';
        if (isTabButton) {
          const active = tab.dataset.authTab === target;
          tab.classList.toggle('is-active', active);
          tab.setAttribute('aria-selected', String(active));
          tab.tabIndex = active ? 0 : -1;
        }
      });

      if (titleEl) titleEl.textContent = COPY[target].title;
      if (subtitleEl) subtitleEl.textContent = COPY[target].subtitle;

      if (focusFirst) {
        const firstInput = panels[target].querySelector('input:not([type="hidden"])');
        if (firstInput) firstInput.focus();
      }
    }

    document.querySelectorAll('[data-auth-tab]').forEach(function (tab) {
      tab.addEventListener('click', function () {
        activate(tab.dataset.authTab, true);
      });
    });

    // Navigasi panah kiri/kanan pada tablist (aksesibilitas).
    const tabButtons = Array.prototype.slice.call(document.querySelectorAll('.auth-tab[data-auth-tab]'));
    tabButtons.forEach(function (tab, index) {
      tab.addEventListener('keydown', function (event) {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        event.preventDefault();
        const dir = event.key === 'ArrowRight' ? 1 : -1;
        const next = tabButtons[(index + dir + tabButtons.length) % tabButtons.length];
        activate(next.dataset.authTab, false);
        next.focus();
      });
    });

    if (window.location.hash === '#register') activate('register', false);
  }

  /* ------------------------------------------------------------------
     Form login / register (warga & petugas)
     ------------------------------------------------------------------ */
  function initForms() {
    document.querySelectorAll('[data-auth-form]').forEach(function (form) {
      const submitBtn = form.querySelector('[data-submit]');
      const endpoint = form.dataset.endpoint;
      let submitting = false;

      form.querySelectorAll('[data-required]').forEach(function (input) {
        input.addEventListener('input', function () {
          input.classList.remove('is-invalid');
          input.removeAttribute('aria-invalid');
        });
      });

      form.addEventListener('submit', async function (event) {
        event.preventDefault();
        if (submitting) return;

        clearInvalid(form);
        hideAlert(form);

        // Validasi kelengkapan data di sisi klien (pesan harus sama persis dengan server).
        const payload = {};
        let firstEmpty = null;
        form.querySelectorAll('[data-required]').forEach(function (input) {
          const value = typeof input.value === 'string' ? input.value : '';
          if (!value.trim()) {
            input.classList.add('is-invalid');
            input.setAttribute('aria-invalid', 'true');
            if (!firstEmpty) firstEmpty = input;
          }
          if (input.name) payload[input.name] = value;
        });

        if (firstEmpty) {
          showAlert(form, EMPTY_MESSAGE);
          firstEmpty.focus();
          return;
        }

        submitting = true;
        setLoading(submitBtn, true, form.dataset.mode === 'register' ? 'Mendaftarkan...' : 'Memeriksa...');

        try {
          const result = await LF.api(endpoint, { json: payload });
          if (result.ok && result.data && result.data.success) {
            const redirect =
              (result.data.data && result.data.data.redirect) || result.data.redirect || '/app';
            setLoading(submitBtn, true, 'Mengalihkan...');
            window.location.href = redirect;
            return;
          }
          showAlert(form, (result.data && result.data.message) || 'Data tidak valid');
          setLoading(submitBtn, false);
          submitting = false;
        } catch (error) {
          if (error && error.handled) return;
          showAlert(form, (error && error.message) || 'Tidak dapat terhubung ke server. Coba lagi.');
          setLoading(submitBtn, false);
          submitting = false;
        }
      });
    });
  }

  function init() {
    initTabs();
    initForms();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
