// =====================
// ADMIN AUTH
// Simple single-admin session login. Good enough for one shop owner;
// if you ever have multiple admin accounts, this is the file to expand
// into a real users table.
// =====================
const bcrypt = require('bcryptjs');

const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';

// Prefer ADMIN_PASSWORD_HASH (generated once via `node hash-password.js
// "your-password"`, per hash-password.js) so the real password never has
// to sit in .env as plaintext at all. ADMIN_PASSWORD is still supported
// as a fallback for anyone who hasn't switched over yet, but it's the
// weaker option — anyone who can read .env sees the actual password,
// not just a hash of it.
let passwordHash;
if (process.env.ADMIN_PASSWORD_HASH) {
  passwordHash = process.env.ADMIN_PASSWORD_HASH;
} else if (process.env.ADMIN_PASSWORD) {
  console.warn(
    '\n\u26A0\uFE0F  Using ADMIN_PASSWORD (plaintext) \u2014 consider switching to ADMIN_PASSWORD_HASH instead.\n' +
    '   Run: node hash-password.js "your-password", then put the result in\n' +
    '   server/.env as ADMIN_PASSWORD_HASH and remove ADMIN_PASSWORD entirely.\n'
  );
  passwordHash = bcrypt.hashSync(process.env.ADMIN_PASSWORD, 10);
} else {
  console.warn(
    '\n\u26A0\uFE0F  Neither ADMIN_PASSWORD_HASH nor ADMIN_PASSWORD is set \u2014 using the default "changeme123".\n' +
    '   Set ADMIN_PASSWORD_HASH in server/.env before this goes anywhere public.\n'
  );
  passwordHash = bcrypt.hashSync('changeme123', 10);
}

function verifyAdminCredentials(username, password) {
  if (username !== ADMIN_USERNAME) return false;
  return bcrypt.compareSync(password || '', passwordHash);
}

// For fetch() calls from admin.js — returns JSON 401 instead of redirecting,
// since a redirect doesn't make sense as a response to an API call.
function requireAdminApi(req, res, next) {
  if (req.session && req.session.isAdmin) return next();
  return res.status(401).json({ success: false, message: 'Not authenticated' });
}

// For the actual admin HTML page — sends the browser to the login page.
function requireAdminPage(req, res, next) {
  if (req.session && req.session.isAdmin) return next();
  return res.redirect('/admin/login.html');
}

module.exports = { verifyAdminCredentials, requireAdminApi, requireAdminPage };