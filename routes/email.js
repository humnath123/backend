const express = require('express');
const router = express.Router();
const pool = require('../Database/pg.js').getPool();
const email = require('../services/email');
const { auth, checkRole } = require('../Middleware/auth');

// Public: unsubscribe from non-essential mail
router.post('/email/unsubscribe', async (req, res) => {
  try {
    const addr = String((req.body || {}).email || '').trim().toLowerCase();
    if (!addr) return res.status(400).json({ status: 'error', code: 400, message: 'email required' });
    await pool.query('INSERT INTO email_unsubscribe (email) VALUES ($1) ON CONFLICT (email) DO NOTHING', [addr]);
    res.json({ status: 'success', code: 200, message: 'Unsubscribed from non-essential email' });
  } catch (e) { res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// Admin: delivery log + queue status
router.get('/email/logs', auth, checkRole(['ADMIN']), async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 100, 500);
    const r = await pool.query('SELECT id, to_email, subject, template, status, provider, error, created_at FROM email_log ORDER BY id DESC LIMIT $1', [limit]);
    res.json({ status: 'success', code: 200, data: r.rows, message: 'Email log' });
  } catch (e) { res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.get('/email/status', auth, checkRole(['ADMIN']), async (req, res) => {
  try {
    const q = await pool.query(`SELECT status, COUNT(*)::int c FROM email_queue GROUP BY status`);
    const sent = await email.sentToday();
    res.json({ status: 'success', code: 200, data: { queue: q.rows, sentToday: sent, dailyLimit: email.DAILY_LIMIT }, message: 'Email status' });
  } catch (e) { res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

module.exports = router;