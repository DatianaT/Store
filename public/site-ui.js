(function () {
  var skip = document.querySelector('.skip-link');
  if (skip) {
    skip.addEventListener('click', function () {
      var main = document.getElementById('main-content');
      if (main) {
        window.setTimeout(function () {
          main.focus({ preventScroll: true });
        }, 0);
      }
    });
  }

  if (location.pathname !== '/catalog') return;
  if (location.hash !== '#catalog-search') return;

  function run() {
    var block = document.getElementById('catalog-search');
    if (!block) return;
    var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    block.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    var input = document.getElementById('catalog-q');
    if (input) {
      window.setTimeout(function () {
        input.focus({ preventScroll: true });
      }, 350);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', run);
  } else {
    run();
  }
})();
