const express = require('express');
const router = express.Router();
const { body, param, query, validationResult } = require('express-validator');
const pool = require('../Database/pg.js').getPool();
const { auth, checkRole } = require('../Middleware/auth');

const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ status: 'error', code: 400, message: 'Validation failed', details: errors.array() });
  next();
};

const CAMP_STATUSES = ['DRAFT', 'PUBLISHED', 'CANCELLED', 'COMPLETED', 'ONGOING'];
const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'];

// @route   POST /api/camps
// @desc    Create a donation camp (uses donation_camps table)
// @access  Private (HOSPITAL/NGO/ORGANIZATION/ADMIN)
router.post('/', [
  auth, checkRole(['HOSPITAL', 'NGO', 'ORGANIZATION', 'ADMIN']),
  body('title').notEmpty().withMessage('Camp title required'),
  body('description').notEmpty().withMessage('Description required'),
  body('camp_date').notEmpty().withMessage('Camp date required'),
  body('start_time').optional().matches(/^([01]?[0-9]|2[0-3]):[0-5][0-9]$/),
  body('end_time').optional().matches(/^([01]?[0-9]|2[0-3]):[0-9][0-9]$/),
  body('venue').notEmpty().withMessage('Venue required'),
  body('address').optional(),
  body('province_id').optional().isInt(),
  body('district_id').optional().isInt(),
  body('municipality_id').optional().isInt(),
  body('ward').optional().isInt(),
  body('gps').optional(),
  body('contact_person').notEmpty().withMessage('Contact person required'),
  body('contact_phone').notEmpty().withMessage('Contact phone required'),
  body('participating_hospital_id').optional().isInt(),
  body('participating_blood_bank_id').optional().isInt(),
  body('organizer_type').isIn(['NGO', 'HOSPITAL', 'BLOOD_BANK', 'ORGANIZATION']).withMessage('Invalid organizer type'),
  body('target_groups').optional().isArray(),
  body('capacity').optional().isInt({ min: 1, max: 500 }),
  body('registration_deadline').optional(),
  body('eligibility_info').optional(),
  body('instructions').optional(),
], handleValidationErrors, async (req, res) => {
  try {
    const b = req.body || {};
    
    // Verify organizer permissions
    if (req.user.roleId === 4) { // NGO
      const n = await pool.query('SELECT status FROM ngos WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [req.user.id]);
      if (!n.rows.length || n.rows[0].status !== 'VERIFIED') {
        return res.status(403).json({ status: 'error', code: 403, message: 'NGO must be verified to publish camps' });
      }
    }
    if (req.user.roleId === 6) { // ORGANIZATION
      const o = await pool.query('SELECT status FROM org_accounts WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [req.user.id]);
      if (!o.rows.length || o.rows[0].status !== 'VERIFIED') {
        return res.status(403).json({ status: 'error', code: 403, message: 'Organization must be verified to publish camps' });
      }
    }

    const r = await pool.query(
      `INSERT INTO donation_camps (
        title, description, banner_url, category, camp_date, start_time, end_time,
        venue, address, province_id, district_id, municipality_id, ward, gps,
        contact_person, contact_phone, participating_hospital_id, participating_blood_bank_id,
        organizer_id, organizer_type, target_groups, capacity, registration_deadline,
        eligibility_info, instructions, status, approval_status
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,'DRAFT','PENDING'
      ) RETURNING camp_id`,
      [b.title, b.description, b.banner_url || null, b.category || 'BLOOD_DONATION', b.camp_date, b.start_time || null, b.end_time || null,
       b.venue, b.address || null, b.province_id || null, b.district_id || null, b.municipality_id || null, b.ward || null, b.gps || null,
       b.contact_person, b.contact_phone, b.participating_hospital_id || null, b.participating_blood_bank_id || null,
       req.user.id, b.organizer_type, b.target_groups || null, b.capacity || 50, b.registration_deadline || null,
       b.eligibility_info || null, b.instructions || null]
    );
    res.status(201).json({ status: 'success', code: 201, data: { campId: r.rows[0].camp_id, status: 'DRAFT', approvalStatus: 'PENDING' }, message: 'Camp created (pending approval)' });
  } catch (e) { console.error('create camp:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error creating camp' }); }
});

// @route   GET /api/camps
// @desc    Get donation camps with filters
// @access  Public
router.get('/', async (req, res) => {
  try {
    const where = [];
    const params = [];
    
    if (req.query.status) { params.push(req.query.status); where.push(`dc.status = $${params.length}`); }
    if (req.query.approval_status) { params.push(req.query.approval_status); where.push(`dc.approval_status = $${params.length}`); }
    if (req.query.category) { params.push(req.query.category); where.push(`dc.category = $${params.length}`); }
    if (req.query.district_id) { params.push(parseInt(req.query.district_id)); where.push(`dc.district_id = $${params.length}`); }
    if (req.query.province_id) { params.push(parseInt(req.query.province_id)); where.push(`dc.province_id = $${params.length}`); }
    if (req.query.organizer_id) { params.push(parseInt(req.query.organizer_id)); where.push(`dc.organizer_id = $${params.length}`); }
    if (req.query.organizer_type) { params.push(req.query.organizer_type); where.push(`dc.organizer_type = $${params.length}`); }
    if (req.query.search) { params.push(`%${req.query.search}%`); where.push(`(dc.title ILIKE $${params.length} OR dc.description ILIKE $${params.length})`); }
    if (req.query.from_date) { params.push(req.query.from_date); where.push(`dc.camp_date >= $${params.length}`); }
    if (req.query.to_date) { params.push(req.query.to_date); where.push(`dc.camp_date <= $${params.length}`); }
    if (req.query.upcoming === 'true') { where.push(`dc.camp_date >= CURRENT_DATE`); }
    
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    const offset = parseInt(req.query.offset) || 0;
    
    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
    params.push(limit, offset);
    
    const sql = `
      SELECT 
        dc.*, 
        p.name as province_name, d.name as district_name, m.name as municipality_name,
        h.name as hospital_name, bb.name as blood_bank_name,
        u.full_name as organizer_name,
        (SELECT COUNT(*) FROM camp_registrations cr WHERE COALESCE(cr.camp_id, cr.event_id) = dc.camp_id AND cr.status IN ('REGISTERED', 'CONFIRMED')) as registered_count
      FROM donation_camps dc
      LEFT JOIN provinces p ON p.id = dc.province_id
      LEFT JOIN districts d ON d.id = dc.district_id
      LEFT JOIN municipalities m ON m.id = dc.municipality_id
      LEFT JOIN hospitals h ON h.id = dc.participating_hospital_id
      LEFT JOIN blood_banks bb ON bb.id = dc.participating_blood_bank_id
      LEFT JOIN users u ON u.user_id = dc.organizer_id
      ${whereSql}
      ORDER BY dc.camp_date ASC
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `;
    
    const r = await pool.query(sql, params);
    
    // Add GeoJSON support
    const events = r.rows.map(camp => ({
      ...camp,
      camp_date: camp.camp_date ? new Date(camp.camp_date).toISOString().split('T')[0] : null,
      registration_deadline: camp.registration_deadline ? new Date(camp.registration_deadline).toISOString() : null,
      created_at: camp.created_at ? new Date(camp.created_at).toISOString() : null,
      updated_at: camp.updated_at ? new Date(camp.updated_at).toISOString() : null,
      geojson: camp.gps ? {
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: camp.gps.split(',').map(c => parseFloat(c.trim())).reverse() // [lng, lat]
        },
        properties: {
          campId: camp.camp_id,
          title: camp.title,
          venue: camp.venue,
          address: camp.address,
          campDate: camp.camp_date,
          status: camp.status,
          registeredCount: camp.registered_count,
          capacity: camp.capacity
        }
      } : null
    }));
    
    // GeoJSON FeatureCollection
    const geojson = {
      type: 'FeatureCollection',
      features: events.filter(e => e.geojson).map(e => e.geojson)
    };
    
    res.json({ 
      status: 'success', 
      code: 200, 
      data: { camps: events, geojson, total: events.length }, 
      message: 'Camps retrieved' 
    });
  } catch (e) { console.error('get camps:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error retrieving camps' }); }
});

// @route   GET /api/camps/calendar
// @desc    Get camps for calendar view (monthly)
// @access  Public
router.get('/calendar', async (req, res) => {
  try {
    const year = parseInt(req.query.year) || new Date().getFullYear();
    const month = parseInt(req.query.month) || new Date().getMonth() + 1;
    
    const startDate = new Date(year, month - 1, 1);
    const endDate = new Date(year, month, 0, 23, 59, 59);
    
    const r = await pool.query(
      `SELECT 
        dc.camp_id, dc.title, dc.camp_date, dc.start_time, dc.end_time, dc.venue, 
        dc.address, dc.status, dc.capacity,
        (SELECT COUNT(*) FROM camp_registrations cr WHERE COALESCE(cr.camp_id, cr.event_id) = dc.camp_id AND cr.status IN ('REGISTERED', 'CONFIRMED')) as registered_count,
        p.name as province_name, d.name as district_name
      FROM donation_camps dc
      LEFT JOIN provinces p ON p.id = dc.province_id
      LEFT JOIN districts d ON d.id = dc.district_id
      WHERE dc.camp_date BETWEEN $1 AND $2
        AND dc.status IN ('PUBLISHED', 'ONGOING', 'COMPLETED')
        AND dc.approval_status = 'APPROVED'
      ORDER BY dc.camp_date ASC, dc.start_time ASC`,
      [startDate.toISOString().split('T')[0], endDate.toISOString().split('T')[0]]
    );
    
    const calendarEvents = r.rows.map(camp => ({
      campId: camp.camp_id,
      title: camp.title,
      date: camp.camp_date ? new Date(camp.camp_date).toISOString().split('T')[0] : null,
      startTime: camp.start_time,
      endTime: camp.end_time,
      venue: camp.venue,
      address: camp.address,
      status: camp.status,
      capacity: camp.capacity,
      registeredCount: parseInt(camp.registered_count),
      availableSpots: camp.capacity - parseInt(camp.registered_count),
      province: camp.province_name,
      district: camp.district_name
    }));
    
    res.json({ 
      status: 'success', code: 200, 
      data: { year, month, events: calendarEvents }, 
      message: 'Calendar events retrieved' 
    });
  } catch (e) { console.error('calendar:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/camps/geojson
// @desc    Get all approved camps as GeoJSON for map display
// @access  Public
router.get('/geojson', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT 
        dc.camp_id, dc.title, dc.description, dc.camp_date, dc.start_time, dc.end_time,
        dc.venue, dc.address, dc.gps, dc.status, dc.capacity, dc.category,
        p.name as province_name, d.name as district_name, m.name as municipality_name,
        h.name as hospital_name, bb.name as blood_bank_name,
        u.full_name as organizer_name,
        (SELECT COUNT(*) FROM camp_registrations cr WHERE COALESCE(cr.camp_id, cr.event_id) = dc.camp_id AND cr.status IN ('REGISTERED', 'CONFIRMED')) as registered_count
      FROM donation_camps dc
      LEFT JOIN provinces p ON p.id = dc.province_id
      LEFT JOIN districts d ON d.id = dc.district_id
      LEFT JOIN municipalities m ON m.id = dc.municipality_id
      LEFT JOIN hospitals h ON h.id = dc.participating_hospital_id
      LEFT JOIN blood_banks bb ON bb.id = dc.participating_blood_bank_id
      LEFT JOIN users u ON u.user_id = dc.organizer_id
      WHERE dc.gps IS NOT NULL
        AND dc.status IN ('PUBLISHED', 'ONGOING')
        AND dc.approval_status = 'APPROVED'
        AND dc.camp_date >= CURRENT_DATE
      ORDER BY dc.camp_date ASC`
    );
    
    const features = r.rows.map(camp => {
      let coordinates = null;
      if (camp.gps) {
        const parts = camp.gps.split(',').map(c => parseFloat(c.trim()));
        if (parts.length === 2) coordinates = [parts[1], parts[0]]; // [lng, lat]
      }
      if (!coordinates) return null;
      
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates },
        properties: {
          campId: camp.camp_id,
          title: camp.title,
          description: camp.description,
          campDate: camp.camp_date ? new Date(camp.camp_date).toISOString().split('T')[0] : null,
          startTime: camp.start_time,
          endTime: camp.end_time,
          venue: camp.venue,
          address: camp.address,
          province: camp.province_name,
          district: camp.district_name,
          municipality: camp.municipality_name,
          hospital: camp.hospital_name,
          bloodBank: camp.blood_bank_name,
          organizer: camp.organizer_name,
          status: camp.status,
          capacity: camp.capacity,
          registeredCount: parseInt(camp.registered_count),
          availableSpots: camp.capacity - parseInt(camp.registered_count),
          category: camp.category
        }
      };
    }).filter(Boolean);
    
    res.json({ 
      status: 'success', code: 200, 
      data: { type: 'FeatureCollection', features }, 
      message: 'GeoJSON retrieved' 
    });
  } catch (e) { console.error('geojson:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/camps/:campId
// @desc    Get camp by ID with detailed info
// @access  Public
router.get('/:campId', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT 
        dc.*, 
        p.name as province_name, d.name as district_name, m.name as municipality_name,
        h.name as hospital_name, h.address as hospital_address, h.phone as hospital_phone,
        bb.name as blood_bank_name, bb.address as blood_bank_address, bb.phone as blood_bank_phone,
        u.full_name as organizer_name, u.email as organizer_email, u.mobile as organizer_mobile,
        (SELECT COUNT(*) FROM camp_registrations cr WHERE COALESCE(cr.camp_id, cr.event_id) = dc.camp_id AND cr.status IN ('REGISTERED', 'CONFIRMED')) as registered_count,
        (SELECT COUNT(*) FROM camp_registrations cr WHERE COALESCE(cr.camp_id, cr.event_id) = dc.camp_id AND cr.status = 'DONATED') as donated_count
      FROM donation_camps dc
      LEFT JOIN provinces p ON p.id = dc.province_id
      LEFT JOIN districts d ON d.id = dc.district_id
      LEFT JOIN municipalities m ON m.id = dc.municipality_id
      LEFT JOIN hospitals h ON h.id = dc.participating_hospital_id
      LEFT JOIN blood_banks bb ON bb.id = dc.participating_blood_bank_id
      LEFT JOIN users u ON u.user_id = dc.organizer_id
      WHERE dc.camp_id = $1`,
      [req.params.campId]
    );
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Camp not found' });
    
    const camp = r.rows[0];
    camp.camp_date = camp.camp_date ? new Date(camp.camp_date).toISOString().split('T')[0] : null;
    camp.registration_deadline = camp.registration_deadline ? new Date(camp.registration_deadline).toISOString() : null;
    camp.approved_at = camp.approved_at ? new Date(camp.approved_at).toISOString() : null;
    camp.created_at = camp.created_at ? new Date(camp.created_at).toISOString() : null;
    camp.updated_at = camp.updated_at ? new Date(camp.updated_at).toISOString() : null;
    
    // Add GeoJSON if GPS available
    if (camp.gps) {
      const parts = camp.gps.split(',').map(c => parseFloat(c.trim()));
      if (parts.length === 2) {
        camp.geojson = {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [parts[1], parts[0]] },
          properties: { campId: camp.camp_id, title: camp.title, venue: camp.venue, campDate: camp.camp_date }
        };
      }
    }
    
    res.json({ status: 'success', code: 200, data: { camp }, message: 'Camp retrieved' });
  } catch (e) { console.error('get camp:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   PUT /api/camps/:campId/status
// @desc    Update camp status (organizer/admin)
// @access  Private (HOSPITAL/NGO/ORGANIZATION/ADMIN)
router.put('/:campId/status', [auth, checkRole(['HOSPITAL', 'NGO', 'ORGANIZATION', 'ADMIN']), body('status').isIn(CAMP_STATUSES)], handleValidationErrors, async (req, res) => {
  try {
    const campId = parseInt(req.params.campId);
    const { status } = req.body;
    
    // Check ownership
    const own = await pool.query('SELECT organizer_id FROM donation_camps WHERE camp_id = $1', [campId]);
    if (!own.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Camp not found' });
    if (own.rows[0].organizer_id !== req.user.id && req.user.roleId !== 1) {
      return res.status(403).json({ status: 'error', code: 403, message: 'Not your camp' });
    }
    
    const r = await pool.query('UPDATE donation_camps SET status=$1, updated_at=CURRENT_TIMESTAMP WHERE camp_id=$2 RETURNING camp_id', [status, campId]);
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Camp not found' });
    res.json({ status: 'success', code: 200, data: { campId: r.rows[0].camp_id, status }, message: 'Status updated' });
  } catch (e) { console.error('update camp status:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   PUT /api/camps/:campId/approve
// @desc    Approve/reject camp (admin only)
// @access  Private (ADMIN)
router.put('/:campId/approve', [auth, checkRole(['ADMIN']), body('action').isIn(['APPROVE', 'REJECT']), body('reason').optional()], handleValidationErrors, async (req, res) => {
  try {
    const campId = parseInt(req.params.campId);
    const { action, reason } = req.body;
    
    const approvalStatus = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const campStatus = action === 'APPROVE' ? 'PUBLISHED' : 'CANCELLED';
    
    const r = await pool.query(
      `UPDATE donation_camps SET approval_status=$1, status=$2, approved_by=$3, approved_at=CURRENT_TIMESTAMP, rejection_reason=$4, updated_at=CURRENT_TIMESTAMP WHERE camp_id=$5 RETURNING camp_id`,
      [approvalStatus, campStatus, req.user.id, reason || null, campId]
    );
    
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Camp not found' });
    
    // Send notification to organizer
    const camp = await pool.query('SELECT organizer_id, title FROM donation_camps WHERE camp_id = $1', [campId]);
    if (camp.rows.length) {
      const org = await pool.query('SELECT email, full_name FROM users WHERE user_id = $1', [camp.rows[0].organizer_id]);
      if (org.rows.length) {
        const email = require('../services/email');
        await email.enqueue({
          to: org.rows[0].email,
          template: 'event',
          essential: true,
          data: {
            type: action === 'APPROVE' ? 'CAMP_APPROVED' : 'CAMP_REJECTED',
            userName: org.rows[0].full_name,
            eventName: camp.rows[0].title,
            organizer: 'eBlood Admin',
            dayDate: '', time: '', venue: '',
            viewLink: `${process.env.APP_BASE_URL}/camps/${campId}`,
            customMessage: reason || (action === 'APPROVE' ? 'Your camp has been approved and published!' : 'Your camp was not approved.')
          }
        }).catch(() => {});
      }
    }
    
    res.json({ status: 'success', code: 200, data: { campId: r.rows[0].camp_id, approvalStatus, status: campStatus }, message: `Camp ${action.toLowerCase()}d` });
  } catch (e) { console.error('approve camp:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   POST /api/camps/:campId/register
// @desc    Register for a camp
// @access  Private (Customer)
router.post('/:campId/register', auth, async (req, res) => {
  try {
    const campId = parseInt(req.params.campId);
    const camp = await pool.query('SELECT camp_id, camp_date, title, organizer_type, venue, start_time, end_time, contact_phone, gps FROM donation_camps WHERE camp_id = $1', [campId]);
    if (!camp.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Camp not found' });
    if (new Date(camp.rows[0].camp_date) < new Date()) return res.status(400).json({ status: 'error', code: 400, message: 'Cannot register for a past camp' });
    if (camp.rows[0].status !== 'PUBLISHED' || camp.rows[0].approval_status !== 'APPROVED') {
      return res.status(400).json({ status: 'error', code: 400, message: 'Camp is not open for registration' });
    }
    
    const ins = await pool.query(
      `INSERT INTO camp_registrations (camp_id, event_id, user_id) VALUES ($1,$1,$2)
       ON CONFLICT (camp_id, user_id) DO NOTHING RETURNING registration_id`,
      [campId, req.user.id]
    );
    if (!ins.rows.length) return res.status(409).json({ status: 'error', code: 409, message: 'Already registered' });
    
    const eventEmails = require('../services/eventEmails');
    const u = await pool.query('SELECT user_id, full_name, email FROM users WHERE user_id=$1', [req.user.id]);
    const qr = 'CAMP' + campId + '-' + req.user.id;
    await eventEmails.send('EVENT_CONFIRMED', { ...camp.rows[0], organizer: camp.rows[0].organizer_type, contact_phone: camp.rows[0].contact_phone, GPS: camp.rows[0].gps }, u.rows[0], { qr });
    await eventEmails.scheduleReminders(camp.rows[0], u.rows[0]);
    res.status(201).json({ status: 'success', code: 201, data: { campId, title: camp.rows[0].title, date: camp.rows[0].camp_date, qr }, message: 'Registered for camp' });
  } catch (e) { console.error('camp register:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   DELETE /api/camps/:campId/register
// @desc    Cancel camp registration
// @access  Private
router.delete('/:campId/register', auth, async (req, res) => {
  try {
    const campId = parseInt(req.params.campId);
    const r = await pool.query('DELETE FROM camp_registrations WHERE camp_id = $1 AND user_id = $2 RETURNING registration_id', [campId, req.user.id]);
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not registered' });
    const eventEmails = require('../services/eventEmails');
    const u = await pool.query('SELECT user_id, full_name, email FROM users WHERE user_id=$1', [req.user.id]);
    const camp = await pool.query('SELECT camp_id, camp_date, title, organizer_type, venue, start_time, end_time, contact_phone, gps FROM donation_camps WHERE camp_id=$1', [campId]);
    if (camp.rows[0]) await eventEmails.send('REGISTRATION_CANCELLED', camp.rows[0], u.rows[0]);
    await eventEmails.cancelReminders(campId, req.user.id);
    res.json({ status: 'success', code: 200, data: { campId }, message: 'Registration cancelled' });
  } catch (e) { console.error('camp unregister:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/camps/:campId/registrations
// @desc    Get camp registrations (organizer/admin)
// @access  Private (HOSPITAL/NGO/ORGANIZATION/ADMIN)
router.get('/:campId/registrations', auth, checkRole(['HOSPITAL', 'NGO', 'ORGANIZATION', 'ADMIN']), async (req, res) => {
  try {
    const campId = parseInt(req.params.campId);
    const own = await pool.query('SELECT organizer_id FROM donation_camps WHERE camp_id = $1', [campId]);
    if (!own.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Camp not found' });
    if (own.rows[0].organizer_id !== req.user.id && req.user.roleId !== 1) {
      return res.status(403).json({ status: 'error', code: 403, message: 'Not your camp' });
    }
    
    const r = await pool.query(
      `SELECT cr.*, u.full_name, u.email, u.mobile, u.blood_group, u.user_id
       FROM camp_registrations cr
       JOIN users u ON u.user_id = cr.user_id
       WHERE COALESCE(cr.camp_id, cr.event_id) = $1
       ORDER BY cr.registration_date ASC`,
      [campId]
    );
    
    res.json({ status: 'success', code: 200, data: { registrations: r.rows, total: r.rows.length }, message: 'Registrations retrieved' });
  } catch (e) { console.error('get registrations:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   PUT /api/camps/:campId/registrations/:regId/status
// @desc    Update registration status (check-in, donated, etc.) - organizer/admin
// @access  Private (HOSPITAL/NGO/ORGANIZATION/ADMIN)
router.put('/:campId/registrations/:regId/status', [auth, checkRole(['HOSPITAL', 'NGO', 'ORGANIZATION', 'ADMIN']), body('status').isIn(['REGISTERED', 'CONFIRMED', 'ATTENDED', 'DONATED', 'CANCELLED', 'NO_SHOW'])], handleValidationErrors, async (req, res) => {
  try {
    const campId = parseInt(req.params.campId);
    const regId = parseInt(req.params.regId);
    const { status } = req.body;
    
    const own = await pool.query('SELECT organizer_id FROM donation_camps WHERE camp_id = $1', [campId]);
    if (!own.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Camp not found' });
    if (own.rows[0].organizer_id !== req.user.id && req.user.roleId !== 1) {
      return res.status(403).json({ status: 'error', code: 403, message: 'Not your camp' });
    }
    
    const updateFields = ['status=$1', 'updated_at=CURRENT_TIMESTAMP'];
    const values = [status];
    
    if (status === 'ATTENDED') updateFields.push('check_in_time=CURRENT_TIMESTAMP');
    if (status === 'DONATED') updateFields.push('donation_id=$2'), values.push(null); // Would link to donation
    
    const r = await pool.query(
      `UPDATE camp_registrations SET ${updateFields.join(', ')} WHERE registration_id = $${values.length + 1} AND camp_id = $${values.length + 2} RETURNING registration_id`,
      [...values, regId, campId]
    );
    
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Registration not found' });
    res.json({ status: 'success', code: 200, data: { registrationId: r.rows[0].registration_id, status }, message: 'Registration status updated' });
  } catch (e) { console.error('update reg status:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/camps/:campId/report
// @desc    Get camp completion report (organizer/admin)
// @access  Private (HOSPITAL/NGO/ORGANIZATION/ADMIN)
router.get('/:campId/report', auth, checkRole(['HOSPITAL', 'NGO', 'ORGANIZATION', 'ADMIN']), async (req, res) => {
  try {
    const campId = parseInt(req.params.campId);
    const own = await pool.query('SELECT organizer_id FROM donation_camps WHERE camp_id = $1', [campId]);
    if (!own.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Camp not found' });
    if (own.rows[0].organizer_id !== req.user.id && req.user.roleId !== 1) {
      return res.status(403).json({ status: 'error', code: 403, message: 'Not your camp' });
    }
    
    const camp = await pool.query('SELECT * FROM donation_camps WHERE camp_id = $1', [campId]);
    if (!camp.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Camp not found' });
    
    const c = camp.rows[0];
    
    const regStats = await pool.query(
      `SELECT 
        status, COUNT(*)::int as count
       FROM camp_registrations
       WHERE camp_id = $1
       GROUP BY status`,
      [campId]
    );
    
    const bloodGroupStats = await pool.query(
      `SELECT u.blood_group, COUNT(*)::int as count
       FROM camp_registrations cr
       JOIN users u ON u.user_id = cr.user_id
       WHERE COALESCE(cr.camp_id, cr.event_id) = $1 AND cr.status IN ('ATTENDED', 'DONATED')
       GROUP BY u.blood_group`,
      [campId]
    );
    
    const donationStats = await pool.query(
      `SELECT d.blood_group, d.component, COUNT(*)::int as count, SUM(d.units_donated)::int as total_units
       FROM donations d
       JOIN camp_registrations cr ON cr.donation_id = d.donation_id
       WHERE COALESCE(cr.camp_id, cr.event_id) = $1
       GROUP BY d.blood_group, d.component`,
      [campId]
    );
    
    const report = {
      camp: {
        campId: c.camp_id,
        title: c.title,
        campDate: c.camp_date ? new Date(c.camp_date).toISOString().split('T')[0] : null,
        venue: c.venue,
        address: c.address,
        organizerType: c.organizer_type,
        capacity: c.capacity,
        status: c.status,
        approvalStatus: c.approval_status
      },
      registrations: {
        total: regStats.rows.reduce((sum, r) => sum + parseInt(r.count), 0),
        byStatus: regStats.rows.reduce((acc, r) => { acc[r.status] = parseInt(r.count); return acc; }, {})
      },
      bloodGroups: bloodGroupStats.rows.reduce((acc, r) => { acc[r.blood_group] = parseInt(r.count); return acc; }, {}),
      donations: {
        byBloodGroupComponent: donationStats.rows,
        totalUnits: donationStats.rows.reduce((sum, r) => sum + parseInt(r.total_units), 0),
        totalDonations: donationStats.rows.reduce((sum, r) => sum + parseInt(r.count), 0)
      },
      generatedAt: new Date().toISOString()
    };
    
    res.json({ status: 'success', code: 200, data: { report }, message: 'Camp report generated' });
  } catch (e) { console.error('camp report:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route   GET /api/camps/:campId/report/pdf
// @desc    Download camp report as PDF
// @access  Private (HOSPITAL/NGO/ORGANIZATION/ADMIN)
router.get('/:campId/report/pdf', auth, checkRole(['HOSPITAL', 'NGO', 'ORGANIZATION', 'ADMIN']), async (req, res) => {
  try {
    const campId = parseInt(req.params.campId);
    const own = await pool.query('SELECT organizer_id FROM donation_camps WHERE camp_id = $1', [campId]);
    if (!own.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Camp not found' });
    if (own.rows[0].organizer_id !== req.user.id && req.user.roleId !== 1) {
      return res.status(403).json({ status: 'error', code: 403, message: 'Not your camp' });
    }
    
    // Reuse report data
    const camp = await pool.query('SELECT * FROM donation_camps WHERE camp_id = $1', [campId]);
    const c = camp.rows[0];
    
    const regStats = await pool.query(
      `SELECT status, COUNT(*)::int as count FROM camp_registrations WHERE camp_id = $1 GROUP BY status`, [campId]
    );
    
    // Generate simple PDF
    const { PDFDocument, rgb, StandardFonts } = require('pdf-lib');
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([612, 792]);
    const { width, height } = page.getSize();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    
    let y = height - 50;
    page.drawText('eBlood Camp Completion Report', { x: 50, y, size: 20, font: fontBold, color: rgb(0.65, 0, 0.05) });
    y -= 30;
    page.drawText(`Camp: ${c.title}`, { x: 50, y, size: 14, font: fontBold });
    y -= 20;
    page.drawText(`Date: ${c.camp_date ? new Date(c.camp_date).toLocaleDateString() : 'N/A'}`, { x: 50, y, size: 12, font });
    y -= 20;
    page.drawText(`Venue: ${c.venue}`, { x: 50, y, size: 12, font });
    y -= 20;
    page.drawText(`Status: ${c.status} / ${c.approval_status}`, { x: 50, y, size: 12, font });
    y -= 20;
    page.drawText(`Capacity: ${c.capacity}`, { x: 50, y, size: 12, font });
    y -= 30;
    
    page.drawText('Registration Summary:', { x: 50, y, size: 14, font: fontBold });
    y -= 20;
    regStats.rows.forEach(r => {
      page.drawText(`${r.status}: ${r.count}`, { x: 70, y, size: 12, font });
      y -= 18;
    });
    y -= 10;
    
    page.drawText(`Report generated: ${new Date().toLocaleString()}`, { x: 50, y, size: 10, font, color: rgb(0.5, 0.5, 0.5) });
    
    const pdfBytes = await pdfDoc.save();
    
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="camp-report-${c.camp_id}.pdf"`);
    res.send(Buffer.from(pdfBytes));
  } catch (e) { console.error('camp report pdf:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

module.exports = router;