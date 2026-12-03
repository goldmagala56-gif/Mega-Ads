// =====================
// LOGIN & REGISTER LOGIC
// Now backed by real server-side accounts (server/customer-auth.js +
// server/data-store.js) instead of a plaintext localStorage list.
// Passwords never touch localStorage — they're sent once, over the
// request body, straight to the server, which hashes them with scrypt.
// =====================

// =====================
// TAB SWITCHING
// =====================
function switchAuthTab(name, btn) {
  document.querySelectorAll('.auth-tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.auth-panel').forEach(p => p.classList.remove('active'));
  if (btn) btn.classList.add('active');
  document.getElementById('panel-' + name).classList.add('active');
}

// =====================
// PASSWORD VISIBILITY TOGGLE
// =====================
function togglePassword(inputId, btn) {
  const input = document.getElementById(inputId);
  if (input.type === 'password') {
    input.type = 'text';
    btn.textContent = '\uD83D\uDD12';
  } else {
    input.type = 'password';
    btn.textContent = '\uD83D\uDC41\uFE0F';
  }
}

// =====================
// PASSWORD STRENGTH METER
// =====================
function checkPasswordStrength(value) {
  const bar = document.getElementById('strengthBar');
  const label = document.getElementById('strengthLabel');

  let score = 0;
  if (value.length >= 6) score++;
  if (value.length >= 10) score++;
  if (/[A-Z]/.test(value)) score++;
  if (/[0-9]/.test(value)) score++;
  if (/[^A-Za-z0-9]/.test(value)) score++;

  const levels = [
    { width: '0%',   color: '#eee',    text: '' },
    { width: '20%',  color: '#e53935', text: 'Very weak' },
    { width: '40%',  color: '#ff6b35', text: 'Weak' },
    { width: '60%',  color: '#ffb300', text: 'Fair' },
    { width: '80%',  color: '#4f8ef7', text: 'Good' },
    { width: '100%', color: '#2e7d32', text: 'Strong' },
  ];

  const lvl = value.length === 0 ? levels[0] : levels[Math.min(score, 5)];
  bar.style.width = lvl.width;
  bar.style.background = lvl.color;
  label.textContent = lvl.text;
}

// =====================
// LOGIN HANDLER — hits the real backend now
// =====================
async function handleLogin(e) {
  e.preventDefault();
  const email = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value;

  if (!email || !password) {
    showToast('\u274C Please fill in all fields');
    return;
  }

  try {
    const res = await fetch('/api/customer/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();

    if (!data.success) {
      showToast('\u274C ' + (data.message || 'Login failed'));
      return;
    }

    showToast('\u2705 Welcome back, ' + data.customer.name + '!');
    setTimeout(() => { window.location.href = 'index.html'; }, 1000);
  } catch (err) {
    console.error(err);
    showToast('\u274C Could not reach the server. Please try again.');
  }
}

// =====================
// REGISTER HANDLER — hits the real backend now
// =====================
async function handleRegister(e) {
  e.preventDefault();

  const name     = document.getElementById('regName').value.trim();
  const phone    = document.getElementById('regPhone').value.trim();
  const email    = document.getElementById('regEmail').value.trim();
  const password = document.getElementById('regPassword').value;
  const confirm  = document.getElementById('regConfirm').value;
  const terms    = document.getElementById('termsCheck').checked;

  if (!name || !phone || !email || !password || !confirm) {
    showToast('\u274C Please fill in all fields');
    return;
  }
  if (password.length < 6) {
    showToast('\u274C Password must be at least 6 characters');
    return;
  }
  if (password !== confirm) {
    showToast('\u274C Passwords do not match');
    return;
  }
  if (!terms) {
    showToast('\u274C Please agree to the Terms of Service');
    return;
  }

  try {
    const res = await fetch('/api/customer/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, phone, email, password }),
    });
    const data = await res.json();

    if (!data.success) {
      showToast('\u274C ' + (data.message || 'Registration failed'));
      return;
    }

    showToast('\u2705 Account created! Welcome, ' + name + '!');
    setTimeout(() => { window.location.href = 'index.html'; }, 1200);
  } catch (err) {
    console.error(err);
    showToast('\u274C Could not reach the server. Please try again.');
  }
}

// =====================
// SOCIAL LOGIN
// The previous version faked a successful login for any provider you
// clicked, which is worse than doing nothing (it hands out a session
// with no real identity behind it). Real OAuth needs provider app
// registration + server-side callback handling, which is a separate
// task — for now this is an honest "not built yet" instead of a fake
// success.
// =====================
function socialLogin(provider) {
  showToast('\uD83D\uDD17 ' + provider + ' login isn\u2019t set up yet \u2014 use email for now.');
}

// =====================
// FORGOT PASSWORD MODAL
// UI-only for now — there's no backend route to actually send a reset
// email yet. This still just walks through the visual steps; wire it up
// to a real /api/customer/forgot-password + email-sending step
// (e.g. via an email provider) before relying on it in production.
// =====================
function openForgotModal() {
  document.getElementById('forgotOverlay').classList.add('open');
  document.getElementById('forgotModal').classList.add('open');
  document.getElementById('forgotStep1').style.display = 'block';
  document.getElementById('forgotStep2').style.display = 'none';
}

function closeForgotModal() {
  document.getElementById('forgotOverlay').classList.remove('open');
  document.getElementById('forgotModal').classList.remove('open');
}

function sendResetLink() {
  const email = document.getElementById('forgotEmail').value.trim();
  if (!email) {
    showToast('\u274C Please enter your email');
    return;
  }
  document.getElementById('forgotSentTo').textContent = email;
  document.getElementById('forgotStep1').style.display = 'none';
  document.getElementById('forgotStep2').style.display = 'block';
}

// =====================
// INIT — check real server session, not localStorage
// =====================
document.addEventListener('DOMContentLoaded', async () => {
  try {
    const res = await fetch('/api/customer/session');
    const data = await res.json();
    if (data.isCustomer) {
      showToast('You are already logged in as ' + data.name);
    }
  } catch (err) {
    console.error('Could not check login session', err);
  }
});