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
})();
