// =====================
// ADMIN AUTH
// Simple single-admin session login. Good enough for one shop owner;
// if you ever have multiple admin accounts, this is the file to expand
// into a real users table.
// =====================
const bcrypt = require('bcryptjs');
const store = require('./data-store');

const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';

async function getCurrentPasswordHash() {
  const dbHash = await store.getAdminPasswordHash();
  if (dbHash) return dbHash;
  if (process.env.ADMIN_PASSWORD_HASH) return process.env.ADMIN_PASSWORD_HASH;
  if (process.env.ADMIN_PASSWORD) return bcrypt.hashSync(process.env.ADMIN_PASSWORD, 10);
  return bcrypt.hashSync('changeme123', 10);
}

async function verifyAdminCredentials(username, password) {
  if (username !== ADMIN_USERNAME) return false;
  const hash = await getCurrentPasswordHash();
  return bcrypt.compareSync(password || '', hash);
}

function requireAdminApi(req, res, next) {
  if (req.session && req.session.isAdmin) return next();
  return res.status(401).json({ success: false, message: 'Not authenticated' });
}

function requireAdminPage(req, res, next) {
  if (req.session && req.session.isAdmin) return next();
  return res.redirect('/admin/login.html');
}

module.exports = { verifyAdminCredentials, requireAdminApi, requireAdminPage };