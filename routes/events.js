const express = require('express');
const router = express.Router();
const { body, param, validationResult } = require('express-validator');
const pool = require('../Database/pg.js').getPool();
const { auth, checkRole } = require('../Middleware/auth');

const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ status: 'error', code: 400, message: 'Validation failed', details: errors.array() });
  next();
};

const EVENT_STATUSES = ['DRAFT', 'PUBLISHED', 'CANCELLED', 'COMPLETED'];

router.post('/', [
  auth, checkRole(['HOSPITAL', 'NGO', 'ORGANIZATION', 'ADMIN']),
  body('title').notEmpty().withMessage('Event title required'),
  body('description').notEmpty().withMessage('Event description required'),
  body('category').notEmpty().withMessage('Category required'),
  body('date').notEmpty().withMessage('Event date required'),
  body('venue').notEmpty().withMessage('Venue required'),
  body('organizer').notEmpty().withMessage('Organizer required'),
], handleValidationErrors, async (req, res) => {
  try {
    const b = req.body || {};
    const r = await pool.query(
      `INSERT INTO events (title, description, banner, category, date, start_time, end_time, venue, address, province, district, municipality, ward, gps, contact_person, contact_phone, target_groups, capacity, registration_deadline, eligibility_info, organizer, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,'DRAFT') RETURNING event_id`,
      [b.title, b.description, b.banner || null, b.category, b.date, b.startTime || null, b.endTime || null, b.venue, b.address || null, b.province || null, b.district || null, b.municipality || null, b.ward || 0, b.gps || null, b.contactPerson || null, b.contactPhone || null, b.targetGroups || null, b.capacity || 0, b.registrationDeadline || null, b.eligibilityInfo || null, b.organizer]
    );
    res.status(201).json({ status: 'success', code: 201, data: { eventId: r.rows[0].event_id, status: 'DRAFT' }, message: 'Event created' });
  } catch (e) { console.error('create event:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error creating event' }); }
});

router.get('/', async (req, res) => {
  try {
    const where = [];
    const params = [];
    if (req.query.status) { params.push(req.query.status); where.push(`status = $${params.length}`); }
    if (req.query.category) { params.push(req.query.category); where.push(`category = $${params.length}`); }
    if (req.query.district) { params.push(req.query.district); where.push(`district = $${params.length}`); }
    if (req.query.search) { params.push(`%${req.query.search}%`); where.push(`title ILIKE $${params.length}`); }
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    const offset = parseInt(req.query.offset) || 0;
    const sql = `SELECT * FROM events ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY date DESC LIMIT ${limit} OFFSET ${offset}`;
    const r = await pool.query(sql, params);
    res.json({ status: 'success', code: 200, data: { events: r.rows, total: r.rows.length }, message: 'Events retrieved' });
  } catch (e) { console.error('get events:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error retrieving events' }); }
});

router.get('/upcoming', async (req, res) => {
  try {
    const r = await pool.query(`SELECT * FROM events WHERE status='PUBLISHED' AND date >= CURRENT_DATE ORDER BY date ASC LIMIT 50`);
    res.json({ status: 'success', code: 200, data: { events: r.rows, total: r.rows.length }, message: 'Upcoming events retrieved' });
  } catch (e) { console.error('upcoming:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.get('/ngo/:ngoId', async (req, res) => {
  try {
    const r = await pool.query(`SELECT * FROM events WHERE organizer = $1 ORDER BY date DESC`, [req.params.ngoId]);
    res.json({ status: 'success', code: 200, data: { events: r.rows, total: r.rows.length }, message: 'NGO events retrieved' });
  } catch (e) { console.error('ngo events:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.get('/:eventId', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM events WHERE event_id=$1', [req.params.eventId]);
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Event not found' });
    res.json({ status: 'success', code: 200, data: { event: r.rows[0] }, message: 'Event retrieved' });
  } catch (e) { console.error('get event:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.put('/:eventId/status', [auth, checkRole(['HOSPITAL', 'NGO', 'ORGANIZATION', 'ADMIN']), body('status').isIn(EVENT_STATUSES)], handleValidationErrors, async (req, res) => {
  try {
    const r = await pool.query('UPDATE events SET status=$1, updated_at=CURRENT_TIMESTAMP WHERE event_id=$2 RETURNING event_id', [req.body.status, req.params.eventId]);
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Event not found' });
    res.json({ status: 'success', code: 200, data: { eventId: r.rows[0].event_id, status: req.body.status }, message: 'Status updated' });
  } catch (e) { console.error('update status:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.put('/:eventId/register', auth, async (req, res) => {
  try {
    const r = await pool.query(`INSERT INTO camp_registrations (event_id, user_id, status) VALUES ($1,$2,'REGISTERED') RETURNING registration_id`, [req.params.eventId, req.user.id]);
    res.status(201).json({ status: 'success', code: 201, data: { registrationId: r.rows[0].registration_id, eventId: req.params.eventId }, message: 'Registered' });
  } catch (e) { console.error('register:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

router.put('/:eventId/cancel-registration', auth, async (req, res) => {
  try {
    await pool.query(`UPDATE camp_registrations SET status='CANCELLED' WHERE event_id=$1 AND user_id=$2`, [req.params.eventId, req.user.id]);
    res.json({ status: 'success', code: 200, data: { eventId: req.params.eventId }, message: 'Cancelled' });
  } catch (e) { console.error('cancel reg:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

module.exports = router;