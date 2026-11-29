const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const pool = require('../Database/pg.js').getPool();
const { auth } = require('../Middleware/auth');
const email = require('../services/email');

const ACTIVE = ['PICKED_UP', 'ON_THE_WAY'];
const VALID = ['ASSIGNED', 'PICKED_UP', 'ON_THE_WAY', 'DELIVERED', 'FAILED'];

async function involved(delivery, uid, roleId) {
  if (roleId === 1) return true;
  if (delivery.created_by === uid || delivery.driver_user_id === uid) return true;
  if (delivery.blood_bank_id) {
    const b = await pool.query('SELECT user_id FROM blood_banks WHERE id=$1', [delivery.blood_bank_id]);
    if (b.rows[0] && b.rows[0].user_id === uid) return true;
  }
  return false;
}

async function getDelivery(id) {
  const r = await pool.query('SELECT * FROM deliveries WHERE id=$1', [id]);
  return r.rows[0];
}

async function maybeDelayAlert(d) {
  if (!d.eta || !ACTIVE.includes(d.status) || d.delay_alerted) return;
  if (new Date(d.eta) >= new Date()) return;
  await pool.query('UPDATE deliveries SET delay_alerted=1 WHERE id=$1', [d.id]);
  const u = await pool.query('SELECT email, full_name FROM users WHERE user_id=$1', [d.driver_user_id]).catch(() => ({ rows: [] }));
  if (u.rows[0]) {
    await email.enqueue({ to: u.rows[0].email, template: 'event', essential: true, dedupeKey: `delay:${d.id}`, data: {
      type: 'EVENT_UPDATED', color: '#f9a825', label: 'DELIVERY DELAY', subject: 'Delivery delayed',
      userName: u.rows[0].full_name, eventName: 'Delivery ' + d.id, organizer: 'eBlood', dayDate: '', time: '', venue: '',
      viewLink: `${process.env.APP_BASE_URL}/deliveries/${d.id}`, mapLink: '#', reason: 'ETA passed',
    } });
    await pool.query(`INSERT INTO notifications (user_id,type,title,body) VALUES ($1,'TRANSPORT','Delivery delayed','ETA passed')`, [d.driver_user_id]).catch(() => {});
  }
}

// Create/assign a delivery
router.post('/deliveries', auth, async (req, res) => {
  try {
    const b = req.body || {};
    const code = crypto.randomInt(100000, 1000000).toString();
    const r = await pool.query(
      `INSERT INTO deliveries (request_id, blood_bank_id, driver_user_id, driver_name, driver_phone,
         pickup_lat, pickup_lng, drop_lat, drop_lng, eta, delivery_code, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id, delivery_code, status`,
      [b.request_id || null, b.blood_bank_id || null, b.driver_user_id || null, b.driver_name || null, b.driver_phone || null,
       b.pickup_lat ?? null, b.pickup_lng ?? null, b.drop_lat ?? null, b.drop_lng ?? null, b.eta || null, code, req.user.id]
    );
    res.status(201).json({ status: 'success', code: 201, data: r.rows[0], message: 'Delivery assigned' });
  } catch (e) { console.error('delivery create error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/deliveries
// @desc    List deliveries scoped to the logged-in user
// @access  Private
router.get('/deliveries', auth, async (req, res) => {
  try {
    const { status, limit = 50, offset = 0 } = req.query;
    const uid = req.user.id;
    const roleId = req.user.roleId;
    const where = [];
    const params = [];

    if (status && VALID.includes(status)) {
      params.push(status);
      where.push(`d.status = $${params.length}`);
    }

    // Non-admin users see only their own deliveries
    if (roleId !== 1) {
      params.push(uid);
      where.push(`(d.created_by = $${params.length} OR d.driver_user_id = $${params.length})`);
    }

    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const lim = Math.min(parseInt(limit), 100);
    const off = parseInt(offset);

    const r = await pool.query(
      `SELECT d.*, b.name AS blood_bank_name, u.full_name AS creator_name
       FROM deliveries d
       LEFT JOIN blood_banks b ON b.id = d.blood_bank_id
       LEFT JOIN users u ON u.user_id = d.created_by
       ${whereSql}
       ORDER BY d.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, lim, off]
    );

    res.json({
      status: 'success',
      code: 200,
      data: r.rows,
      total: r.rows.length,
      message: 'Deliveries retrieved successfully'
    });
  } catch (e) {
    console.error('deliveries list error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

router.get('/deliveries/:id', auth, async (req, res) => {
  try {
    const d = await getDelivery(parseInt(req.params.id));
    if (!d) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
    if (!(await involved(d, req.user.id, req.user.roleId))) return res.status(403).json({ status: 'error', code: 403, message: 'Forbidden' });
    await maybeDelayAlert(d);
    res.json({ status: 'success', code: 200, data: d, message: 'Delivery' });
  } catch (e) { res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.put('/deliveries/:id/status', auth, async (req, res) => {
  try {
    const d = await getDelivery(parseInt(req.params.id));
    if (!d) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
    if (!(await involved(d, req.user.id, req.user.roleId))) return res.status(403).json({ status: 'error', code: 403, message: 'Forbidden' });
    const status = (req.body || {}).status;
    if (!VALID.includes(status)) return res.status(400).json({ status: 'error', code: 400, message: 'Invalid status' });
    const r = await pool.query('UPDATE deliveries SET status=$1, updated_at=CURRENT_TIMESTAMP WHERE id=$2 RETURNING id, status', [status, d.id]);
    res.json({ status: 'success', code: 200, data: r.rows[0], message: 'Status updated' });
  } catch (e) { res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// Driver live location (only during active delivery)
router.post('/deliveries/:id/location', auth, async (req, res) => {
  try {
    const d = await getDelivery(parseInt(req.params.id));
    if (!d) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
    if (!(await involved(d, req.user.id, req.user.roleId))) return res.status(403).json({ status: 'error', code: 403, message: 'Forbidden' });
    if (!ACTIVE.includes(d.status)) return res.status(400).json({ status: 'error', code: 400, message: 'Location only during active delivery' });
    const { lat, lng } = req.body || {};
    await pool.query('INSERT INTO delivery_locations (delivery_id, lat, lng) VALUES ($1,$2,$3)', [d.id, lat, lng]);
    res.json({ status: 'success', code: 200, message: 'Location recorded' });
  } catch (e) { res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.get('/deliveries/:id/location', auth, async (req, res) => {
  try {
    const d = await getDelivery(parseInt(req.params.id));
    if (!d) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
    if (!(await involved(d, req.user.id, req.user.roleId))) return res.status(403).json({ status: 'error', code: 403, message: 'Forbidden' });
    if (!ACTIVE.includes(d.status)) return res.json({ status: 'success', code: 200, data: null, message: 'No live location (inactive)' });
    const r = await pool.query('SELECT lat, lng, recorded_at FROM delivery_locations WHERE delivery_id=$1 ORDER BY recorded_at DESC LIMIT 1', [d.id]);
    res.json({ status: 'success', code: 200, data: r.rows[0] || null, message: 'Live location' });
  } catch (e) { res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// Temperature log
router.post('/deliveries/:id/temperature', auth, async (req, res) => {
  try {
    const d = await getDelivery(parseInt(req.params.id));
    if (!d) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
    if (!(await involved(d, req.user.id, req.user.roleId))) return res.status(403).json({ status: 'error', code: 403, message: 'Forbidden' });
    const value = (req.body || {}).value;
    if (value === undefined) return res.status(400).json({ status: 'error', code: 400, message: 'value required' });
    const log = Array.isArray(d.temperature_log) ? d.temperature_log : [];
    log.push({ value, at: new Date().toISOString() });
    await pool.query('UPDATE deliveries SET temperature_log=$1, updated_at=CURRENT_TIMESTAMP WHERE id=$2', [JSON.stringify(log), d.id]);
    res.json({ status: 'success', code: 200, data: log, message: 'Temperature recorded' });
  } catch (e) { res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

module.exports = router;