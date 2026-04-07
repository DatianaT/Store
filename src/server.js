require('dotenv').config();

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const { body, validationResult } = require('express-validator');
const helmet = require('helmet');
const session = require('express-session');
const cookieParser = require('cookie-parser');
const csrf = require('csurf');
const { v4: uuidv4 } = require('uuid');

const db = require('./db');

const app = express();
/** Иначе /catalog совпадает с маршрутом /catalog/ и вечный 301 → /catalog (Chrome: unable to handle / too many redirects) */
app.set('strict routing', true);

const PORT = (() => {
  const p = Number.parseInt(process.env.PORT || '3000', 10);
  return Number.isInteger(p) && p > 0 ? p : 3000;
})();
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-session-secret-change-me';

const HTTPS_KEY_PATH = process.env.HTTPS_KEY_PATH || '';
const HTTPS_CERT_PATH = process.env.HTTPS_CERT_PATH || '';
const useTls =
  Boolean(HTTPS_KEY_PATH && HTTPS_CERT_PATH) &&
  fs.existsSync(HTTPS_KEY_PATH) &&
  fs.existsSync(HTTPS_CERT_PATH);

const trustProxyEnabled = process.env.TRUST_PROXY === '1';

/**
 * Без реального прокси поддельный X-Forwarded-Proto: https ломает secure:'auto' у cookie
 * и в сочетании с CSP/HSTS даёт «редиректы» в браузере.
 */
if (!trustProxyEnabled) {
  app.use((req, _res, next) => {
    delete req.headers['x-forwarded-proto'];
    delete req.headers['x-forwarded-host'];
    delete req.headers['x-forwarded-ssl'];
    delete req.headers['x-forwarded-port'];
    next();
  });
}

if (trustProxyEnabled) {
  app.set('trust proxy', 1);
}

/**
 * Полный Helmet только при TLS в Node. Иначе — без CSP и без HSTS (оба давали проблемы на http://localhost).
 * Раньше при contentSecurityPolicy: false HSTS в Helmet всё равно оставался включённым.
 */
const helmetFullHttpsHints = useTls;

/** Минимальные заголовки без CSP / HSTS / COOP (COEP выключен по умолчанию в этой конфигурации) */
const helmetHttpSafe = helmet({
  contentSecurityPolicy: false,
  strictTransportSecurity: false,
  crossOriginOpenerPolicy: false,
  originAgentCluster: false
});

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));

if (helmetFullHttpsHints) {
  app.use(helmet());
} else {
  app.use(helmetHttpSafe);
}
app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use(cookieParser());
app.use(
  session({
    genid: () => uuidv4(),
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      /** auto: Secure только при реальном HTTPS; иначе на http://localhost сессия не сохраняется */
      secure: 'auto'
    }
  })
);

const csrfProtection = csrf({ cookie: false });

app.use((req, res, next) => {
  res.locals.currentUserId = req.session.userId || null;
  res.locals.flash = req.session.flash || null;
  res.locals.csrfToken = '';
  delete req.session.flash;
  next();
});

function safeInternalPath(url, fallback = '/') {
  if (typeof url !== 'string' || url.length === 0) return fallback;
  if (!url.startsWith('/') || url.startsWith('//')) return fallback;
  if (/[\n\r\\]/.test(url)) return fallback;
  return url;
}

function safeShopReferrerPath(req, fallback = '/catalog') {
  const ref = req.get('Referer');
  if (!ref) return fallback;
  try {
    const u = new URL(ref);
    const reqHost = (req.get('host') || '').split(':')[0];
    const refHost = u.hostname;
    const sameHost =
      refHost === reqHost ||
      (reqHost === 'localhost' && refHost === '127.0.0.1') ||
      (reqHost === '127.0.0.1' && refHost === 'localhost');
    if (!sameHost) return fallback;
    return safeInternalPath(`${u.pathname}${u.search}`, fallback);
  } catch (_) {
    return fallback;
  }
}

function requireAuth(req, res, next) {
  if (!req.session.userId) {
    const full = req.originalUrl || '/';
    const pathOnly = full.split('?')[0];
    if (!pathOnly.startsWith('/login')) {
      req.session.afterLoginRedirect = full;
    }
    return res.redirect('/login');
  }
  next();
}

function setFlash(req, type, message) {
  req.session.flash = { type, message };
}

/** express-validator v7: mapped() values are error objects; шаблоны ждут { msg } */
function errorsForView(mapped) {
  if (!mapped || typeof mapped !== 'object') return null;
  const out = {};
  for (const [key, val] of Object.entries(mapped)) {
    if (val == null) continue;
    const msg = typeof val === 'string' ? val : val.msg || val.message || 'Ошибка валидации.';
    out[key] = { msg };
  }
  return Object.keys(out).length ? out : null;
}

function hashResetToken(raw) {
  return crypto.createHash('sha256').update(String(raw), 'utf8').digest('hex');
}

function orderStatusLabel(status) {
  const map = {
    PENDING_PAYMENT: 'Ожидает оплаты',
    PAID: 'Оплачен',
    PAYMENT_FAILED: 'Ошибка оплаты',
    CANCELLED: 'Отменён'
  };
  return map[status] || status;
}

function generateOrderNumber() {
  return `ORD-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
}

function getSessionCart(req) {
  if (!req.session.cart) {
    req.session.cart = [];
  }
  return req.session.cart;
}

/** Количество в сессии по productId (для степперов в каталоге / на карточке) */
function cartQtyByProductId(req) {
  const map = Object.create(null);
  for (const line of getSessionCart(req)) {
    map[line.productId] = line.quantity;
  }
  return map;
}

function cartInitialQtyForProduct(req, productId, stockQty) {
  const cart = getSessionCart(req);
  const item = cart.find((l) => l.productId === productId);
  if (!item) return 0;
  return Math.min(item.quantity, stockQty);
}

/** Порядок слайдов карусели: JSON-массив в image_gallery или одно image_path */
function productImageGalleryList(product) {
  if (!product) return [];
  if (product.image_gallery) {
    try {
      const arr = JSON.parse(product.image_gallery);
      if (Array.isArray(arr) && arr.length > 0) {
        return arr.map((s) => String(s).trim()).filter(Boolean);
      }
    } catch (_) {
      /* ignore */
    }
  }
  if (product.image_path) return [product.image_path];
  return [];
}

function buildCartView(cartRows) {
  const items = cartRows.map((row) => ({
    ...row,
    lineTotal: row.price * row.quantity
  }));
  const total = items.reduce((acc, item) => acc + item.lineTotal, 0);
  return { items, total };
}

function loadCartRows(req) {
  const cart = getSessionCart(req);
  if (!cart.length) return [];

  const ids = cart.map((item) => item.productId);
  const placeholders = ids.map(() => '?').join(', ');
  const productRows = db
    .prepare(
      `SELECT id, name, price, stock_qty, image_path FROM products WHERE is_active = 1 AND id IN (${placeholders})`
    )
    .all(...ids);

  const byId = new Map(productRows.map((row) => [row.id, row]));
  const cartRows = [];
  for (const item of cart) {
    const product = byId.get(item.productId);
    if (!product) continue;
    cartRows.push({
      productId: product.id,
      name: product.name,
      price: product.price,
      stock_qty: product.stock_qty,
      image_path: product.image_path,
      quantity: Math.min(item.quantity, product.stock_qty)
    });
  }
  return cartRows;
}

function persistCartRows(req, cartRows) {
  req.session.cart = cartRows.map((row) => ({
    productId: row.productId,
    quantity: row.quantity
  }));
}

function cartJsonPayload(items, total) {
  return {
    ok: true,
    total,
    items: items.map((i) => ({
      productId: i.productId,
      name: i.name,
      price: i.price,
      quantity: i.quantity,
      stock_qty: i.stock_qty,
      lineTotal: i.lineTotal,
      image_path: i.image_path
    }))
  };
}

function wantsJsonCart(req) {
  const accept = req.headers.accept || '';
  return accept.includes('application/json') || req.headers['x-requested-with'] === 'XMLHttpRequest';
}

const registerValidators = [
  body('email')
    .trim()
    .notEmpty()
    .withMessage('Укажите email.')
    .isEmail()
    .withMessage('Некорректный формат email.'),
  body('password')
    .isLength({ min: 8 })
    .withMessage('Пароль должен быть не короче 8 символов.')
    .matches(/[a-zA-Zа-яА-ЯёЁ]/)
    .withMessage('Пароль должен содержать хотя бы одну букву.')
    .matches(/\d/)
    .withMessage('Пароль должен содержать хотя бы одну цифру.'),
  body('password_confirm')
    .custom((value, { req }) => value === req.body.password)
    .withMessage('Пароли не совпадают.')
];

function renderRegisterForm(req, res) {
  if (req.session.userId) {
    return res.redirect('/');
  }
  res.render('register', { errors: null, form: {} });
}

app.get('/register', renderRegisterForm);
app.get('/register/', (req, res) => res.redirect(301, '/register'));
app.get('/Register', (req, res) => res.redirect(301, '/register'));

app.post('/register', ...registerValidators, (req, res) => {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    return res.status(422).render('register', {
      errors: errorsForView(result.mapped()),
      form: { email: req.body.email || '' }
    });
  }

  const email = String(req.body.email || '')
    .trim()
    .toLowerCase();
  const plainPassword = req.body.password;
  if (typeof plainPassword !== 'string' || plainPassword.length < 8) {
    return res.status(422).render('register', {
      errors: { password: { msg: 'Укажите пароль не короче 8 символов.' } },
      form: { email: req.body.email || '' }
    });
  }

  const passwordHash = bcrypt.hashSync(plainPassword, 12);

  let newUserId;
  try {
    const info = db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)').run(email, passwordHash);
    newUserId = info.lastInsertRowid;
  } catch (err) {
    const isUnique =
      (err && err.code === 'SQLITE_CONSTRAINT_UNIQUE') ||
      (err && String(err.message || '').includes('UNIQUE constraint failed'));
    if (isUnique) {
      return res.status(422).render('register', {
        errors: {
          email: { msg: 'Пользователь с таким email уже зарегистрирован. Войдите или укажите другой email.' }
        },
        form: { email: req.body.email || '' }
      });
    }
    console.error('REGISTER_DB', err);
    throw err;
  }

  req.session.userId = newUserId;
  setFlash(req, 'success', 'Аккаунт создан. Добро пожаловать — вы можете оформить заказ и сохранить адреса.');
  req.session.save((saveErr) => {
    if (saveErr) {
      console.error('SESSION_SAVE', saveErr);
      return res.status(500).render('500');
    }
    res.redirect(302, '/profile');
  });
});

app.get('/login', (req, res) => {
  if (req.session.userId) {
    return res.redirect('/');
  }
  res.render('login', { errors: null, form: {} });
});
app.get('/login/', (req, res) => res.redirect(301, '/login'));
app.get('/Login', (req, res) => res.redirect(301, '/login'));

app.post(
  '/login',
  [
    body('email').trim().notEmpty().withMessage('Укажите email.').isEmail().withMessage('Некорректный email.'),
    body('password').notEmpty().withMessage('Введите пароль.')
  ],
  (req, res) => {
    const result = validationResult(req);
    if (!result.isEmpty()) {
      return res.status(422).render('login', {
        errors: errorsForView(result.mapped()),
        form: { email: req.body.email || '' }
      });
    }

    const email = String(req.body.email || '')
      .trim()
      .toLowerCase();
    const user = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(email);
    const valid = user && bcrypt.compareSync(req.body.password, user.password_hash);

    if (!valid) {
      return res.status(422).render('login', {
        errors: errorsForView({ _form: { msg: 'Неверный email или пароль.' } }),
        form: { email: req.body.email || '' }
      });
    }

    req.session.userId = user.id;
    const nextUrl = safeInternalPath(req.session.afterLoginRedirect, '/');
    delete req.session.afterLoginRedirect;
    setFlash(req, 'success', 'Вы вошли в аккаунт.');
    req.session.save((saveErr) => {
      if (saveErr) {
        console.error('SESSION_SAVE', saveErr);
        return res.status(500).render('500');
      }
      res.redirect(302, nextUrl);
    });
  }
);

app.post('/logout', (req, res) => {
  req.session.destroy((err) => {
    if (err) console.error(err);
    res.redirect('/');
  });
});

app.get('/password-reset', (req, res) => {
  res.render('password-reset', { errors: null, form: {} });
});

app.post(
  '/password-reset',
  [body('email').trim().notEmpty().withMessage('Укажите email.').isEmail().withMessage('Некорректный email.')],
  (req, res) => {
    const result = validationResult(req);
    if (!result.isEmpty()) {
      return res.status(422).render('password-reset', {
        errors: errorsForView(result.mapped()),
        form: { email: req.body.email || '' }
      });
    }

    const email = String(req.body.email || '')
      .trim()
      .toLowerCase();
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);

    if (user) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = hashResetToken(rawToken);
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').run(user.id);
      db.prepare(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)`
      ).run(user.id, tokenHash, expiresAt);

      if (process.env.NODE_ENV !== 'production') {
        req.session.devPasswordResetLink = `/password-reset/confirm?token=${encodeURIComponent(rawToken)}`;
      }
    }

    res.redirect(303, '/password-reset/sent');
  }
);

app.get('/password-reset/sent', (req, res) => {
  const devLink = req.session.devPasswordResetLink || null;
  delete req.session.devPasswordResetLink;
  res.render('password-reset-sent', { devLink });
});

app.get('/password-reset/confirm', (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  if (!token) {
    setFlash(req, 'error', 'Ссылка для сброса пароля недействительна или устарела.');
    return res.redirect('/password-reset');
  }
  res.render('password-reset-confirm', { errors: null, form: {}, token });
});

const resetPasswordConfirmValidators = [
  body('token').trim().notEmpty().withMessage('Отсутствует токен.'),
  body('password')
    .isLength({ min: 8 })
    .withMessage('Пароль должен быть не короче 8 символов.')
    .matches(/[a-zA-Zа-яА-ЯёЁ]/)
    .withMessage('Пароль должен содержать хотя бы одну букву.')
    .matches(/\d/)
    .withMessage('Пароль должен содержать хотя бы одну цифру.'),
  body('password_confirm')
    .custom((value, { req }) => value === req.body.password)
    .withMessage('Пароли не совпадают.')
];

app.post('/password-reset/confirm', ...resetPasswordConfirmValidators, (req, res) => {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    return res.status(422).render('password-reset-confirm', {
      errors: errorsForView(result.mapped()),
      form: {},
      token: req.body.token || ''
    });
  }

  const rawToken = String(req.body.token || '').trim();
  const tokenHash = hashResetToken(rawToken);
  const row = db
    .prepare(
      `SELECT id, user_id FROM password_reset_tokens
       WHERE token_hash = ? AND used_at IS NULL AND expires_at > datetime('now')`
    )
    .get(tokenHash);

  if (!row) {
    return res.status(422).render('password-reset-confirm', {
      errors: errorsForView({ _form: { msg: 'Ссылка недействительна, срок действия истёк или токен уже использован.' } }),
      form: {},
      token: rawToken
    });
  }

  const plainPassword = req.body.password;
  const passwordHash = bcrypt.hashSync(plainPassword, 12);

  const run = db.transaction(() => {
    db.prepare(`UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`).run(
      passwordHash,
      row.user_id
    );
    db.prepare(`UPDATE password_reset_tokens SET used_at = datetime('now') WHERE id = ?`).run(row.id);
  });
  run();

  setFlash(req, 'success', 'Пароль обновлён. Войдите с новым паролем.');
  res.redirect('/login');
});

function loadUserProfile(userId) {
  const user = db.prepare('SELECT id, email, created_at FROM users WHERE id = ?').get(userId);
  const addresses = user
    ? db
        .prepare(
          `SELECT id, country, city, street, house, apartment, postal_code, is_default
           FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC`
        )
        .all(userId)
    : [];
  return { user, addresses };
}

const addressValidators = [
  body('country').trim().notEmpty().withMessage('Укажите страну.').isLength({ max: 120 }),
  body('city').trim().notEmpty().withMessage('Укажите город.').isLength({ max: 120 }),
  body('street').trim().notEmpty().withMessage('Укажите улицу.').isLength({ max: 200 }),
  body('house').trim().notEmpty().withMessage('Укажите дом.').isLength({ max: 32 }),
  body('apartment').optional({ checkFalsy: true }).trim().isLength({ max: 32 }),
  body('postal_code').trim().notEmpty().withMessage('Укажите индекс.').isLength({ max: 20 })
];

function parseAddressDefault(body) {
  return body.is_default === '1' || body.is_default === 'on';
}

/** Express не считает /path и /path/ одним маршрутом — без редиректа даёт 404 */
app.get('/profile/', (req, res) => res.redirect(301, '/profile'));
app.get('/orders/', (req, res) => res.redirect(301, '/orders'));
app.get('/checkout/', (req, res) => res.redirect(301, '/checkout'));
app.get('/catalog/', (req, res) => res.redirect(301, '/catalog'));
app.get('/cart/', (req, res) => res.redirect(301, '/cart'));

app.get('/profile', requireAuth, (req, res) => {
  const { user, addresses } = loadUserProfile(req.session.userId);
  if (!user) {
    req.session.destroy(() => {});
    return res.redirect('/login');
  }
  res.render('profile', { user, addresses, errors: null, form: {} });
});

app.post('/profile/addresses', requireAuth, ...addressValidators, (req, res) => {
  const userId = req.session.userId;
  const result = validationResult(req);
  if (!result.isEmpty()) {
    const { user, addresses } = loadUserProfile(userId);
    return res.status(422).render('profile', {
      user,
      addresses,
      errors: errorsForView(result.mapped()),
      form: req.body
    });
  }

  const isDefault = parseAddressDefault(req.body);
  const country = String(req.body.country).trim();
  const city = String(req.body.city).trim();
  const street = String(req.body.street).trim();
  const house = String(req.body.house).trim();
  const apartment = req.body.apartment ? String(req.body.apartment).trim() : '';
  const postal_code = String(req.body.postal_code).trim();

  const run = db.transaction(() => {
    if (isDefault) {
      db.prepare(
        `UPDATE addresses SET is_default = 0, updated_at = datetime('now') WHERE user_id = ?`
      ).run(userId);
    }
    db.prepare(
      `INSERT INTO addresses (user_id, country, city, street, house, apartment, postal_code, is_default, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
    ).run(
      userId,
      country,
      city,
      street,
      house,
      apartment || null,
      postal_code,
      isDefault ? 1 : 0
    );
  });
  run();

  setFlash(req, 'success', 'Адрес добавлен.');
  res.redirect('/profile');
});

app.get('/profile/addresses/:id(\\d+)/edit', requireAuth, (req, res) => {
  const userId = req.session.userId;
  const address = db
    .prepare('SELECT * FROM addresses WHERE id = ? AND user_id = ?')
    .get(req.params.id, userId);
  if (!address) {
    return res.status(404).render('404');
  }
  const user = db.prepare('SELECT id, email FROM users WHERE id = ?').get(userId);
  res.render('profile-address-edit', { user, address, errors: null });
});

app.post('/profile/addresses/:id(\\d+)/update', requireAuth, ...addressValidators, (req, res) => {
  const userId = req.session.userId;
  const addressId = Number(req.params.id);
  const existing = db.prepare('SELECT id FROM addresses WHERE id = ? AND user_id = ?').get(addressId, userId);
  if (!existing) {
    return res.status(404).render('404');
  }

  const result = validationResult(req);
  if (!result.isEmpty()) {
    const address = db.prepare('SELECT * FROM addresses WHERE id = ? AND user_id = ?').get(addressId, userId);
    const user = db.prepare('SELECT id, email FROM users WHERE id = ?').get(userId);
    return res.status(422).render('profile-address-edit', {
      user,
      address: { ...address, ...req.body, id: addressId },
      errors: errorsForView(result.mapped())
    });
  }

  const isDefault = parseAddressDefault(req.body);
  const country = String(req.body.country).trim();
  const city = String(req.body.city).trim();
  const street = String(req.body.street).trim();
  const house = String(req.body.house).trim();
  const apartment = req.body.apartment ? String(req.body.apartment).trim() : '';
  const postal_code = String(req.body.postal_code).trim();

  const run = db.transaction(() => {
    if (isDefault) {
      db.prepare(`UPDATE addresses SET is_default = 0, updated_at = datetime('now') WHERE user_id = ?`).run(userId);
    }
    db.prepare(
      `UPDATE addresses SET country = ?, city = ?, street = ?, house = ?, apartment = ?, postal_code = ?, is_default = ?, updated_at = datetime('now')
       WHERE id = ? AND user_id = ?`
    ).run(
      country,
      city,
      street,
      house,
      apartment || null,
      postal_code,
      isDefault ? 1 : 0,
      addressId,
      userId
    );
  });
  run();

  setFlash(req, 'success', 'Адрес обновлён.');
  res.redirect('/profile');
});

app.post('/profile/addresses/:id(\\d+)/delete', requireAuth, (req, res) => {
  const userId = req.session.userId;
  const addressId = Number(req.params.id);
  const addr = db.prepare('SELECT id, is_default FROM addresses WHERE id = ? AND user_id = ?').get(addressId, userId);
  if (!addr) {
    setFlash(req, 'error', 'Адрес не найден.');
    return res.redirect('/profile');
  }

  db.prepare('DELETE FROM addresses WHERE id = ? AND user_id = ?').run(addressId, userId);

  if (addr.is_default) {
    const nextAddr = db
      .prepare('SELECT id FROM addresses WHERE user_id = ? ORDER BY id ASC LIMIT 1')
      .get(userId);
    if (nextAddr) {
      db.prepare(`UPDATE addresses SET is_default = 1, updated_at = datetime('now') WHERE id = ?`).run(nextAddr.id);
    }
  }

  setFlash(req, 'success', 'Адрес удалён.');
  res.redirect('/profile');
});

app.post('/profile/addresses/:id(\\d+)/default', requireAuth, (req, res) => {
  const userId = req.session.userId;
  const addressId = Number(req.params.id);
  const addr = db.prepare('SELECT id FROM addresses WHERE id = ? AND user_id = ?').get(addressId, userId);
  if (!addr) {
    setFlash(req, 'error', 'Адрес не найден.');
    return res.redirect('/profile');
  }

  const run = db.transaction(() => {
    db.prepare(`UPDATE addresses SET is_default = 0, updated_at = datetime('now') WHERE user_id = ?`).run(userId);
    db.prepare(`UPDATE addresses SET is_default = 1, updated_at = datetime('now') WHERE id = ? AND user_id = ?`).run(
      addressId,
      userId
    );
  });
  run();

  setFlash(req, 'success', 'Адрес по умолчанию обновлён.');
  res.redirect('/profile');
});

app.get('/orders', requireAuth, (req, res) => {
  const orders = db
    .prepare(
      `SELECT id, order_number, status, total_amount, created_at
       FROM orders WHERE user_id = ? ORDER BY id DESC`
    )
    .all(req.session.userId);
  res.render('orders', { orders, orderStatusLabel });
});

app.get('/orders/:id(\\d+)/', requireAuth, (req, res) => {
  res.redirect(301, `/orders/${req.params.id}`);
});

app.get('/orders/:id(\\d+)', requireAuth, (req, res) => {
  const orderId = Number(req.params.id);
  const userId = req.session.userId;
  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(orderId, userId);
  if (!order) {
    return res.status(404).render('404');
  }

  const items = db
    .prepare(
      `SELECT product_id, product_name_snapshot, unit_price_snapshot, quantity, line_total
       FROM order_items WHERE order_id = ? ORDER BY id`
    )
    .all(orderId);

  const address = db.prepare('SELECT * FROM addresses WHERE id = ?').get(order.address_id);

  const payments = db
    .prepare(
      `SELECT status, transaction_ref, error_code, created_at FROM payments WHERE order_id = ? ORDER BY id DESC`
    )
    .all(orderId);

  const canPay = order.status === 'PENDING_PAYMENT' || order.status === 'PAYMENT_FAILED';

  res.render('order-detail', {
    order,
    orderStatusLabel: orderStatusLabel(order.status),
    items,
    address,
    payments,
    canPay
  });
});

const checkoutValidators = [
  body('contact_name').trim().notEmpty().withMessage('Укажите имя.').isLength({ max: 120 }),
  body('contact_phone').trim().notEmpty().withMessage('Укажите телефон.').isLength({ min: 6, max: 32 }),
  body('address_id')
    .trim()
    .notEmpty()
    .withMessage('Выберите адрес доставки.')
    .custom((value, { req }) => {
      const id = Number.parseInt(String(value), 10);
      if (!Number.isInteger(id) || id <= 0) return false;
      const row = db.prepare('SELECT id FROM addresses WHERE id = ? AND user_id = ?').get(id, req.session.userId);
      return !!row;
    })
    .withMessage('Выберите адрес из списка.'),
  body('checkout_form_nonce').trim().notEmpty().withMessage('Форма устарела, обновите страницу.')
];

app.get('/checkout', requireAuth, (req, res) => {
  const cartRows = loadCartRows(req);
  persistCartRows(req, cartRows);
  const { items, total } = buildCartView(cartRows);
  if (!items.length) {
    setFlash(req, 'error', 'Корзина пуста — нечего оформлять.');
    return res.redirect('/cart');
  }

  const userId = req.session.userId;
  const addresses = db
    .prepare(
      `SELECT id, country, city, street, house, apartment, postal_code, is_default
       FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC`
    )
    .all(userId);

  const user = db.prepare('SELECT email FROM users WHERE id = ?').get(userId);
  const checkoutFormNonce = crypto.randomUUID();
  req.session.checkoutFormNonce = checkoutFormNonce;

  res.render('checkout', {
    cartItems: items,
    total,
    addresses,
    user,
    errors: null,
    form: {},
    checkoutFormNonce
  });
});

app.post('/checkout', requireAuth, ...checkoutValidators, (req, res) => {
  const userId = req.session.userId;
  const idemMap = req.session.checkoutIdempotencyMap || {};
  const nonce = String(req.body.checkout_form_nonce || '');
  if (nonce && idemMap[nonce]) {
    delete req.session.checkoutFormNonce;
    return res.redirect(`/checkout/payment/${idemMap[nonce]}`);
  }

  const cartRows = loadCartRows(req);
  persistCartRows(req, cartRows);
  const { items, total } = buildCartView(cartRows);

  const nonceOk = req.session.checkoutFormNonce && nonce === req.session.checkoutFormNonce;
  if (!nonceOk) {
    setFlash(req, 'error', 'Форма устарела. Откройте оформление заказа снова.');
    return res.redirect('/checkout');
  }

  const result = validationResult(req);

  if (!items.length) {
    setFlash(req, 'error', 'Корзина пуста.');
    return res.redirect('/cart');
  }

  if (!result.isEmpty()) {
    const addresses = db
      .prepare(
        `SELECT id, country, city, street, house, apartment, postal_code, is_default
         FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC`
      )
      .all(userId);
    const user = db.prepare('SELECT email FROM users WHERE id = ?').get(userId);
    const checkoutFormNonce = crypto.randomUUID();
    req.session.checkoutFormNonce = checkoutFormNonce;
    return res.status(422).render('checkout', {
      cartItems: items,
      total,
      addresses,
      user,
      errors: errorsForView(result.mapped()),
      form: req.body,
      checkoutFormNonce
    });
  }

  const addressId = Number.parseInt(String(req.body.address_id), 10);
  const contact_name = String(req.body.contact_name).trim();
  const contact_phone = String(req.body.contact_phone).trim();

  const linesToInsert = [];
  for (const item of items) {
    const p = db
      .prepare('SELECT id, name, price, stock_qty, is_active FROM products WHERE id = ?')
      .get(item.productId);
    if (!p || !p.is_active || p.stock_qty < item.quantity) {
      setFlash(
        req,
        'error',
        `Товар «${item.name}» недоступен в нужном количестве. Обновите корзину.`
      );
      return res.redirect('/cart');
    }
    linesToInsert.push({
      productId: p.id,
      name: p.name,
      unitPrice: p.price,
      quantity: item.quantity,
      lineTotal: p.price * item.quantity
    });
  }

  const orderTotal = linesToInsert.reduce((s, l) => s + l.lineTotal, 0);
  const orderNumber = generateOrderNumber();

  let newOrderId;
  const run = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO orders (order_number, user_id, address_id, status, total_amount, contact_name, contact_phone, updated_at)
         VALUES (?, ?, ?, 'PENDING_PAYMENT', ?, ?, ?, datetime('now'))`
      ).run(orderNumber, userId, addressId, orderTotal, contact_name, contact_phone);
    newOrderId = info.lastInsertRowid;

    const insItem = db.prepare(
      `INSERT INTO order_items (order_id, product_id, product_name_snapshot, unit_price_snapshot, quantity, line_total)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const l of linesToInsert) {
      insItem.run(newOrderId, l.productId, l.name, l.unitPrice, l.quantity, l.lineTotal);
    }
  });
  run();

  req.session.cart = [];
  req.session.checkoutIdempotencyMap = req.session.checkoutIdempotencyMap || {};
  req.session.checkoutIdempotencyMap[nonce] = newOrderId;
  delete req.session.checkoutFormNonce;

  setFlash(req, 'success', `Заказ ${orderNumber} создан. Оплатите его на следующем шаге.`);
  res.redirect(`/checkout/payment/${newOrderId}`);
});

app.get('/checkout/payment/:orderId(\\d+)/', requireAuth, (req, res) => {
  res.redirect(301, `/checkout/payment/${req.params.orderId}`);
});

app.get('/checkout/payment/:orderId(\\d+)', requireAuth, (req, res) => {
  const orderId = Number(req.params.orderId);
  const userId = req.session.userId;
  const order = db
    .prepare(
      `SELECT id, order_number, status, total_amount, contact_name, contact_phone, created_at, address_id
       FROM orders WHERE id = ? AND user_id = ?`
    )
    .get(orderId, userId);

  if (!order) {
    return res.status(404).render('404');
  }

  if (order.status === 'PAID') {
    setFlash(req, 'success', 'Заказ уже оплачен.');
    return res.redirect(`/orders/${orderId}`);
  }

  if (order.status !== 'PENDING_PAYMENT' && order.status !== 'PAYMENT_FAILED') {
    setFlash(req, 'error', 'Для этого заказа оплата недоступна.');
    return res.redirect(`/orders/${orderId}`);
  }

  const addr = db
    .prepare(
      `SELECT country, city, street, house, apartment, postal_code FROM addresses WHERE id = ? AND user_id = ?`
    )
    .get(order.address_id, userId);

  const payItems = db
    .prepare(
      `SELECT product_name_snapshot AS name, unit_price_snapshot AS unit_price, quantity, line_total
       FROM order_items WHERE order_id = ? ORDER BY id`
    )
    .all(orderId);

  const payIdempotencyKey = crypto.randomUUID();
  req.session.payFormNonceByOrder = req.session.payFormNonceByOrder || {};
  req.session.payFormNonceByOrder[orderId] = payIdempotencyKey;

  res.render('checkout-payment', {
    order,
    orderStatusLabel: orderStatusLabel(order.status),
    address: addr,
    items: payItems,
    payIdempotencyKey
  });
});

app.post('/checkout/payment/:orderId(\\d+)', requireAuth, (req, res) => {
  const orderId = Number(req.params.orderId);
  const userId = req.session.userId;
  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(orderId, userId);

  if (!order) {
    return res.status(404).render('404');
  }

  if (order.status === 'PAID') {
    setFlash(req, 'success', 'Заказ уже оплачен.');
    return res.redirect(`/orders/${orderId}`);
  }

  if (order.status !== 'PENDING_PAYMENT' && order.status !== 'PAYMENT_FAILED') {
    setFlash(req, 'error', 'Оплата для этого заказа недоступна.');
    return res.redirect(`/orders/${orderId}`);
  }

  const expectedNonce = req.session.payFormNonceByOrder && req.session.payFormNonceByOrder[orderId];
  const sentNonce = String(req.body.pay_idempotency_key || '');
  if (!expectedNonce || expectedNonce !== sentNonce) {
    setFlash(req, 'error', 'Сессия оплаты устарела. Откройте страницу оплаты снова.');
    return res.redirect(`/checkout/payment/${orderId}`);
  }

  const idem = String(req.body.pay_idempotency_key || '');
  if (idem) {
    const dup = db
      .prepare(
        `SELECT id FROM payments WHERE order_id = ? AND idempotency_key = ? AND status = 'SUCCESS'`
      )
      .get(orderId, idem);
    if (dup) {
      delete req.session.payFormNonceByOrder[orderId];
      setFlash(req, 'success', 'Платёж уже был подтверждён ранее.');
      return res.redirect(`/orders/${orderId}`);
    }
  }

  const simulate = String(req.body.simulate || '');
  const transactionRef = `sim_${orderId}_${crypto.randomUUID()}`;

  if (simulate === 'fail') {
    db.transaction(() => {
      db.prepare(`UPDATE orders SET status = 'PAYMENT_FAILED', updated_at = datetime('now') WHERE id = ?`).run(orderId);
      db.prepare(
        `INSERT INTO payments (order_id, method, status, transaction_ref, error_code, idempotency_key, updated_at)
         VALUES (?, 'CARD_SIM', 'FAILED', ?, 'SIM_REJECT', NULL, datetime('now'))`
      ).run(orderId, transactionRef);
    })();

    delete req.session.payFormNonceByOrder[orderId];
    setFlash(req, 'error', 'Оплата не прошла (симуляция). Вы можете повторить попытку.');
    return res.redirect(`/checkout/payment/${orderId}`);
  }

  if (simulate !== 'success') {
    setFlash(req, 'error', 'Выберите действие: оплатить или симулировать отказ.');
    return res.redirect(`/checkout/payment/${orderId}`);
  }

  const lines = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);

  try {
    const run = db.transaction(() => {
      for (const line of lines) {
        const row = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get(line.product_id);
        if (!row || row.stock_qty < line.quantity) {
          throw Object.assign(new Error('STOCK'), { code: 'STOCK' });
        }
      }
      for (const line of lines) {
        db.prepare(`UPDATE products SET stock_qty = stock_qty - ?, updated_at = datetime('now') WHERE id = ?`).run(
          line.quantity,
          line.product_id
        );
      }
      db.prepare(`UPDATE orders SET status = 'PAID', updated_at = datetime('now') WHERE id = ?`).run(orderId);
      db.prepare(
        `INSERT INTO payments (order_id, method, status, transaction_ref, error_code, idempotency_key, updated_at)
         VALUES (?, 'CARD_SIM', 'SUCCESS', ?, NULL, ?, datetime('now'))`
      ).run(orderId, transactionRef, idem || null);
    });
    run();
  } catch (e) {
    if (e && e.code === 'STOCK') {
      setFlash(
        req,
        'error',
        'На складе недостаточно товара для завершения оплаты. Обратитесь в поддержку или оформите новый заказ.'
      );
      return res.redirect(`/orders/${orderId}`);
    }
    throw e;
  }

  delete req.session.payFormNonceByOrder[orderId];
  setFlash(req, 'success', `Оплата прошла успешно. Номер заказа: ${order.order_number}`);
  res.redirect(`/orders/${orderId}`);
});

app.get('/', (req, res) => {
  res.render('index');
});

app.get('/catalog', (req, res) => {
  const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const safeQ = rawQ.replace(/[%_]/g, '');
  let products;
  if (safeQ.length > 0) {
    const like = `%${safeQ}%`;
    products = db
      .prepare(
        `SELECT id, name, description, price, is_active, stock_qty, image_path FROM products
         WHERE is_active = 1 AND (name LIKE ? OR description LIKE ?) ORDER BY id DESC`
      )
      .all(like, like);
  } else {
    products = db
      .prepare(
        'SELECT id, name, description, price, is_active, stock_qty, image_path FROM products WHERE is_active = 1 ORDER BY id DESC'
      )
      .all();
  }
  res.render('catalog', { products, searchQuery: rawQ, cartQtyByProductId: cartQtyByProductId(req) });
});

app.get('/products/:id(\\d+)', (req, res) => {
  const product = db
    .prepare(
      'SELECT id, sku, name, description, price, stock_qty, image_path, image_gallery, is_active FROM products WHERE id = ? AND is_active = 1'
    )
    .get(req.params.id);

  if (!product) {
    return res.status(404).render('404');
  }

  const initialQty = cartInitialQtyForProduct(req, product.id, product.stock_qty);
  const productImages = productImageGalleryList(product);
  res.render('product', { product, productImages, initialQty });
});

app.post('/cart/add', (req, res) => {
  const productId = Number(req.body.productId);
  if (!Number.isInteger(productId) || productId <= 0) {
    setFlash(req, 'error', 'Некорректный товар.');
    return res.redirect('/catalog');
  }

  const product = db
    .prepare('SELECT id, name, stock_qty, is_active FROM products WHERE id = ?')
    .get(productId);

  if (!product || !product.is_active) {
    setFlash(req, 'error', 'Товар недоступен.');
    return res.redirect('/catalog');
  }

  if (product.stock_qty < 1) {
    setFlash(req, 'error', 'Товар закончился.');
    return res.redirect('/catalog');
  }

  const rawQty = String(req.body.quantity ?? '').trim();
  const parsed = rawQty === '' ? 0 : Number.parseInt(rawQty, 10);
  const requested = Number.isFinite(parsed) ? parsed : 0;

  const cart = getSessionCart(req);
  const idx = cart.findIndex((item) => item.productId === productId);

  if (requested < 1) {
    if (idx !== -1) {
      cart.splice(idx, 1);
      setFlash(req, 'success', `«${product.name}» убран из корзины.`);
    } else {
      setFlash(
        req,
        'error',
        'Сначала выберите количество кнопками «+» / «−» (минимум 1 шт.).'
      );
    }
    return res.redirect(safeShopReferrerPath(req, '/catalog'));
  }

  const finalQty = Math.min(requested, product.stock_qty);
  if (idx === -1) {
    cart.push({ productId, quantity: finalQty });
  } else {
    cart[idx].quantity = finalQty;
  }

  setFlash(req, 'success', `«${product.name}» в корзине: ${finalQty} шт.`);
  res.redirect(safeShopReferrerPath(req, '/cart'));
});

app.post('/cart/set-quantity', (req, res) => {
  const asJson = wantsJsonCart(req);
  const productId = Number(req.body.productId);
  if (!Number.isInteger(productId) || productId <= 0) {
    if (asJson) return res.status(400).json({ ok: false, error: 'INVALID_PRODUCT' });
    setFlash(req, 'error', 'Некорректный товар.');
    return res.redirect('/cart');
  }

  const product = db
    .prepare('SELECT id, name, stock_qty, is_active FROM products WHERE id = ?')
    .get(productId);

  if (!product || !product.is_active) {
    const cart = getSessionCart(req);
    req.session.cart = cart.filter((item) => item.productId !== productId);
    const cartRows = loadCartRows(req);
    persistCartRows(req, cartRows);
    const { items, total } = buildCartView(cartRows);
    if (asJson) return res.json(cartJsonPayload(items, total));
    setFlash(req, 'error', 'Товар больше недоступен, позиция удалена из корзины.');
    return res.redirect('/cart');
  }

  const parsedQty = Number.parseInt(String(req.body.quantity ?? ''), 10);
  const qty = Number.isFinite(parsedQty) ? parsedQty : 0;

  const cart = getSessionCart(req);
  const idx = cart.findIndex((item) => item.productId === productId);

  if (qty <= 0) {
    if (idx !== -1) cart.splice(idx, 1);
    const cartRows = loadCartRows(req);
    persistCartRows(req, cartRows);
    const { items, total } = buildCartView(cartRows);
    if (asJson) return res.json(cartJsonPayload(items, total));
    setFlash(req, 'success', 'Позиция удалена из корзины.');
    return res.redirect('/cart');
  }

  const finalQty = Math.min(qty, product.stock_qty);
  if (idx === -1) {
    cart.push({ productId, quantity: finalQty });
  } else {
    cart[idx].quantity = finalQty;
  }

  const cartRows = loadCartRows(req);
  persistCartRows(req, cartRows);
  const { items, total } = buildCartView(cartRows);

  if (asJson) return res.json(cartJsonPayload(items, total));
  setFlash(req, 'success', `Количество «${product.name}» обновлено: ${finalQty} шт.`);
  res.redirect('/cart');
});

app.get('/cart', (req, res) => {
  const cartRows = loadCartRows(req);
  persistCartRows(req, cartRows);
  const { items, total } = buildCartView(cartRows);
  res.render('cart', { cartItems: items, total });
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.use(express.static(path.join(__dirname, '..', 'public')));

app.use((req, res) => {
  res.status(404).render('404');
});

app.use((err, req, res, next) => {
  console.error(err);
  if (req.headers.accept && req.headers.accept.includes('application/json')) {
    res
      .status(500)
      .json({ code: 'INTERNAL_ERROR', message: 'Произошла непредвиденная ошибка. Попробуйте позже.' });
  } else {
    res.status(500).render('500');
  }
});

function buildHttpsLocation(req, httpsPort) {
  const host = req.headers.host || '';
  const hostname = host.split(':')[0] || 'localhost';
  const p = Number(httpsPort);
  const omitPort = p === 443;
  const authority = omitPort ? hostname : `${hostname}:${p}`;
  return `https://${authority}${req.url || '/'}`;
}

let server;
if (useTls) {
  let credentials;
  try {
    credentials = {
      key: fs.readFileSync(HTTPS_KEY_PATH),
      cert: fs.readFileSync(HTTPS_CERT_PATH)
    };
  } catch (e) {
    console.error('TLS: не удалось прочитать HTTPS_KEY_PATH / HTTPS_CERT_PATH:', e.message);
    process.exit(1);
  }
  server = https.createServer(credentials, app);
} else {
  server = http.createServer(app);
}

server.listen(PORT, () => {
  const proto = useTls ? 'https' : 'http';
  console.log(`Store app listening on ${proto}://localhost:${PORT}`);
  if (useTls) {
    console.log('(TLS включён. Для самоподписанного сертификата браузер покажет предупреждение — это нормально для разработки.)');
  }
});

const HTTPS_REDIRECT_PORT = process.env.HTTPS_REDIRECT_PORT;
if (useTls && HTTPS_REDIRECT_PORT) {
  const rp = Number.parseInt(HTTPS_REDIRECT_PORT, 10);
  if (Number.isInteger(rp) && rp > 0 && rp !== PORT) {
    http
      .createServer((req, res) => {
        res.writeHead(301, { Location: buildHttpsLocation(req, PORT) });
        res.end();
      })
      .listen(rp, () => {
        console.log(`HTTP → HTTPS редирект на порту ${rp} → ${PORT} (TLS)`);
      });
  }
}

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(
      `Порт ${PORT} занят (EADDRINUSE). Варианты:\n` +
        `  • Другой порт:  PORT=3002 node src/server.js\n` +
        `  • Освободить порт:  lsof -i :${PORT}   затем   kill <PID>\n` +
        `  • Или одной строкой:  kill $(lsof -t -i :${PORT})`
    );
    process.exit(1);
  }
  throw err;
});

