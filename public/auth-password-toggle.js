(function () {
  /** @param {boolean} passwordVisible пароль открыт текстом (не точки) */
  function syncIcons(btn, passwordVisible) {
    const open = btn.querySelector('.icon-eye-open');
    const hide = btn.querySelector('.icon-eye-hide');
    if (open) open.hidden = passwordVisible;
    if (hide) hide.hidden = !passwordVisible;
  }

  document.querySelectorAll('[data-password-toggle]').forEach(function (btn) {
    const wrap = btn.closest('.password-input-wrap');
    const input = wrap && wrap.querySelector('input');
    if (!input) return;

    function applyState(passwordVisible) {
      btn.setAttribute('aria-pressed', passwordVisible ? 'true' : 'false');
      btn.setAttribute('aria-label', passwordVisible ? 'Скрыть пароль' : 'Показать пароль');
      btn.setAttribute('title', passwordVisible ? 'Скрыть пароль' : 'Показать пароль');
      syncIcons(btn, passwordVisible);
    }

    applyState(input.type === 'text');

    btn.addEventListener('click', function () {
      const passwordVisible = input.type === 'password';
      input.type = passwordVisible ? 'text' : 'password';
      applyState(input.type === 'text');
    });
  });
})();
