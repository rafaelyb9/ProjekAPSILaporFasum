/* LaporFasum — utilitas klien bersama */
(function () {
  'use strict';

  const LF = (window.LaporFasum = window.LaporFasum || {});
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function getCsrfToken() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    return meta ? meta.getAttribute('content') || '' : '';
  }

  function svgEl(tag, attrs, text) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        el.setAttribute(key, attrs[key]);
      });
    }
    if (text !== undefined) el.textContent = text;
    return el;
  }

  /* ------------------------------------------------------------------
     Toast
     ------------------------------------------------------------------ */
  LF.toast = function (message, type) {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const allowed = ['success', 'error', 'warning', 'info'];
    const kind = allowed.includes(type) ? type : 'info';

    const toast = document.createElement('div');
    toast.className = 'toast toast-' + kind;
    toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');

    const symbol = kind === 'success' ? '✓' : kind === 'error' ? '!' : kind === 'warning' ? '!' : 'i';
    const iconEl = document.createElement('span');
    iconEl.className = 'toast-icon';
    iconEl.setAttribute('aria-hidden', 'true');
    iconEl.textContent = symbol;

    const textEl = document.createElement('span');
    textEl.className = 'toast-text';
    textEl.textContent = message;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-close';
    closeBtn.setAttribute('aria-label', 'Tutup notifikasi');
    closeBtn.textContent = '×';

    toast.append(iconEl, textEl, closeBtn);
    root.appendChild(toast);

    while (root.children.length > 3) root.removeChild(root.firstElementChild);
    window.requestAnimationFrame(function () {
      toast.classList.add('is-visible');
    });

    let removed = false;
    function remove() {
      if (removed) return;
      removed = true;
      toast.classList.remove('is-visible');
      window.setTimeout(function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 250);
    }
    closeBtn.addEventListener('click', remove);
    window.setTimeout(remove, 5600);
  };

  /* ------------------------------------------------------------------
     API helper (JSON / FormData + CSRF + redirect sesi berakhir)
     ------------------------------------------------------------------ */
  LF.api = async function (url, options) {
    const opts = options || {};
    const headers = new Headers(opts.headers || {});
    headers.set('Accept', 'application/json');
    const csrf = getCsrfToken();
    if (csrf) headers.set('X-CSRF-Token', csrf);

    let body;
    if (opts.formData) {
      body = opts.formData;
    } else if (opts.json !== undefined) {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(opts.json);
    }

    let res;
    try {
      res = await fetch(url, {
        method: opts.method || (body ? 'POST' : 'GET'),
        headers: headers,
        body: body,
        credentials: 'same-origin',
      });
    } catch (networkError) {
      const error = new Error('Tidak dapat terhubung ke server. Periksa koneksi Anda lalu coba lagi.');
      error.network = true;
      throw error;
    }

    let data = {};
    try {
      data = await res.json();
    } catch (_) {
      data = {};
    }

    if (res.status === 401 && data.login_url) {
      window.location.href = data.login_url;
      const error = new Error(data.message || 'Sesi Anda telah berakhir.');
      error.handled = true;
      error.status = 401;
      throw error;
    }

    return { ok: res.ok, status: res.status, data: data };
  };

  /* ------------------------------------------------------------------
     Utilitas lokasi: Haversine + format jarak + mini map SVG
     ------------------------------------------------------------------ */
  function toRadians(deg) {
    return (deg * Math.PI) / 180;
  }

  LF.haversine = function (lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const dLat = toRadians(lat2 - lat1);
    const dLon = toRadians(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };

  LF.formatMeters = function (meters) {
    const n = Number(meters);
    if (!Number.isFinite(n)) return '-';
    if (n < 1000) return Math.round(n) + ' m';
    return (n / 1000).toFixed(2).replace('.', ',') + ' km';
  };

  /**
   * Menggambar peta mini: area radius layanan (lingkaran putus-putus),
   * titik pusat kecamatan, dan opsional posisi pengguna.
   */
  LF.renderMiniMap = function (container, options) {
    if (!container) return;
    const opts = options || {};
    const centerLat = parseFloat(container.dataset.centerLat);
    const centerLng = parseFloat(container.dataset.centerLng);
    const radius = parseFloat(container.dataset.radius) || 1000;
    const label = container.dataset.label || 'Pusat Kecamatan';
    if (!Number.isFinite(centerLat) || !Number.isFinite(centerLng)) return;

    const cx = 160;
    const cy = 100;
    const circleR = 58;

    const svg = svgEl('svg', {
      viewBox: '0 0 320 200',
      role: 'img',
      'aria-label': 'Peta mini radius layanan ' + label + (Number.isFinite(opts.userLat) ? ' beserta posisi Anda' : ''),
    });

    // Latar & blok kawasan
    svg.appendChild(svgEl('rect', { x: 0, y: 0, width: 320, height: 200, rx: 20, fill: '#e8f1ec' }));
    svg.appendChild(svgEl('rect', { x: 14, y: 18, width: 70, height: 46, rx: 12, fill: '#d6e8dc' }));
    svg.appendChild(svgEl('rect', { x: 236, y: 124, width: 68, height: 54, rx: 12, fill: '#d6e8dc' }));
    svg.appendChild(svgEl('rect', { x: 242, y: 20, width: 54, height: 36, rx: 10, fill: '#dcece4' }));
    svg.appendChild(svgEl('rect', { x: 20, y: 132, width: 58, height: 44, rx: 12, fill: '#dcece4' }));

    // Jalan utama & sekunder
    svg.appendChild(svgEl('path', { d: 'M-10 66 C55 48 100 92 168 72 S268 42 334 62', fill: 'none', stroke: '#ffffff', 'stroke-width': 17, 'stroke-linecap': 'round' }));
    svg.appendChild(svgEl('path', { d: 'M58 -10 C76 46 44 110 74 214', fill: 'none', stroke: '#ffffff', 'stroke-width': 10, 'stroke-linecap': 'round' }));
    svg.appendChild(svgEl('path', { d: 'M262 -10 C238 58 282 112 248 214', fill: 'none', stroke: '#ffffff', 'stroke-width': 10, 'stroke-linecap': 'round' }));
    svg.appendChild(svgEl('path', { d: 'M-10 66 C55 48 100 92 168 72 S268 42 334 62', fill: 'none', stroke: '#f7d9a0', 'stroke-width': 3, 'stroke-linecap': 'round', 'stroke-dasharray': '10 10', opacity: '0.75' }));

    // Lingkaran geofencing
    svg.appendChild(svgEl('circle', { cx: cx, cy: cy, r: circleR, fill: 'rgba(22,133,106,0.13)', stroke: '#16856a', 'stroke-width': 2, 'stroke-dasharray': '6 6' }));
    svg.appendChild(svgEl('circle', { cx: cx, cy: cy, r: circleR - 1, fill: 'none', stroke: 'rgba(22,133,106,0.18)', 'stroke-width': 8 }));

    // Posisi pengguna (opsional)
    if (Number.isFinite(opts.userLat) && Number.isFinite(opts.userLng)) {
      const metersPerPx = radius / circleR;
      const dxMeters = (opts.userLng - centerLng) * 111320 * Math.cos(toRadians(centerLat));
      const dyMeters = (opts.userLat - centerLat) * 110540;
      let dx = dxMeters / metersPerPx;
      let dy = -dyMeters / metersPerPx;
      const magnitude = Math.hypot(dx, dy);
      const maxOffset = 84;
      if (magnitude > maxOffset) {
        dx = (dx / magnitude) * maxOffset;
        dy = (dy / magnitude) * maxOffset;
      }
      const ux = cx + dx;
      const uy = cy + dy;

      svg.appendChild(svgEl('line', { x1: cx, y1: cy, x2: ux, y2: uy, stroke: '#2563eb', 'stroke-width': 2, 'stroke-dasharray': '4 4', opacity: '0.55' }));
      svg.appendChild(svgEl('circle', { cx: ux, cy: uy, r: 12, fill: 'rgba(37,99,235,0.18)', class: 'map-pulse' }));
      svg.appendChild(svgEl('circle', { cx: ux, cy: uy, r: 6.5, fill: '#2563eb', stroke: '#ffffff', 'stroke-width': 3 }));

      const labelY = uy < 30 ? uy + 22 : uy - 14;
      const labelX = Math.min(300, Math.max(22, ux));
      svg.appendChild(svgEl('text', { x: labelX, y: labelY, 'text-anchor': 'middle', 'font-size': 10, 'font-weight': 800, fill: '#1c4fc2', 'font-family': 'Plus Jakarta Sans, Segoe UI, sans-serif' }, 'Anda'));
    }

    // Titik pusat kecamatan / fasilitas
    svg.appendChild(svgEl('circle', { cx: cx, cy: cy, r: 14, fill: 'rgba(15,81,64,0.14)' }));
    svg.appendChild(svgEl('circle', { cx: cx, cy: cy, r: 8.5, fill: '#0f5140', stroke: '#ffffff', 'stroke-width': 3 }));
    svg.appendChild(svgEl('circle', { cx: cx, cy: cy, r: 2.4, fill: '#ffbe45' }));
    svg.appendChild(
      svgEl(
        'text',
        { x: cx, y: 176, 'text-anchor': 'middle', 'font-size': 9.5, 'font-weight': 700, fill: '#33473f', 'font-family': 'Plus Jakarta Sans, Segoe UI, sans-serif' },
        'Pusat Kecamatan'
      )
    );

    container.replaceChildren(svg);
  };

  LF.initMiniMaps = function () {
    document.querySelectorAll('[data-mini-map]').forEach(function (el) {
      LF.renderMiniMap(el);
    });
  };

  /* ------------------------------------------------------------------
     Inisialisasi komponen umum
     ------------------------------------------------------------------ */
  function initFlash() {
    const flashEl = document.getElementById('flash-data');
    if (!flashEl) return;
    const message = flashEl.dataset.message;
    if (message) LF.toast(message, flashEl.dataset.type || 'info');
  }

  function initHeader() {
    const header = document.querySelector('[data-header]');
    if (!header) return;
    const toggle = header.querySelector('[data-nav-toggle]');
    if (!toggle) return;

    function close() {
      header.classList.remove('is-menu-open');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', 'Buka menu navigasi');
    }
    toggle.addEventListener('click', function () {
      const open = header.classList.toggle('is-menu-open');
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Tutup menu navigasi' : 'Buka menu navigasi');
    });
    header.querySelectorAll('.nav-menu a, .nav-menu button').forEach(function (el) {
      if (!el.hasAttribute('data-logout')) el.addEventListener('click', close);
    });
    document.addEventListener('click', function (event) {
      if (header.classList.contains('is-menu-open') && !header.contains(event.target)) close();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') close();
    });
  }

  function initSidebar() {
    const sidebar = document.querySelector('[data-sidebar]');
    const toggle = document.querySelector('[data-sidebar-toggle]');
    const backdrop = document.querySelector('[data-sidebar-close]');
    if (!sidebar || !toggle) return;

    function setOpen(open) {
      sidebar.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      if (backdrop) backdrop.hidden = !open;
      document.body.style.overflow = open && window.innerWidth < 1024 ? 'hidden' : '';
    }
    toggle.addEventListener('click', function () {
      setOpen(!sidebar.classList.contains('is-open'));
    });
    if (backdrop) backdrop.addEventListener('click', function () { setOpen(false); });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') setOpen(false);
    });
    window.addEventListener('resize', function () {
      if (window.innerWidth >= 1024) setOpen(false);
    });
  }

  function initLogout() {
    document.querySelectorAll('[data-logout]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        if (btn.dataset.busy === '1') return;
        btn.dataset.busy = '1';
        btn.disabled = true;
        try {
          const result = await LF.api(btn.dataset.logout, { method: 'POST' });
          if (result.ok) {
            window.location.href = (result.data.data && result.data.data.redirect) || btn.dataset.redirect || '/';
          } else {
            LF.toast(result.data.message || 'Gagal keluar. Coba lagi.', 'error');
            btn.disabled = false;
            btn.dataset.busy = '';
          }
        } catch (error) {
          if (!error.handled) {
            LF.toast(error.message || 'Gagal keluar. Coba lagi.', 'error');
            btn.disabled = false;
            btn.dataset.busy = '';
          }
        }
      });
    });
  }

  function initPasswordToggles() {
    document.querySelectorAll('[data-toggle-password]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const input = document.getElementById(btn.dataset.target);
        if (!input) return;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.classList.toggle('is-visible', show);
        btn.setAttribute('aria-pressed', String(show));
        btn.setAttribute('aria-label', show ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi');
      });
    });
  }

  function initPrint() {
    document.querySelectorAll('[data-print]').forEach(function (btn) {
      btn.addEventListener('click', function () { window.print(); });
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    initFlash();
    initHeader();
    initSidebar();
    initLogout();
    initPasswordToggles();
    initPrint();
    LF.initMiniMaps();
  });
})();
