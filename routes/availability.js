const express = require('express');
const router = express.Router();
const { auth } = require('../Middleware/auth');
const availability = require('../services/availability');

// Public search of approved blood banks by group/component/district/distance
router.get('/blood-availability', async (req, res) => {
  try {
    const q = req.query;
    const data = await availability.search({
      blood_group: q.blood_group,
      component: q.component,
      district_id: q.district_id,
      lat: q.lat !== undefined ? parseFloat(q.lat) : undefined,
      lon: q.lon !== undefined ? parseFloat(q.lon) : undefined,
    });
    res.json({ status: 'success', code: 200, data, message: 'Availability' });
  } catch (e) {
    console.error('availability search error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// Notify me when available
router.post('/blood-availability/notify', auth, async (req, res) => {
  try {
    const b = req.body || {};
    const u = await require('../Database/pg.js').getPool().query('SELECT email FROM users WHERE user_id=$1', [req.user.id]);
    const id = await availability.addAlert({ userId: req.user.id, bloodGroup: b.blood_group, component: b.component, districtId: b.district_id, email: u.rows[0].email });
    res.status(201).json({ status: 'success', code: 201, data: { alertId: id }, message: 'We will notify you when available' });
  } catch (e) {
    console.error('availability notify error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

module.exports = router;