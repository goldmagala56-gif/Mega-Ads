// =====================
// CUSTOMER AUTH
// Mirrors seller-auth.js. Passwords are hashed with scrypt via
// data-store.js's hashPassword/verifyPassword — never handled in
// plaintext here or anywhere else.
// =====================
const store = require('./data-store');

async function verifyCustomerCredentials(email, password) {
  if (!email || !password) return null;
  const customer = await store.findCustomerByEmail(email);
  if (!customer) return null;
  const ok = store.verifyPassword(password, customer.password_hash);
  return ok ? customer : null;
}

// For fetch() calls from login.js / checkout — JSON 401, no redirect.
function requireCustomerApi(req, res, next) {
  if (req.session && req.session.customerId) return next();
  return res.status(401).json({ success: false, message: 'Please log in to continue' });
}

// For pages that should bounce an anonymous visitor to the login page.
function requireCustomerPage(req, res, next) {
  if (req.session && req.session.customerId) return next();
  return res.redirect('/login.html');
}

module.exports = { verifyCustomerCredentials, requireCustomerApi, requireCustomerPage };