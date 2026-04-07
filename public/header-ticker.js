(function () {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var track = document.querySelector('.header-ticker-track');
  var view = document.querySelector('.header-ticker-view');
  if (!track || !view) return;

  var anim = null;
  var seedHTML = null;

  function captureSeed() {
    if (seedHTML) return seedHTML;
    var el = track.querySelector('.header-ticker-chunk');
    if (!el) return null;
    seedHTML = el.outerHTML;
    return seedHTML;
  }

  function run() {
    var seed = captureSeed();
    if (!seed) return;

    track.innerHTML = seed;
    track.style.animation = 'none';
    track.style.transform = '';

    var chunkEl = track.firstElementChild;
    if (!chunkEl) return;

    var chunkW = Math.round(chunkEl.getBoundingClientRect().width * 100) / 100;
    if (chunkW <= 0) return;

    /* Пока лента короче «окно + один период», справа видна пустота — клонируем фрагмент. */
    var minScroll = view.clientWidth + chunkW + 120;
    var guard = 0;
    while (track.scrollWidth < minScroll && guard++ < 80) {
      track.insertAdjacentHTML('beforeend', seed);
    }

    if (anim) {
      try {
        anim.cancel();
      } catch (_) {}
      anim = null;
    }

    var duration = Math.max(28000, Math.min(90000, Math.round(chunkW * 45)));

    anim = track.animate(
      [
        { transform: 'translate3d(0, 0, 0)' },
        { transform: 'translate3d(' + -chunkW + 'px, 0, 0)' }
      ],
      {
        duration: duration,
        iterations: Infinity,
        easing: 'linear'
      }
    );
  }

  function debounce(fn, ms) {
    var t;
    return function () {
      clearTimeout(t);
      t = setTimeout(fn, ms);
    };
  }

  var debouncedRun = debounce(run, 120);

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      requestAnimationFrame(run);
    });
  } else {
    window.addEventListener('load', function () {
      requestAnimationFrame(run);
    });
  }

  window.addEventListener('resize', debouncedRun);
})();
