/* LaporFasum — galeri publik: slider perbandingan foto Before / After */
(function () {
  'use strict';

  function initCompare() {
    document.querySelectorAll('[data-compare]').forEach(function (compare) {
      const range = compare.querySelector('[data-compare-range]');
      if (!range) return;

      function sync() {
        const value = Number(range.value);
        const pos = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 50;
        compare.style.setProperty('--pos', pos + '%');
        range.setAttribute(
          'aria-valuetext',
          pos + '% foto After terlihat, ' + (100 - pos) + '% foto Before terlihat'
        );
      }

      range.addEventListener('input', sync);
      range.addEventListener('change', sync);
      sync();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initCompare);
  } else {
    initCompare();
  }
})();
