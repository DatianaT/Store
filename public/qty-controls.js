(function () {
  function formatLineMoney(n) {
    return (Math.round(n * 100) / 100).toFixed(2);
  }

  function initAddSteppers() {
    document.querySelectorAll('[data-add-stepper]').forEach((root) => {
      const max = parseInt(root.dataset.max, 10) || 0;
      const hidden = root.querySelector('[data-qty-value]');
      const display = root.querySelector('[data-qty-display]');
      const btnMinus = root.querySelector('[data-qty-minus]');
      const btnPlus = root.querySelector('[data-qty-plus]');
      const form = root.closest('form');
      if (!form || !hidden || !display || !btnMinus || !btnPlus) return;

      const submitBtn = form.querySelector('[data-qty-submit]') || form.querySelector('button[type="submit"]');
      let q = parseInt(hidden.value, 10) || 0;
      if (q > max) q = max;

      function sync() {
        display.textContent = q < 1 ? '—' : String(q);
        hidden.value = q < 1 ? '' : String(q);
        const canSubmitRemove = form.getAttribute('data-in-cart') === '1' && q === 0;
        if (submitBtn) submitBtn.disabled = q < 1 && !canSubmitRemove;
        btnMinus.disabled = q < 1;
        btnPlus.disabled = q >= max;
      }

      btnMinus.addEventListener('click', () => {
        if (q > 0) q -= 1;
        sync();
      });
      btnPlus.addEventListener('click', () => {
        if (q < max) q += 1;
        sync();
      });

      form.addEventListener('submit', (e) => {
        if (q < 0) {
          e.preventDefault();
          return;
        }
        if (q < 1) {
          const hadCart = form.getAttribute('data-in-cart') === '1';
          if (q === 0 && hadCart) return;
          e.preventDefault();
        }
      });

      sync();
    });
  }

  function initCartLive() {
    const root = document.getElementById('cart-live');
    if (!root) return;

    /** «Итого» вне #cart-live — иначе querySelector внутри root всегда null */
    const grandTotalEl = document.querySelector('[data-cart-grand-total]');

    function recalcGrand() {
      let sum = 0;
      root.querySelectorAll('[data-cart-line]').forEach((line) => {
        const unit = parseFloat(line.dataset.unitPrice, 10);
        const h = line.querySelector('[data-qty-value]');
        const qq = parseInt(h.value, 10) || 0;
        sum += unit * qq;
      });
      if (grandTotalEl) grandTotalEl.textContent = formatLineMoney(sum);
    }

    function updateLineVisual(line) {
      const unit = parseFloat(line.dataset.unitPrice, 10);
      const h = line.querySelector('[data-qty-value]');
      const q = parseInt(h.value, 10) || 0;
      const disp = line.querySelector('[data-qty-display]');
      const lt = line.querySelector('[data-line-total]');
      const meta = line.querySelector('[data-line-meta]');
      if (disp) disp.textContent = String(q);
      if (lt) lt.textContent = formatLineMoney(unit * q);
      if (meta) meta.textContent = `${formatLineMoney(unit)} ₽ × ${q}`;
      recalcGrand();
    }

    const timers = new Map();

    function clearLineTimer(productId) {
      const key = String(productId);
      if (timers.has(key)) {
        clearTimeout(timers.get(key));
        timers.delete(key);
      }
    }

    function applyServerCart(data, lineEl, productId) {
      const id = Number(productId);
      const row = data.items.find((it) => it.productId === id);

      if (!row) {
        if (lineEl && document.body.contains(lineEl)) lineEl.remove();
        if (grandTotalEl && typeof data.total === 'number') {
          grandTotalEl.textContent = formatLineMoney(data.total);
        } else {
          recalcGrand();
        }
        if (!root.querySelector('[data-cart-line]')) {
          window.location.reload();
        }
        return;
      }

      const h = lineEl.querySelector('[data-qty-value]');
      h.value = String(row.quantity);
      lineEl.dataset.unitPrice = String(row.price);
      updateLineVisual(lineEl);
      if (grandTotalEl) grandTotalEl.textContent = formatLineMoney(data.total);
    }

    function doFetch(productId, q, lineEl) {
      const body = new URLSearchParams();
      body.set('productId', String(productId));
      body.set('quantity', String(q));

      fetch('/cart/set-quantity', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body
      })
        .then((r) => r.json())
        .then((data) => {
          if (!data || !data.ok) return;
          if (!data.items || !data.items.length) {
            window.location.reload();
            return;
          }

          const lineStillInDom = lineEl && document.body.contains(lineEl);

          if (lineStillInDom) {
            applyServerCart(data, lineEl, productId);
          } else {
            if (grandTotalEl && typeof data.total === 'number') {
              grandTotalEl.textContent = formatLineMoney(data.total);
            } else {
              recalcGrand();
            }
            if (!root.querySelector('[data-cart-line]')) {
              window.location.reload();
            }
          }
        })
        .catch(() => {});
    }

    function scheduleSync(productId, q, lineEl) {
      const key = String(productId);
      if (timers.has(key)) clearTimeout(timers.get(key));
      timers.set(
        key,
        setTimeout(() => {
          timers.delete(key);
          doFetch(productId, q, lineEl);
        }, 80)
      );
    }

    function removeLineNow(line, productId) {
      clearLineTimer(productId);
      line.remove();
      recalcGrand();
      doFetch(productId, 0, null);
    }

    root.querySelectorAll('[data-cart-line]').forEach((line) => {
      const max = parseInt(line.dataset.max, 10) || 0;
      const productId = line.dataset.productId;
      const hidden = line.querySelector('[data-qty-value]');
      const btnMinus = line.querySelector('[data-qty-minus]');
      const btnPlus = line.querySelector('[data-qty-plus]');
      const btnRemove = line.querySelector('[data-cart-remove]');
      if (!hidden || !btnMinus || !btnPlus) return;

      btnMinus.addEventListener('click', () => {
        const cur = parseInt(hidden.value, 10) || 0;
        const next = Math.max(0, cur - 1);
        if (next === 0 && cur > 0) {
          removeLineNow(line, productId);
          return;
        }
        hidden.value = String(next);
        updateLineVisual(line);
        scheduleSync(productId, next, line);
      });

      btnPlus.addEventListener('click', () => {
        const cur = parseInt(hidden.value, 10) || 0;
        const next = Math.min(max, cur + 1);
        hidden.value = String(next);
        updateLineVisual(line);
        scheduleSync(productId, next, line);
      });

      if (btnRemove) {
        btnRemove.addEventListener('click', () => {
          removeLineNow(line, productId);
        });
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    initAddSteppers();
    initCartLive();
  });
})();
