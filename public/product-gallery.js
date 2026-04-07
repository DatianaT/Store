(function () {
  document.querySelectorAll('[data-product-gallery]').forEach(function (root) {
    var main = root.querySelector('[data-gallery-main]');
    var thumbs = Array.prototype.slice.call(root.querySelectorAll('[data-gallery-thumb]'));
    if (!main || !thumbs.length) return;

    var sources = thumbs.map(function (btn) {
      var img = btn.querySelector('img');
      return img ? img.getAttribute('src') : '';
    }).filter(Boolean);

    if (!sources.length) return;

    var i = 0;
    function syncActive() {
      thumbs.forEach(function (btn, j) {
        var on = j === i;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
      });
    }

    function show(index) {
      i = ((index % sources.length) + sources.length) % sources.length;
      main.src = sources[i];
      syncActive();
    }

    thumbs.forEach(function (btn, idx) {
      btn.addEventListener('click', function () {
        show(idx);
      });
    });

    var prev = root.querySelector('[data-gallery-prev]');
    var next = root.querySelector('[data-gallery-next]');
    if (prev) {
      prev.addEventListener('click', function () {
        show(i - 1);
      });
    }
    if (next) {
      next.addEventListener('click', function () {
        show(i + 1);
      });
    }

    if (sources.length < 2) {
      if (prev) prev.hidden = true;
      if (next) next.hidden = true;
    }

    show(0);
  });
})();
