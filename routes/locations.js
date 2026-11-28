const express = require('express');
const router = express.Router();
const pool = require('../Database/pg.js').getPool();

router.get('/locations/provinces', async (req, res) => {
  try {
    const r = await pool.query('SELECT id, name FROM provinces ORDER BY id');
    res.json({ status: 'success', code: 200, data: r.rows, message: 'Provinces' });
  } catch (e) { res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.get('/locations/provinces/:id/districts', async (req, res) => {
  try {
    const r = await pool.query('SELECT id, name FROM districts WHERE province_id = $1 ORDER BY name', [parseInt(req.params.id)]);
    res.json({ status: 'success', code: 200, data: r.rows, message: 'Districts' });
  } catch (e) { res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.get('/locations/districts/:id/municipalities', async (req, res) => {
  try {
    const r = await pool.query('SELECT id, name, type, ward_count FROM municipalities WHERE district_id = $1 ORDER BY name', [parseInt(req.params.id)]);
    res.json({ status: 'success', code: 200, data: r.rows, message: 'Municipalities' });
  } catch (e) { res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

module.exports = router;