const crypto = require('crypto');

const COOKIE_NAME = 'dts_admin_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

function getSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error('SESSION_SECRET is not set. Refusing to start without it.');
  }
  return secret;
}

function sign(value) {
  const hmac = crypto.createHmac('sha256', getSecret());
  hmac.update(value);
  return hmac.digest('hex');
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  header.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  });
  return out;
}

function createSessionCookieValue() {
  const expiry = Date.now() + SESSION_TTL_MS;
  const payload = String(expiry);
  const signature = sign(payload);
  return `${payload}.${signature}`;
}

function isValidSessionCookie(value) {
  if (!value) return false;
  const dot = value.lastIndexOf('.');
  if (dot === -1) return false;
  const payload = value.slice(0, dot);
  const signature = value.slice(dot + 1);
  const expected = sign(payload);
  const sigBuf = Buffer.from(signature, 'hex');
  const expBuf = Buffer.from(expected, 'hex');
  if (sigBuf.length !== expBuf.length) return false;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return false;
  const expiry = Number(payload);
  if (!Number.isFinite(expiry)) return false;
  return Date.now() < expiry;
}

function checkPassword(submitted) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) {
    throw new Error('ADMIN_PASSWORD is not set. Refusing to start without it.');
  }
  const submittedBuf = Buffer.from(String(submitted || ''));
  const expectedBuf = Buffer.from(String(expected));
  // Pad to equal length before comparing so timingSafeEqual never throws on length mismatch,
  // while still failing the comparison (avoids leaking length via early-exit exceptions).
  const maxLen = Math.max(submittedBuf.length, expectedBuf.length, 1);
  const a = Buffer.alloc(maxLen);
  const b = Buffer.alloc(maxLen);
  submittedBuf.copy(a);
  expectedBuf.copy(b);
  return crypto.timingSafeEqual(a, b) && submittedBuf.length === expectedBuf.length;
}

function requireAuthPage(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  if (isValidSessionCookie(cookies[COOKIE_NAME])) return next();
  res.redirect('/admin/login');
}

function requireAuthApi(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  if (isValidSessionCookie(cookies[COOKIE_NAME])) return next();
  res.status(401).json({ error: 'unauthorized' });
}

function setSessionCookie(res) {
  const value = createSessionCookieValue();
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(value)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(
      SESSION_TTL_MS / 1000
    )}${secure}`
  );
}

function clearSessionCookie(res) {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`
  );
}

module.exports = {
  COOKIE_NAME,
  parseCookies,
  checkPassword,
  requireAuthPage,
  requireAuthApi,
  setSessionCookie,
  clearSessionCookie,
};
