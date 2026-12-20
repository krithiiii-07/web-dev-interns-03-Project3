const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const express = require('express');
const pool = require('../config/db');
const { hashToken, requireAuth } = require('../middleware/auth');

const router = express.Router();
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getSessionTtlSeconds() {
  const configured = Number(process.env.SESSION_TTL_SECONDS || 86400);
  return Number.isInteger(configured) && configured >= 300 ? configured : 86400;
}

async function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + getSessionTtlSeconds() * 1000);
  await pool.execute(
    'INSERT INTO auth_sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)',
    [userId, hashToken(token), expiresAt]
  );
  return { token, expiresAt: expiresAt.toISOString() };
}

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

router.post('/register', async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (
    name.length < 2 ||
    name.length > 100 ||
    !emailPattern.test(email) ||
    password.length < 8 ||
    Buffer.byteLength(password, 'utf8') > 72
  ) {
    return res
      .status(400)
      .json({ error: 'Provide a valid name, email, and password (8-72 bytes)' });
  }

  try {
    const passwordHash = await bcrypt.hash(password, 10);
    const [result] = await pool.execute(
      "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'customer')",
      [name, email, passwordHash]
    );
    const user = { id: result.insertId, name, email, role: 'customer' };
    const session = await createSession(user.id);
    return res.status(201).json({ data: { user, ...session } });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }
    return res.status(500).json({ error: 'Unable to register account' });
  }
});

router.post('/login', async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!emailPattern.test(email) || !password) {
    return res.status(400).json({ error: 'Provide a valid email and password' });
  }

  try {
    const [rows] = await pool.execute(
      'SELECT id, name, email, password_hash, role FROM users WHERE email = ? LIMIT 1',
      [email]
    );
    if (!rows.length || !(await bcrypt.compare(password, rows[0].password_hash))) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const session = await createSession(rows[0].id);
    return res.json({ data: { user: publicUser(rows[0]), ...session } });
  } catch (_error) {
    return res.status(500).json({ error: 'Unable to sign in' });
  }
});

router.post('/logout', requireAuth, async (req, res) => {
  try {
    await pool.execute(
      'UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE token_hash = ? AND revoked_at IS NULL',
      [req.sessionTokenHash]
    );
    return res.status(204).end();
  } catch (_error) {
    return res.status(500).json({ error: 'Unable to sign out' });
  }
});

router.get('/me', requireAuth, (req, res) => {
  return res.json({ data: { user: req.user } });
});

module.exports = router;
