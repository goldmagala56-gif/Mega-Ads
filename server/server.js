require('dotenv').config();
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const path = require('path');
const axios = require('axios');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const cloudinary = require('cloudinary').v2;
const { verifySellerCredentials, requireSellerApi, requireSellerPage } = require('./seller-auth');
const { verifyCustomerCredentials, requireCustomerApi } = require('./customer-auth');

const store = require('./data-store');
const { verifyAdminCredentials, requireAdminApi, requireAdminPage } = require('./admin-auth');

const app = express();
app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      "script-src": ["'self'", "'unsafe-inline'"],
      "script-src-attr": ["'self'", "'unsafe-inline'"],
      "img-src": ["'self'", "data:", "https://res.cloudinary.com"],
    },
  },
}));
app.use(express.json());

const FLW_SECRET_KEY = process.env.FLW_SECRET_KEY || '';
const FLW_PUBLIC_KEY = process.env.FLW_PUBLIC_KEY || '';

if (!FLW_SECRET_KEY || !FLW_PUBLIC_KEY) {
  console.warn('\n\u26A0\uFE0F  FLW_SECRET_KEY / FLW_PUBLIC_KEY are not set. Payments will not work until this is done.\n');
}

function generateOrderId() {
  // MA- + 8 random hex characters (uppercase) — e.g. MA-7F3A9C2B
  // crypto.randomBytes is cryptographically random, not time-based,
  // so two orders placed in the same millisecond can never collide.
  const random = crypto.randomBytes(4).toString('hex').toUpperCase();
  return 'MA-' + random;
}

// cloudinary.config({
//   cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
//   api_key: process.env.CLOUDINARY_API_KEY,
//   api_secret: process.env.CLOUDINARY_API_SECRET,
// });

// =====================
// SESSION SECRET — fail-safe instead of a fixed, guessable fallback.
// A hardcoded default ('megaads-dev-secret-change-me') is visible to
// anyone who can see this source (e.g. a public repo) and would let
// them forge admin/seller/customer session cookies. If SESSION_SECRET
// isn't set we generate a random one for THIS PROCESS ONLY — sessions
// just won't survive a restart, which is safe for local dev. Always
// set a real SESSION_SECRET before deploying anywhere public.
// =====================
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.SESSION_SECRET) {
  console.warn(
    '\n\u26A0\uFE0F  SESSION_SECRET is not set \u2014 using a random secret generated for this run only.\n' +
    '   Every session will be invalidated on restart. Set SESSION_SECRET in server/.env before deploying.\n'
  );
}

const isProduction = process.env.NODE_ENV === 'production';

app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    maxAge: 1000 * 60 * 60 * 8,
    secure: isProduction,   // only sent over HTTPS once deployed
    sameSite: 'lax',        // basic CSRF hardening; 'lax' keeps payment-gateway redirects working
  },
}));

// =====================
// RATE LIMITING — login/register endpoints are the ones worth
// brute-forcing, so they get a tighter limit than the rest of the API.
// =====================
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many attempts. Please try again in a few minutes.' },
});

// =====================
// IMAGE UPLOADS — via Cloudinary instead of local disk
// =====================
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });


// =====================
// ADMIN AUTH
// =====================
app.post('/api/admin/login', authLimiter, async (req, res) => {
  const { username, password } = req.body || {};
  if (!(await verifyAdminCredentials(username, password))) {
    return res.status(401).json({ success: false, message: 'Invalid username or password' });
  }
  req.session.isAdmin = true;
  req.session.username = username;
  res.json({ success: true });
});

app.post('/api/admin/change-password', requireAdminApi, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ success: false, message: 'Current and new password are required' });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ success: false, message: 'New password must be at least 6 characters' });
    }
    const ok = await verifyAdminCredentials(req.session.username, currentPassword);
    if (!ok) return res.status(401).json({ success: false, message: 'Current password is incorrect' });

    const newHash = bcrypt.hashSync(newPassword, 10);
    await store.setAdminPasswordHash(newHash);
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.post('/api/admin/logout', (req, res) => {
  req.session.destroy(() => res.json({ success: true }));
});

app.get('/api/admin/session', (req, res) => {
  res.json({ isAdmin: !!(req.session && req.session.isAdmin) });
});

app.post('/api/seller/register', authLimiter, async (req, res) => {
  try {
    const { storeName, email, password, phone, country, description } = req.body || {};
    if (!storeName || !email || !password) {
      return res.status(400).json({ success: false, message: 'Store name, email, and password are required' });
    }
    const existing = await store.findSellerByEmail(email);
    if (existing) return res.status(409).json({ success: false, message: 'An account with that email already exists' });

    const seller = await store.createSeller({ storeName, email, password, phone, country, description });
    req.session.sellerId = seller.id;
    req.session.sellerStoreName = seller.storeName;
    res.json({ success: true, seller });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.post('/api/seller/login', authLimiter, async (req, res) => {
  try {
    const { email, password } = req.body || {};
    const seller = await verifySellerCredentials(email, password);
    if (!seller) return res.status(401).json({ success: false, message: 'Invalid email or password' });
    req.session.sellerId = seller.id;
    req.session.sellerStoreName = seller.store_name;
    res.json({ success: true, seller: { id: seller.id, storeName: seller.store_name, email: seller.email } });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.post('/api/seller/logout', (req, res) => {
  req.session.sellerId = null;
  req.session.sellerStoreName = null;
  res.json({ success: true });
});

app.get('/api/seller/session', (req, res) => {
  res.json({
    isSeller: !!(req.session && req.session.sellerId),
    sellerId: req.session ? req.session.sellerId : null,
    storeName: req.session ? req.session.sellerStoreName : null,
  });
});

app.get('/api/seller/products', requireSellerApi, async (req, res) => {
  try { res.json(await store.getSellerProducts(req.session.sellerId)); }
  catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.post('/api/seller/products', requireSellerApi, async (req, res) => {
  try { res.json({ success: true, product: await store.createSellerProduct(req.session.sellerId, req.body || {}) }); }
  catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.put('/api/seller/products/:id', requireSellerApi, async (req, res) => {
  try {
    const updated = await store.updateSellerProduct(req.session.sellerId, req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ success: false, message: 'Product not found' });
    res.json({ success: true, product: updated });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.delete('/api/seller/products/:id', requireSellerApi, async (req, res) => {
  try {
    const ok = await store.deleteSellerProduct(req.session.sellerId, req.params.id);
    if (!ok) return res.status(404).json({ success: false, message: 'Product not found' });
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.put('/api/seller/settings', requireSellerApi, async (req, res) => {
  try {
    const updated = await store.updateSeller(req.session.sellerId, req.body || {});
    res.json({ success: true, seller: updated });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

// =====================
// CUSTOMER AUTH (NEW)
// This is what login.js now actually talks to, instead of faking
// everything in localStorage. Passwords are hashed server-side via
// data-store.js (scrypt) — never stored or compared in plaintext.
// =====================
app.post('/api/customer/register', authLimiter, async (req, res) => {
  try {
    const { name, email, password, phone } = req.body || {};
    if (!name || !email || !password) {
      return res.status(400).json({ success: false, message: 'Name, email, and password are required' });
    }
    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });
    }
    const existing = await store.findCustomerByEmail(email);
    if (existing) return res.status(409).json({ success: false, message: 'An account with this email already exists' });

    const customer = await store.createCustomer({ name, email, password, phone });
    req.session.customerId = customer.id;
    req.session.customerName = customer.name;
    res.json({ success: true, customer });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.post('/api/customer/login', authLimiter, async (req, res) => {
  try {
    const { email, password } = req.body || {};
    const customer = await verifyCustomerCredentials(email, password);
    if (!customer) return res.status(401).json({ success: false, message: 'Invalid email or password' });
    req.session.customerId = customer.id;
    req.session.customerName = customer.name;
    res.json({ success: true, customer: { id: customer.id, name: customer.name, email: customer.email } });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.post('/api/customer/logout', (req, res) => {
  req.session.customerId = null;
  req.session.customerName = null;
  res.json({ success: true });
});

app.get('/api/customer/session', (req, res) => {
  res.json({
    isCustomer: !!(req.session && req.session.customerId),
    name: req.session ? req.session.customerName : null,
  });
});

// =====================
// PRODUCTS API
// =====================
app.get('/api/products', async (req, res) => {
  try { res.json(await store.getAllProducts()); }
  catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.post('/api/products', requireAdminApi, async (req, res) => {
  try { res.json({ success: true, product: await store.createProduct(req.body || {}) }); }
  catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.put('/api/products/:id', requireAdminApi, async (req, res) => {
  try {
    const updated = await store.updateProduct(req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ success: false, message: 'Product not found' });
    res.json({ success: true, product: updated });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.delete('/api/products/:id', requireAdminApi, async (req, res) => {
  try {
    const ok = await store.deleteProduct(req.params.id);
    if (!ok) return res.status(404).json({ success: false, message: 'Product not found' });
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

// =====================
// HERO SLIDES API
// =====================
app.get('/api/hero', async (req, res) => {
  try { res.json(await store.getHero()); }
  catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.put('/api/hero/:id', requireAdminApi, async (req, res) => {
  try {
    const updated = await store.updateHeroSlide(req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ success: false, message: 'Slide not found' });
    res.json({ success: true, slide: updated });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.get('/api/tiles', async (req, res) => {
  try { res.json(await store.getTiles()); }
  catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.put('/api/tiles/:id', requireAdminApi, async (req, res) => {
  try {
    const updated = await store.updateTile(req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ success: false, message: 'Tile not found' });
    res.json({ success: true, tile: updated });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

// =====================
// ORDERS / PAYMENTS
// Both endpoints below now require a logged-in customer
// (requireCustomerApi) and stamp the order with that customer's id,
// so orders are no longer anonymous and can't be placed by a browser
// with no account at all.
// =====================
app.get('/api/config', (req, res) => {
  res.json({ publicKey: FLW_PUBLIC_KEY });
});

app.post('/api/verify-payment', requireCustomerApi, async (req, res) => {
  const { transaction_id, expected_amount, expected_currency, order } = req.body;

  if (!transaction_id || expected_amount === undefined || !expected_currency) {
    return res.status(400).json({ success: false, message: 'Missing transaction_id, expected_amount, or expected_currency' });
  }
  if (!FLW_SECRET_KEY) {
    return res.status(500).json({ success: false, message: 'Server is missing FLW_SECRET_KEY \u2014 cannot verify payments yet.' });
  }

  try {
    const flwRes = await axios.get(
      `https://api.flutterwave.com/v3/transactions/${transaction_id}/verify`,
      { headers: { Authorization: `Bearer ${FLW_SECRET_KEY}` } }
    );

    const data = flwRes.data.data;
    const amountOk = Math.abs(Number(data.amount) - Number(expected_amount)) < 0.01;
    const currencyOk = data.currency === expected_currency;

    if (data.status === 'successful' && amountOk && currencyOk) {
      const record = {
        id: generateOrderId(),
        method: 'flutterwave',
        transaction_id, flw_status: data.status, amount: data.amount, currency: data.currency,
        order: order || {},
        customer_id: req.session.customerId,
      };
      await store.saveOrder(record);
      return res.json({ success: true, order: record });
    }
    return res.json({
      success: false,
      message: !amountOk ? 'Amount mismatch' : !currencyOk ? 'Currency mismatch' : 'Transaction not successful',
      flw_status: data.status,
    });
  } catch (err) {
    console.error('Verification error:', err.response ? err.response.data : err.message);
    return res.status(502).json({ success: false, message: 'Could not reach Flutterwave to verify this transaction.' });
  }
});

app.post('/api/record-cod-order', requireCustomerApi, async (req, res) => {
  try {
    const { order, amount, currency } = req.body;
    const record = {
      id: generateOrderId(),
      method: 'cash_on_delivery',
      amount, currency, order: order || {},
      customer_id: req.session.customerId,
    };
    await store.saveOrder(record);
    res.json({ success: true, order: record });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.get('/api/orders', requireAdminApi, async (req, res) => {
  try { res.json(await store.readOrders()); }
  catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.get('/api/library', requireAdminApi, async (req, res) => {
  try { res.json(await store.getLibrary()); }
  catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});
app.post('/api/library', requireAdminApi, async (req, res) => {
  try {
    const { url } = req.body || {};
    if (!url) return res.status(400).json({ success: false, message: 'Missing url' });
    await store.addToLibrary(url);
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});
app.delete('/api/library', requireAdminApi, async (req, res) => {
  try { await store.clearLibraryTable(); res.json({ success: true }); }
  catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.post('/api/partnership-application', async (req, res) => {
  try {
    const { business, contact, email, phone, type, message } = req.body || {};
    if (!business || !contact || !email || !type || !message) {
      return res.status(400).json({ success: false, message: 'Missing required fields' });
    }
    const result = await store.savePartnershipApplication({ business, contact, email, phone, type, message });
    res.json({ success: true, id: result.id });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.get('/api/partnership-applications', requireAdminApi, async (req, res) => {
  try { res.json(await store.readPartnershipApplications()); }
  catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.post('/api/contact-message', async (req, res) => {
  try {
    const { name, email, subject, message } = req.body || {};
    if (!name || !email || !subject || !message) {
      return res.status(400).json({ success: false, message: 'Missing required fields' });
    }
    const result = await store.saveContactMessage({ name, email, subject, message });
    res.json({ success: true, id: result.id });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

app.get('/api/contact-messages', requireAdminApi, async (req, res) => {
  try { res.json(await store.readContactMessages()); }
  catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Database error' }); }
});

function requireAdminOrSellerApi(req, res, next) {
  if (req.session && (req.session.isAdmin || req.session.sellerId)) return next();
  return res.status(401).json({ success: false, message: 'Not logged in' });
}

// NOTE: this route used to be defined twice — the second definition was
// dead code (Express only ever runs the first match) and has been removed.
app.post('/api/upload', requireAdminOrSellerApi, upload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, message: 'No file received' });

  const uploadStream = cloudinary.uploader.upload_stream({ folder: 'mega-ads' }, (error, result) => {
    if (error) {
      console.error('Cloudinary upload error:', error);
      return res.status(500).json({ success: false, message: 'Upload failed' });
    }
    res.json({ success: true, url: result.secure_url });
  });
  uploadStream.end(req.file.buffer);
});

// =====================
// ADMIN / SELLER PAGE PROTECTION
// =====================
app.get('/admin', requireAdminPage, (req, res) => res.redirect('/admin/index.html'));
app.get('/admin/', requireAdminPage, (req, res) => res.redirect('/admin/index.html'));
app.get('/admin/index.html', requireAdminPage, (req, res, next) => next());
app.get('/seller', requireSellerPage, (req, res) => res.redirect('/seller/seller.html'));
app.get('/seller/', requireSellerPage, (req, res) => res.redirect('/seller/seller.html'));
app.get('/seller/seller.html', requireSellerPage, (req, res, next) => next());

app.use(express.static(path.join(__dirname, '..')));

const PORT = process.env.PORT || 3000;

store.initStore()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`\n\uD83D\uDE80 Mega Ads running at http://localhost:${PORT}\n`);
    });
  })
  .catch(err => {
    console.error('Failed to initialize database:', err);
    process.exit(1);
  });

async function saveOrderWithUniqueId(orderData) {
  let attempts = 0;
  while (attempts < 5) {
    const id = generateOrderId();
    try {
      await store.saveOrder({ ...orderData, id });
      return id;
    } catch (err) {
      if (err.code === '23505') { attempts++; continue; } // unique_violation — try again
      throw err;
    }
  }
  throw new Error('Could not generate a unique order ID after 5 attempts');
}