require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const db = require('./db');
const { getOverview } = require('./analytics');
const {
  parseCookies,
  checkPassword,
  requireAuthPage,
  requireAuthApi,
  setSessionCookie,
  clearSessionCookie,
} = require('./auth');

if (!process.env.ADMIN_PASSWORD || !process.env.SESSION_SECRET) {
  console.error(
    'Missing required environment variables. Copy server/.env.example to server/.env and set ADMIN_PASSWORD and SESSION_SECRET.'
  );
  process.exit(1);
}

const app = express();
const PORT = process.env.PORT || 3000;

app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));

// --- very small in-memory rate limiter for the public ingestion endpoint ---
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 120;
const hits = new Map();
function rateLimit(req, res, next) {
  const ip = req.ip || 'unknown';
  const now = Date.now();
  const entry = hits.get(ip) || { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
  if (now > entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + RATE_LIMIT_WINDOW_MS;
  }
  entry.count += 1;
  hits.set(ip, entry);
  if (entry.count > RATE_LIMIT_MAX) {
    return res.status(429).json({ error: 'rate_limited' });
  }
  next();
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of hits) {
    if (now > entry.resetAt) hits.delete(ip);
  }
}, RATE_LIMIT_WINDOW_MS).unref();

// --- validation helpers ---
const ID_RE = /^[a-zA-Z0-9-]{1,64}$/;
const ALLOWED_TYPES = new Set(['pageview', 'click', 'scroll']);

function isValidId(v) {
  return typeof v === 'string' && ID_RE.test(v);
}

// --- ingestion endpoint ---
app.post('/api/track', rateLimit, (req, res) => {
  const { visitorId, sessionId, type, label, value } = req.body || {};

  if (!isValidId(visitorId) || !isValidId(sessionId) || !ALLOWED_TYPES.has(type)) {
    return res.status(400).json({ error: 'invalid_payload' });
  }
  const safeLabel = typeof label === 'string' ? label.slice(0, 120) : null;
  const safeValue = value === undefined || value === null ? null : String(value).slice(0, 40);
  const now = Date.now();

  const insertVisitor = db.prepare(
    `INSERT INTO visitors (id, first_seen) VALUES (?, ?)
     ON CONFLICT(id) DO NOTHING`
  );
  const insertSession = db.prepare(
    `INSERT INTO sessions (id, visitor_id, started_at, last_seen_at, max_scroll_pct) VALUES (?, ?, ?, ?, 0)
     ON CONFLICT(id) DO NOTHING`
  );
  const touchSession = db.prepare(
    `UPDATE sessions SET last_seen_at = ? WHERE id = ?`
  );
  const bumpScroll = db.prepare(
    `UPDATE sessions SET max_scroll_pct = MAX(max_scroll_pct, ?) WHERE id = ?`
  );
  const insertEvent = db.prepare(
    `INSERT INTO events (session_id, visitor_id, type, label, value, created_at) VALUES (?, ?, ?, ?, ?, ?)`
  );

  const tx = db.transaction(() => {
    insertVisitor.run(visitorId, now);
    insertSession.run(sessionId, visitorId, now, now);
    touchSession.run(now, sessionId);
    if (type === 'scroll' && safeValue && !Number.isNaN(Number(safeValue))) {
      bumpScroll.run(Number(safeValue), sessionId);
    }
    insertEvent.run(sessionId, visitorId, type, safeLabel, safeValue, now);
  });

  try {
    tx();
  } catch (err) {
    return res.status(500).json({ error: 'internal_error' });
  }

  res.status(204).end();
});

// --- admin auth ---
app.use(express.urlencoded({ extended: false }));

app.get('/admin/login', (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

app.post('/admin/login', (req, res) => {
  const { password } = req.body || {};
  if (checkPassword(password)) {
    setSessionCookie(res);
    return res.redirect('/admin');
  }
  res.redirect('/admin/login?error=1');
});

app.post('/admin/logout', (req, res) => {
  clearSessionCookie(res);
  res.redirect('/admin/login');
});

app.get('/admin', requireAuthPage, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

app.get('/api/stats', requireAuthApi, (req, res) => {
  try {
    res.json(getOverview());
  } catch (err) {
    res.status(500).json({ error: 'internal_error' });
  }
});

// --- static site (the tool itself) ---
const SITE_ROOT = path.join(__dirname, '..');
app.use(express.static(SITE_ROOT, { index: 'designTokenStudio.html' }));

app.listen(PORT, () => {
  console.log(`Design Token Studio server listening on http://localhost:${PORT}`);
  console.log(`Admin dashboard: http://localhost:${PORT}/admin`);
});
