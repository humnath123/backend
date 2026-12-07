const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const pool = require('../Database/pg.js').getPool();
const { auth, checkRole } = require('../Middleware/auth');

function genCode() {
  return 'EB-' + crypto.randomBytes(4).toString('hex').toUpperCase();
}

// Issue a unique promo code to a donor from a random approved offer.
async function issueDonorCode(donorUserId) {
  const offers = await pool.query(`SELECT id FROM offers WHERE status='APPROVED' AND (expiry IS NULL OR expiry >= CURRENT_DATE) ORDER BY random() LIMIT 1`);
  if (!offers.rows.length) return null;
  const offerId = offers.rows[0].id;
  const code = genCode();
  const r = await pool.query(`INSERT INTO promo_codes (offer_id, donor_user_id, code) VALUES ($1,$2,$3) RETURNING id, code`, [offerId, donorUserId, code]);
  return r.rows[0];
}

// Business registration (PENDING, cannot login until approved)
router.post('/businesses/register', async (req, res) => {
  try {
    const b = req.body || {};
    const bcrypt = require('bcryptjs');
    if (!b.name || !b.official_email || !b.password || b.password.length < 8) return res.status(400).json({ status: 'error', code: 400, message: 'name, official_email, password(8+) required' });
    const email = b.official_email.trim().toLowerCase();
    const hash = await bcrypt.hash(b.password, 12);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const u = await client.query(`INSERT INTO users (username, full_name, email, mobile, password_hash, role, role_id, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,'BUSINESS',7,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING user_id`, ['biz' + Date.now(), b.name, email, b.phone || '0000000000', hash]);
      const o = await client.query(`INSERT INTO businesses (user_id, name, official_email, status) VALUES ($1,$2,$3,'PENDING') RETURNING id`, [u.rows[0].user_id, b.name, email]);
      await client.query('COMMIT');
      res.status(201).json({ status: 'success', code: 201, data: { businessId: o.rows[0].id, status: 'PENDING' }, message: 'Business registered. Awaiting admin approval.' });
    } catch (e) { await client.query('ROLLBACK'); if (e.code === '23505') return res.status(409).json({ status: 'error', code: 409, message: 'Email already registered' }); throw e; } finally { client.release(); }
  } catch (e) { console.error('business register error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// Admin
router.post(
  '/businesses/:id/resubmit',
  auth,
  checkRole(['BUSINESS']),
  async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const owned = await pool.query(
        `SELECT id FROM businesses WHERE id = $1 AND user_id = $2`,
        [id, req.user.id]
      );
      if (!owned.rows.length) {
        return res.status(403).json({
          status: 'error',
          code: 403,
          message: 'You do not own this business registration',
        });
      }
      const b = req.body || {};
      const r = await pool.query(
        `UPDATE businesses
         SET name = COALESCE($1, name),
             official_email = COALESCE($2, official_email),
             status = 'PENDING',
             rejection_reason = NULL,
             reviewed_by = NULL,
             reviewed_at = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $3
         RETURNING id, name, official_email, status`,
        [b.name || null, b.official_email || b.email || null, id]
      );
      res.json({
        status: 'success',
        code: 200,
        data: r.rows[0],
        message: 'Business resubmitted for approval',
      });
    } catch (e) {
      if (e.code === '23505') {
        return res.status(409).json({
          status: 'error',
          code: 409,
          message: 'That official email is already registered',
        });
      }
      console.error('business resubmit error:', e);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Unable to resubmit business',
        detail: e.detail || e.message,
      });
    }
  }
);

router.get('/businesses/admin/pending', auth, checkRole(['ADMIN']), async (req, res) => {
  const r = await pool.query(`SELECT id, name, official_email, status FROM businesses WHERE status='PENDING' ORDER BY created_at`);
  res.json({ status: 'success', code: 200, data: r.rows, message: 'Pending businesses' });
});
router.put('/businesses/admin/:id/approve', auth, checkRole(['ADMIN']), async (req, res) => {
  const r = await pool.query(`UPDATE businesses SET status='APPROVED', reviewed_by=$1, reviewed_at=CURRENT_TIMESTAMP WHERE id=$2 AND status='PENDING' RETURNING id`, [req.user.id, parseInt(req.params.id)]);
  if (!r.rows.length) return res.status(409).json({ status: 'error', code: 409, message: 'Not pending' });
  res.json({ status: 'success', code: 200, data: { id: r.rows[0].id, status: 'APPROVED' }, message: 'Approved' });
});
router.put('/businesses/admin/:id/reject', auth, checkRole(['ADMIN']), async (req, res) => {
  const reason = (req.body || {}).reason;
  if (!reason) return res.status(400).json({ status: 'error', code: 400, message: 'reason required' });
  const r = await pool.query(`UPDATE businesses SET status='REJECTED', rejection_reason=$1, reviewed_by=$2, reviewed_at=CURRENT_TIMESTAMP WHERE id=$3 AND status='PENDING' RETURNING id`, [reason, req.user.id, parseInt(req.params.id)]);
  if (!r.rows.length) return res.status(409).json({ status: 'error', code: 409, message: 'Not pending' });
  res.json({ status: 'success', code: 200, data: { id: r.rows[0].id, status: 'REJECTED' }, message: 'Rejected' });
});

// Business offers
router.post('/offers', auth, checkRole(['BUSINESS']), async (req, res) => {
  try {
    const biz = await pool.query('SELECT id FROM businesses WHERE user_id=$1 AND status=$2', [req.user.id, 'APPROVED']);
    if (!biz.rows.length) return res.status(403).json({ status: 'error', code: 403, message: 'Business not approved' });
    const b = req.body || {};
    if (!b.title) return res.status(400).json({ status: 'error', code: 400, message: 'title required' });
    const r = await pool.query(`INSERT INTO offers (business_id, title, discount, expiry, total_limit, terms) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, status`, [biz.rows[0].id, b.title, b.discount || null, b.expiry || null, b.total_limit || null, b.terms || null]);
    res.status(201).json({ status: 'success', code: 201, data: r.rows[0], message: 'Offer submitted for approval' });
  } catch (e) { res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});
router.get('/offers/mine', auth, checkRole(['BUSINESS']), async (req, res) => {
  const biz = await pool.query('SELECT id FROM businesses WHERE user_id=$1', [req.user.id]);
  if (!biz.rows.length) return res.json({ status: 'success', code: 200, data: [], message: 'No business' });
  const r = await pool.query('SELECT * FROM offers WHERE business_id=$1 ORDER BY id DESC', [biz.rows[0].id]);
  res.json({ status: 'success', code: 200, data: r.rows, message: 'Offers' });
});
router.put('/offers/:id/approve', auth, checkRole(['ADMIN']), async (req, res) => {
  const r = await pool.query(`UPDATE offers SET status='APPROVED', reviewed_by=$1, reviewed_at=CURRENT_TIMESTAMP WHERE id=$2 AND status='PENDING' RETURNING id`, [req.user.id, parseInt(req.params.id)]);
  if (!r.rows.length) return res.status(409).json({ status: 'error', code: 409, message: 'Not pending' });
  res.json({ status: 'success', code: 200, data: { id: r.rows[0].id, status: 'APPROVED' }, message: 'Offer approved' });
});
router.put('/offers/:id/reject', auth, checkRole(['ADMIN']), async (req, res) => {
  const reason = (req.body || {}).reason;
  if (!reason) return res.status(400).json({ status: 'error', code: 400, message: 'reason required' });
  const r = await pool.query(`UPDATE offers SET status='REJECTED', rejection_reason=$1, reviewed_by=$2, reviewed_at=CURRENT_TIMESTAMP WHERE id=$3 AND status='PENDING' RETURNING id`, [reason, req.user.id, parseInt(req.params.id)]);
  if (!r.rows.length) return res.status(409).json({ status: 'error', code: 409, message: 'Not pending' });
  res.json({ status: 'success', code: 200, data: { id: r.rows[0].id, status: 'REJECTED' }, message: 'Rejected' });
});

// @route   GET /api/offers/admin/pending
// @desc    List pending business offers for admin approval
// @access  Private (ADMIN only)
router.get('/offers/admin/pending', auth, checkRole(['ADMIN']), async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT o.id, o.business_id, o.title, o.discount, o.expiry, o.total_limit, o.terms,
              o.status, o.reviewed_by, o.reviewed_at, o.created_at,
              b.name AS business_name, b.official_email
       FROM offers o
       JOIN businesses b ON b.id = o.business_id
       WHERE o.status = 'PENDING'
       ORDER BY o.created_at ASC`
    );
    res.json({
      status: 'success',
      code: 200,
      data: r.rows,
      message: 'Pending offers retrieved successfully'
    });
  } catch (e) {
    console.error('offers admin pending error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// Donor: my codes
router.get('/promo-codes/mine', auth, async (req, res) => {
  const r = await pool.query(`SELECT pc.code, pc.status, pc.issued_at, pc.redeemed_at, o.title, o.discount, o.expiry, o.terms, b.name AS business
    FROM promo_codes pc JOIN offers o ON o.id=pc.offer_id JOIN businesses b ON b.id=o.business_id
    WHERE pc.donor_user_id=$1 ORDER BY pc.id DESC`, [req.user.id]);
  res.json({ status: 'success', code: 200, data: r.rows, message: 'Your promo codes' });
});

// Business: verify + redeem once
router.post('/promo-codes/:code/redeem', auth, checkRole(['BUSINESS']), async (req, res) => {
  try {
    const biz = await pool.query('SELECT id FROM businesses WHERE user_id=$1 AND status=$2', [req.user.id, 'APPROVED']);
    if (!biz.rows.length) return res.status(403).json({ status: 'error', code: 403, message: 'Business not approved' });
    const code = req.params.code;
    const pc = await pool.query('SELECT * FROM promo_codes WHERE code=$1', [code]);
    if (!pc.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Code not found' });
    const row = pc.rows[0];
    const offer = await pool.query('SELECT * FROM offers WHERE id=$1', [row.offer_id]);
    if (offer.rows[0].expiry && new Date(offer.rows[0].expiry) < new Date()) return res.status(400).json({ status: 'error', code: 400, message: 'Offer expired' });
    if (row.status !== 'ISSUED') return res.status(409).json({ status: 'error', code: 409, message: 'Already redeemed' });
    await pool.query(`UPDATE promo_codes SET status='REDEEMED', redeemed_at=CURRENT_TIMESTAMP WHERE id=$1 AND status='ISSUED'`, [row.id]);
    res.json({ status: 'success', code: 200, data: { code, offer: offer.rows[0].title, discount: offer.rows[0].discount }, message: 'Redeemed' });
  } catch (e) { res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// Business: redemption report (no donor private data)
router.get('/offers/:id/redemptions', auth, checkRole(['BUSINESS']), async (req, res) => {
  const biz = await pool.query('SELECT id FROM businesses WHERE user_id=$1 AND status=$2', [req.user.id, 'APPROVED']);
  if (!biz.rows.length) return res.status(403).json({ status: 'error', code: 403, message: 'Business not approved' });
  const r = await pool.query(`SELECT COUNT(*) FILTER (WHERE status='ISSUED')::int issued, COUNT(*) FILTER (WHERE status='REDEEMED')::int redeemed FROM promo_codes WHERE offer_id=$1`, [parseInt(req.params.id)]);
  res.json({ status: 'success', code: 200, data: r.rows[0], message: 'Redemption report' });
});

router._issueDonorCode = issueDonorCode;
module.exports = router;
module.exports.issueDonorCode = issueDonorCode;