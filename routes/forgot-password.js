const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const nodemailer = require('nodemailer');
const pool = require('../Database/pg.js').getPool();

const CODE_TTL_MS = 5 * 60 * 1000;
const TOKEN_TTL_MS = 5 * 60 * 1000;
const RESEND_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const GENERIC = { status: 'success', code: 200, message: 'If an account with that email exists, a reset code has been sent.' };

// per-IP throttle (in-memory)
const ipHits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const e = ipHits.get(ip) || { count: 0, reset: now + 15 * 60 * 1000 };
  if (now > e.reset) { e.count = 0; e.reset = now + 15 * 60 * 1000; }
  e.count++;
  ipHits.set(ip, e);
  return e.count > 20;
}

const { renderEmail, FROM } = require('../Utils/emailTemplate');
const transporter = require('../Utils/transporter');

function brandEmail(code, email) {
  const r = renderEmail({ label: 'PASSWORD RESET', heading: 'Reset Your Password', message: `Password reset requested for ${email}. Your code expires in 5 minutes.`, highlight: `Code: ${code}`, highlightKind: 'success' });
  return r.html;
}

// 1) request code
router.post('/forgot-password', async (req, res) => {
  try {
    const email = String((req.body || {}).email || '').trim().toLowerCase();
    const ip = req.ip;
    if (rateLimited(ip)) return res.status(429).json({ status: 'error', code: 429, message: 'Too many requests. Try later.' });
    if (email) {
      const u = await pool.query('SELECT user_id FROM users WHERE LOWER(email) = $1', [email]);
      if (u.rows.length) {
        const last = await pool.query('SELECT resend_after FROM password_resets WHERE email = $1 AND used = 0 ORDER BY id DESC LIMIT 1', [email]);
        const now = new Date();
        if (last.rows.length && new Date(last.rows[0].resend_after) > now) {
          return res.json(GENERIC); // still generic
        }
        const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
        await pool.query('UPDATE password_resets SET used = 1 WHERE email = $1 AND used = 0', [email]);
        await pool.query(
          `INSERT INTO password_resets (email, code_hash, expires_at, resend_after)
           VALUES ($1,$2,$3,$4)`,
          [email, sha256(code), new Date(now.getTime() + CODE_TTL_MS), new Date(now.getTime() + RESEND_MS)]
        );
        const r = renderEmail({ label: 'PASSWORD RESET', heading: 'Reset Your Password', message: `Password reset requested for ${email}. Your code expires in 5 minutes.`, highlight: `Code: ${code}`, highlightKind: 'success' });
        transporter.sendMail({ from: FROM, to: email, subject: 'eBlood password reset code', html: r.html, text: r.text, attachments: r.attachments })
          .catch((e) => console.error('reset email failed:', e.message));
      }
    }
    res.json(GENERIC);
  } catch (e) {
    console.error('forgot-password error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// 2) verify code -> reset token
router.post('/verify-reset-code', async (req, res) => {
  try {
    if (rateLimited(req.ip)) return res.status(429).json({ status: 'error', code: 429, message: 'Too many requests. Try later.' });
    const email = String((req.body || {}).email || '').trim().toLowerCase();
    const code = String((req.body || {}).code || '').trim();
    if (!email || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Invalid or expired code' });
    }
    const r = await pool.query('SELECT * FROM password_resets WHERE email = $1 AND used = 0 ORDER BY id DESC LIMIT 1', [email]);
    if (!r.rows.length) return res.status(400).json({ status: 'error', code: 400, message: 'Invalid or expired code' });
    const row = r.rows[0];
    if (new Date(row.expires_at) < new Date()) return res.status(400).json({ status: 'error', code: 400, message: 'Invalid or expired code' });
    if (row.attempts >= MAX_ATTEMPTS) return res.status(429).json({ status: 'error', code: 429, message: 'Too many attempts. Please request a new reset code.' });
    if (row.code_hash !== sha256(code)) {
      await pool.query('UPDATE password_resets SET attempts = attempts + 1 WHERE id = $1', [row.id]);
      return res.status(400).json({ status: 'error', code: 400, message: 'Invalid or expired code' });
    }
    await pool.query('UPDATE password_resets SET used = 1 WHERE id = $1', [row.id]);
    const token = crypto.randomBytes(32).toString('hex');
    await pool.query('INSERT INTO reset_tokens (email, token_hash, expires_at) VALUES ($1,$2,$3)', [email, sha256(token), new Date(Date.now() + TOKEN_TTL_MS)]);
    res.json({ status: 'success', code: 200, data: { resetToken: token }, message: 'Code verified' });
  } catch (e) {
    console.error('verify-reset-code error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// 3) reset password
router.post('/reset-password', async (req, res) => {
  try {
    if (rateLimited(req.ip)) return res.status(429).json({ status: 'error', code: 429, message: 'Too many requests. Try later.' });
    const resetToken = String((req.body || {}).resetToken || '');
    const newPassword = String((req.body || {}).newPassword || '');
    if (newPassword.length < 8) return res.status(400).json({ status: 'error', code: 400, message: 'Password must be at least 8 characters' });
    const r = await pool.query('SELECT * FROM reset_tokens WHERE token_hash = $1 AND used = 0 ORDER BY id DESC LIMIT 1', [sha256(resetToken)]);
    if (!r.rows.length) return res.status(400).json({ status: 'error', code: 400, message: 'Invalid or expired token' });
    const row = r.rows[0];
    if (new Date(row.expires_at) < new Date()) return res.status(400).json({ status: 'error', code: 400, message: 'Token expired' });
    const hash = await bcrypt.hash(newPassword, 12);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('UPDATE users SET password_hash = $1, token_version = COALESCE(token_version, 0) + 1, updated_at = CURRENT_TIMESTAMP WHERE LOWER(email) = $2', [hash, row.email]);
      await client.query('UPDATE refresh_tokens SET revoked = 1, revoked_at = CURRENT_TIMESTAMP WHERE user_id IN (SELECT user_id FROM users WHERE LOWER(email) = $1) AND revoked = 0', [row.email]);
      await client.query('UPDATE reset_tokens SET used = 1 WHERE id = $1', [row.id]);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    transporter.sendMail({ from: process.env.MAIL_FROM, to: row.email, subject: 'eBlood password changed', html: '<p>Your eBlood password was changed. If this was not you, reset it again.</p>' })
      .catch((e) => console.error('confirm email failed:', e.message));
    res.json({ status: 'success', code: 200, message: 'Password reset successful' });
  } catch (e) {
    console.error('reset-password error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

module.exports = router;