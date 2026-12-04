const express = require('express');
const router = express.Router();
const { body, param, validationResult } = require('express-validator');

const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      status: 'error',
      code: 400,
      message: 'Validation failed',
      details: errors.array()
    });
  }
  next();
};
const BloodRequest = require('../Models/blood_requests');
const BloodRequestHistory = require('../Models/blood_request_history');
const User = require('../Models/users');
const Organization = require('../Models/organizations');
const pool = require('../Database/pg.js').getPool();
const { auth, checkRole } = require('../Middleware/auth');
const { generateToken, sendEmail } = require('../Utils/mailer');

// Apply auth middleware - both CUSTOMER and HOSPITAL can create requests
// ADMIN can also create, HOSPITAL/BLOOD_BANK can manage
router.use(auth);

// @route   POST /api/blood-requests
// @desc    Create a new blood request
// @access  Private (Customer/Hospital)
router.post(
  '/',
  [
    body('patient_name').notEmpty().withMessage('Patient name required'),
    body('blood_group').isIn(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])
      .withMessage('Valid blood group required'),
    body('component').isIn(['Whole Blood', 'PRBC', 'Platelets', 'FFP'])
      .withMessage('Valid component required'),
    body('units_requested').isInt({ min: 1 }).withMessage('Units must be at least 1'),
    body('hospital_id').isInt().withMessage('Valid hospital ID required'),
    body('location_latitude').optional(),
    body('location_longitude').optional(),
    body('required_date').notEmpty().withMessage('Required date required'),
    body('priority').isIn(['NORMAL', 'EMERGENCY']).withMessage('Valid priority required'),
    body('contact').notEmpty().withMessage('Contact required'),
    body('notes').optional(),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        patient_name, blood_group, component, units_requested,
        hospital_id, location_latitude, location_longitude,
        required_date, priority, contact, notes
      } = req.body;

      // blood_requests.hospital_id references hospitals.id (not organizations.id)
      const hospital = await pool.query('SELECT id, name FROM hospitals WHERE id = $1', [hospital_id]);
      if (!hospital.rows.length) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Hospital not found'
        });
      }

      // Create blood request - starts as PENDING, owned by the caller so it
      // appears in "my requests" and passes the ownership checks.
      const request = await BloodRequest.create({
        patient_name,
        blood_group,
        component,
        units_requested,
        hospital_id,
        requested_by_role: req.user.roleId,
        location_latitude,
        location_longitude,
        required_date,
        priority,
        contact,
        notes,
        created_by: req.user.id,
        status: 'PENDING'
      });

      // Send notifications to blood banks and donors
      // (In production, would trigger search for inventory/donors)

      res.status(201).json({
        status: 'success',
        code: 201,
        data: { request },
        message: 'Blood request created successfully. Status: PENDING. Searching inventory and donors...'
      });
    } catch (err) {
      console.error('Create blood request error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error creating blood request'
      });
    }
  }
);

// @route   GET /api/blood-requests
// @desc    Get blood requests with filters and pagination
// @access  Private (role-dependent)
router.get(
  '/',
  async (req, res) => {
    try {
      const pool = require('../Database/pg.js').getPool();
      // Filter by status, blood group, priority, etc.
      const status = req.query.status;
      const blood_group = req.query.blood_group;
      const priority = req.query.priority;
      const hospital_id = req.query.hospital_id;
      const where = [];
      const params = [];
      let paramCount = 0;

      if (status) { paramCount++; params.push(status); where.push(`status = $${paramCount}`); }
      if (blood_group) { paramCount++; params.push(blood_group); where.push(`blood_group = $${paramCount}`); }
      if (priority) { paramCount++; params.push(priority); where.push(`priority = $${paramCount}`); }
      if (hospital_id) { paramCount++; params.push(parseInt(hospital_id)); where.push(`hospital_id = $${paramCount}`); }

      // Role-based filtering:
      // CUSTOMER sees only their own requests
      // HOSPITAL sees requests for their hospital
      // BLOOD_BANK sees all pending/approved requests
      // ADMIN sees all requests
      const roleId = req.user.roleId;
      if (roleId === 2) { // CUSTOMER
        paramCount++;
        params.push(req.user.id);
        where.push(`created_by = $${paramCount}`);
      } else if (roleId === 3) { // HOSPITAL
        // Resolve hospitals.id from user_id or org_id (hospitals.id != organizations.org_id)
        const hospRes = await pool.query(
          `SELECT id FROM hospitals WHERE user_id = $1 OR ($2::int IS NOT NULL AND org_id = $2) LIMIT 1`,
          [req.user.id, req.user.orgId || null]
        );
        if (hospRes.rows.length) {
          paramCount++;
          params.push(hospRes.rows[0].id);
          where.push(`hospital_id = $${paramCount}`);
        } else {
          where.push(`1 = 0`);
        }
      } else if (roleId === 6 || roleId === 7) { // ORGANIZATION / BUSINESS
        // These roles only ever see the requests they created.
        paramCount++;
        params.push(req.user.id);
        where.push(`created_by = $${paramCount}`);
      }

      const limit = Math.min(parseInt(req.query.limit) || 50, 100);
      const offset = parseInt(req.query.offset) || 0;
      const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
      const r = await pool.query(
        `SELECT * FROM blood_requests ${whereSql} ORDER BY created_at DESC LIMIT $${paramCount + 1} OFFSET $${paramCount + 2}`,
        [...params, limit, offset]
      );
      const requests = r.rows;

      res.json({
        status: 'success',
        code: 200,
        data: { requests, total: requests.length },
        message: 'Blood requests retrieved successfully'
      });
    } catch (err) {
      console.error('Get blood requests error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving blood requests'
      });
    }
  }
);

// @route   GET /api/blood-requests/:id
// @desc    Get blood request by ID with full status
// @access  Private (role-dependent)
router.get(
  '/:id',
  [
    param('id').isInt().withMessage('Valid request ID required'),
  ],
  async (req, res) => {
    try {
      const requestId = parseInt(req.params.id);
      
      // Find request
      const request = await BloodRequest.findById(requestId);
      
      if (!request) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Blood request not found'
        });
      }

      // Customers may only read their own requests. Staff roles that act on
      // requests (admin, hospital, NGO organiser, blood bank) may read all.
      const staffRoles = [1, 3, 4, 5];
      if (request.created_by !== req.user.id && !staffRoles.includes(req.user.roleId)) {
        return res.status(403).json({
          status: 'error',
          code: 403,
          message: 'Access denied. You can only view your own requests.'
        });
      }

      res.json({
        status: 'success',
        code: 200,
        data: { request },
        message: 'Blood request retrieved successfully'
      });
    } catch (err) {
      console.error('Get blood request error:', err);
      res.status(500).json({
        status: 'error',
      code: 500,
        message: 'Server error retrieving blood request'
      });
    }
  }
);

// @route   PUT /api/blood-requests/:id/accept
// @desc    Hospital accepts a blood request
// @access  Private (Hospital)
router.put(
  '/:id/accept',
  checkRole(['HOSPITAL', 'BLOOD_BANK', 'ADMIN']),
  [
    param('id').isInt().withMessage('Valid request ID required'),
  ],
  async (req, res) => {
    try {
      const requestId = parseInt(req.params.id);

      // Find and update request status
      const request = await BloodRequest.findById(requestId);
      
      if (!request) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Blood request not found'
        });
      }

      if (!['PENDING', 'UNDER_REVIEW', 'APPROVED'].includes(request.status)) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: `Cannot accept request. Current status: ${request.status}`
        });
      }

      if (request.status === 'PENDING') {
        await BloodRequest.updateStatus(requestId, 'UNDER_REVIEW', req.user.id, 'Reviewed by facility');
        await BloodRequest.updateStatus(requestId, 'APPROVED', req.user.id, 'Accepted by facility');
      } else if (request.status === 'UNDER_REVIEW') {
        await BloodRequest.updateStatus(requestId, 'APPROVED', req.user.id, 'Accepted by facility');
      }

      // Move to SEARCHING_INVENTORY
      await BloodRequest.updateStatus(requestId, 'SEARCHING_INVENTORY', req.user.id, 'Searching inventory');

      res.json({
        status: 'success',
        code: 200,
        data: { request: await BloodRequest.findById(requestId) },
        message: 'Request accepted. Starting inventory search...'
      });
    } catch (err) {
      console.error('Accept request error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error accepting blood request'
      });
    }
  }
);

// @route   PUT /api/blood-requests/:id/reject
// @desc    Hospital rejects a blood request with reason
// @access  Private (Hospital)
router.put(
  '/:id/reject',
  checkRole(['HOSPITAL', 'BLOOD_BANK', 'ADMIN']),
  [
    param('id').isInt().withMessage('Valid request ID required'),
    body('reason').notEmpty().withMessage('Rejection reason required'),
  ],
  async (req, res) => {
    try {
      const requestId = parseInt(req.params.id);
      const { reason } = req.body;

      // Find and update request
      const request = await BloodRequest.findById(requestId);
      
      if (!request) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Blood request not found'
        });
      }

      // Update status to REJECTED
      await BloodRequest.updateStatus(requestId, 'REJECTED');
      // Add rejection note
      await BloodRequestHistory.create(requestId, 'REJECTED', 'REJECTED', req.user.id, reason);

      res.json({
        status: 'success',
        code: 200,
        data: { request: await BloodRequest.findById(requestId) },
        message: 'Request rejected successfully.'
      });
    } catch (err) {
      console.error('Reject request error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error rejecting blood request'
      });
    }
  }
);

// @route   PUT /api/blood-requests/:id/cancel
// @desc    Cancel a blood request (customer or hospital)
// @access  Private (Customer/Hospital)
router.put(
  '/:id/cancel',
  [
    param('id').isInt().withMessage('Valid request ID required'),
  ],
  async (req, res) => {
    try {
      const requestId = parseInt(req.params.id);

      // Find and update request
      const request = await BloodRequest.findById(requestId);
      
      if (!request) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Blood request not found'
        });
      }

      // Only the creator or an admin may cancel.
      if (request.created_by !== req.user.id && req.user.roleId !== 1) {
        return res.status(403).json({
          status: 'error',
          code: 403,
          message: 'Access denied. You can only cancel your own requests.'
        });
      }

      // Only cancel while PENDING or UP_TO BLOOD_RESERVED
      if (!['PENDING', 'UNDER_REVIEW', 'APPROVED', 'SEARCHING_INVENTORY', 'SEARCHING_DONORS', 'DONOR_FOUND', 'DONATION_SCHEDULED', 'DONATION_COMPLETED', 'BLOOD_RESERVED'].includes(request.status)) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: `Cannot cancel request in current status: ${request.status}`
        });
      }

      // updateStatus writes the history row itself.
      await BloodRequest.updateStatus(requestId, 'CANCELLED', req.user.id, 'Request cancelled by user');

      res.json({
        status: 'success',
        code: 200,
        data: { request: await BloodRequest.findById(requestId) },
        message: 'Request cancelled successfully.'
      });
    } catch (err) {
      console.error('Cancel request error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error cancelling blood request'
      });
    }
  }
);

// Notification routes for request updates
// @route   POST /api/blood-requests/:id/notify
// @desc    Notify about request status update
// @access  Private
router.post(
  '/:id/notify',
  [
    param('id').isInt().withMessage('Valid request ID required'),
  ],
  async (req, res) => {
    try {
      const requestId = parseInt(req.params.id);

      // In production, would send in-app notifications and/or emails
      // to relevant blood banks, donors, and the request creator

      res.json({
        status: 'success',
        code: 200,
        message: 'Notification sent successfully'
      });
    } catch (err) {
      console.error('Send notification error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error sending notification'
      });
    }
  }
);

// @route   GET /api/blood-requests/user/my-requests
// @desc    Get current user's requests
// @access  Private (Customer)
router.get(
  '/user/my-requests',
  async (req, res) => {
    try {
      const pool = require('../Database/pg.js').getPool();
      const r = await pool.query(
        `SELECT * FROM blood_requests WHERE created_by = $1 ORDER BY created_at DESC`,
        [req.user.id]
      );
      const requests = r.rows;

      res.json({
        status: 'success',
        code: 200,
        data: { requests, total: requests.length },
        message: 'Your blood requests retrieved successfully'
      });
    } catch (err) {
      console.error('Get my requests error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving your requests'
      });
    }
  }
);

// @route   POST /api/blood-requests/sos
// @desc    Create emergency SOS blood request
// @access  Private (Customer/Hospital)
router.post(
  '/sos',
  [
    body('patient_name').notEmpty().withMessage('Patient name required'),
    body('blood_group').isIn(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])
      .withMessage('Valid blood group required'),
    body('component').isIn(['Whole Blood', 'PRBC', 'Platelets', 'FFP'])
      .withMessage('Valid component required'),
    body('units_requested').isInt({ min: 1, max: 10 }).withMessage('Units must be 1-10'),
    body('hospital_id').isInt().withMessage('Valid hospital ID required'),
    body('location_latitude').optional().isFloat(),
    body('location_longitude').optional().isFloat(),
    body('required_date').notEmpty().withMessage('Required date/time required'),
    body('contact').notEmpty().withMessage('Contact required'),
    body('emergency_description').notEmpty().withMessage('Emergency description required'),
    body('patient_condition').optional(),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        patient_name, blood_group, component, units_requested,
        hospital_id, location_latitude, location_longitude,
        required_date, contact, emergency_description, patient_condition
      } = req.body;

      // Check for duplicate SOS request (same patient, blood group, hospital within 2 hours)
      const recentSos = await pool.query(
        `SELECT request_id FROM blood_requests 
         WHERE patient_name = $1 AND blood_group = $2 AND hospital_id = $3 
         AND priority = 'EMERGENCY' AND created_at > NOW() - INTERVAL '2 hours'
         AND status NOT IN ('CANCELLED', 'COMPLETED', 'REJECTED')`,
        [patient_name, blood_group, hospital_id]
      );
      
      if (recentSos.rows.length > 0) {
        return res.status(409).json({
          status: 'error',
          code: 409,
          message: 'Duplicate SOS request detected. A similar emergency request was created recently.',
          data: { existingRequestId: recentSos.rows[0].request_id }
        });
      }

      // Find hospital organization
      const hospital = await pool.query('SELECT * FROM hospitals WHERE id = $1 AND status = $2', [hospital_id, 'APPROVED']);
      if (!hospital.rows.length) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Hospital not found or not approved'
        });
      }

      // Create blood request with EMERGENCY priority
      const request = await pool.query(
        `INSERT INTO blood_requests (
          patient_name, blood_group, component, units_requested,
          hospital_id, requested_by_role, location_latitude, location_longitude,
          required_date, priority, contact, notes, status, created_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'EMERGENCY',$10,$11,'PENDING',$12) RETURNING *`,
        [patient_name, blood_group, component, units_requested,
         hospital_id, req.user.roleId, location_latitude, location_longitude,
         required_date, contact, `EMERGENCY: ${emergency_description}. Patient condition: ${patient_condition || 'Not specified'}`, req.user.id]
      );

      const newRequest = request.rows[0];

      // Add to status history
      await pool.query(
        `INSERT INTO blood_request_status_history (request_id, from_status, to_status, actor_id, actor_role, note)
         VALUES ($1, NULL, 'PENDING', $2, $3, $4)`,
        [newRequest.request_id, req.user.id, req.user.role, 'SOS emergency request created']
      );

      // Notify nearby compatible donors immediately
      const availability = require('../services/availability');
      const matchingDonors = await pool.query(
        `SELECT * FROM (
           SELECT u.user_id, u.email, u.full_name, u.blood_group, u.mobile,
                  (6371 * acos(
                    cos(radians($1)) * cos(radians(u.gps_lat)) * cos(radians(u.gps_lng) - radians($2)) +
                    sin(radians($1)) * sin(radians(u.gps_lat))
                  )) AS distance_km
           FROM users u
           WHERE u.role_id = 2
             AND u.available_to_donate = 1
             AND u.gps_lat IS NOT NULL
             AND u.gps_lng IS NOT NULL
             AND u.blood_group = $3
         ) candidates
         WHERE distance_km <= 20
         ORDER BY distance_km ASC
         LIMIT 50`,
        [location_latitude || hospital.rows[0].latitude, location_longitude || hospital.rows[0].longitude, blood_group]
      );

      // Send emergency notifications
      const email = require('../services/email');
      for (const donor of matchingDonors.rows) {
        await email.enqueue({
          to: donor.email,
          template: 'event',
          essential: true,
          dedupeKey: `sos:${newRequest.request_id}:${donor.user_id}`,
          data: {
            type: 'EMERGENCY_SOS',
            color: '#c62828',
            label: 'EMERGENCY BLOOD NEEDED',
            subject: `🚨 EMERGENCY: ${blood_group} ${component} needed urgently`,
            userName: donor.full_name,
            eventName: `${blood_group} ${component} - ${units_requested} units`,
            organizer: hospital.rows[0].name,
            dayDate: new Date(required_date).toLocaleDateString(),
            time: new Date(required_date).toLocaleTimeString(),
            venue: hospital.rows[0].address,
            viewLink: `${process.env.APP_BASE_URL}/requests/${newRequest.request_id}`,
            mapLink: `https://maps.google.com/?q=${location_latitude},${location_longitude}`,
            emergency: true,
            unitsNeeded: units_requested,
            patientName: patient_name,
            contact: contact
          }
        }).catch(() => {});
        
        // Also create in-app notification
        await pool.query(
          `INSERT INTO notifications (user_id, type, title, body, priority, data)
           VALUES ($1, 'BLOOD_REQUEST', $2, $3, 'URGENT', $4)`,
          [donor.user_id, `Emergency: ${blood_group} ${component} needed`, 
           `${patient_name} urgently needs ${units_requested} units of ${blood_group} ${component} at ${hospital.rows[0].name}`,
           JSON.stringify({ requestId: newRequest.request_id, bloodGroup: blood_group, component, hospitalId: hospital_id, emergency: true })]
        ).catch(() => {});
      }

      // Notify hospital staff and admins
      const hospitalStaff = await pool.query('SELECT user_id FROM users WHERE org_id = $1 AND role_id IN (1,3)', [hospital.rows[0].user_id]);
      for (const staff of hospitalStaff.rows) {
        await pool.query(
          `INSERT INTO notifications (user_id, type, title, body, priority, data)
           VALUES ($1, 'BLOOD_REQUEST', $2, $3, 'URGENT', $4)`,
          [staff.user_id, `SOS Request for your hospital`, 
           `Emergency request for ${patient_name} (${blood_group} ${component})`,
           JSON.stringify({ requestId: newRequest.request_id, emergency: true })]
        ).catch(() => {});
      }

      res.status(201).json({
        status: 'success',
        code: 201,
        data: { 
          request: newRequest,
          notifiedDonors: matchingDonors.rows.length,
          message: `SOS request created. ${matchingDonors.rows.length} nearby donors notified.`
        },
        message: 'Emergency SOS blood request created successfully'
      });
    } catch (err) {
      console.error('SOS blood request error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error creating SOS blood request'
      });
    }
  }
);

// @route   GET /api/blood-requests/sos/active
// @desc    Get active SOS requests (for donors/hospitals)
// @access  Private
router.get(
  '/sos/active',
  async (req, res) => {
    try {
      // The JWT carries neither blood group nor location, so fall back to the
      // caller's profile; explicit query params still win.
      const me = await pool.query(
        'SELECT blood_group, gps_lat, gps_lng FROM users WHERE user_id = $1',
        [req.user.id]
      );
      const profile = me.rows[0] || {};

      const userBloodGroup = req.query.blood_group || profile.blood_group || null;
      const userLat = parseFloat(req.query.lat) || profile.gps_lat || 27.7172;
      const userLng = parseFloat(req.query.lon) || profile.gps_lng || 85.3240;
      const maxDistance = parseFloat(req.query.max_distance_km) || 50;

      const params = [userLat, userLng];
      let paramCount = 2;
      let whereClause = `WHERE br.priority = 'EMERGENCY' AND br.status IN ('PENDING', 'UNDER_REVIEW', 'APPROVED', 'SEARCHING_INVENTORY', 'SEARCHING_DONORS', 'DONOR_FOUND')`;

      if (userBloodGroup) {
        paramCount++;
        whereClause += ` AND br.blood_group = $${paramCount}`;
        params.push(userBloodGroup);
      }

      params.push(maxDistance);

      // distance_km is computed, so the radius filter lives in an outer query.
      const r = await pool.query(
        `SELECT * FROM (
           SELECT br.*, h.name AS hospital_name, h.street AS hospital_address,
                  h.latitude, h.longitude,
                  (6371 * acos(
                    cos(radians($1)) * cos(radians(h.latitude)) * cos(radians(h.longitude) - radians($2)) +
                    sin(radians($1)) * sin(radians(h.latitude))
                  )) AS distance_km
           FROM blood_requests br
           JOIN hospitals h ON h.id = br.hospital_id
           ${whereClause}
             AND h.latitude IS NOT NULL AND h.longitude IS NOT NULL
         ) nearby
         WHERE distance_km <= $${paramCount + 1}
         ORDER BY created_at DESC`,
        params
      );

      res.json({
        status: 'success',
        code: 200,
        data: { requests: r.rows, total: r.rows.length },
        message: 'Active SOS requests retrieved'
      });
    } catch (err) {
      console.error('Get active SOS error:', err);
      res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
    }
  }
);

// Status workflow definition for timeline
const STATUS_WORKFLOW = [
  'PENDING',
  'UNDER_REVIEW',
  'APPROVED',
  'SEARCHING_INVENTORY',
  'SEARCHING_DONORS',
  'DONOR_FOUND',
  'DONATION_SCHEDULED',
  'DONATION_COMPLETED',
  'BLOOD_RESERVED',
  'IN_TRANSIT',
  'DELIVERED',
  'COMPLETED'
];

const TERMINAL_STATUSES = ['REJECTED', 'CANCELLED', 'EXPIRED'];

// @route   GET /api/blood-requests/:id/timeline
// @desc    Get request status timeline for visual tracking
// @access  Private (request creator, hospital, assigned donors, admin)
router.get(
  '/:id/timeline',
  [
    param('id').isInt().withMessage('Valid request ID required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const requestId = parseInt(req.params.id);

      // Get request with status history
      const requestRes = await pool.query(
        `SELECT br.*, h.name as hospital_name, h.address as hospital_address, h.latitude, h.longitude
         FROM blood_requests br
         LEFT JOIN hospitals h ON h.id = br.hospital_id
         WHERE br.request_id = $1`,
        [requestId]
      );

      if (!requestRes.rows.length) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Blood request not found'
        });
      }

      const request = requestRes.rows[0];

      // Authorization check
      const isCreator = request.created_by === req.user.id;
      const isHospital = request.hospital_id && req.user.orgId === request.hospital_id;
      const isAdmin = req.user.roleId === 1;
      const isAssignedDonor = await pool.query(
        'SELECT 1 FROM donor_matches WHERE request_id = $1 AND user_id = $2',
        [requestId, req.user.id]
      ).then(r => r.rows.length > 0);

      if (!isCreator && !isHospital && !isAdmin && !isAssignedDonor) {
        return res.status(403).json({ status: 'error', code: 403, message: 'Forbidden' });
      }

      // Get status history
      const historyRes = await pool.query(
        `SELECT brsh.*, u.full_name as actor_name, u.role as actor_role
         FROM blood_request_status_history brsh
         LEFT JOIN users u ON u.user_id = brsh.actor_id
         WHERE brsh.request_id = $1
         ORDER BY brsh.change_date ASC`,
        [requestId]
      );

      // Build timeline
      const timeline = STATUS_WORKFLOW.map((status, index) => {
        const historyEntry = historyRes.rows.find(h => h.to_status === status);
        const isCompleted = historyEntry !== undefined;
        const isCurrent = request.status === status;
        const isFuture = !isCompleted && !isCurrent && 
          (request.status === 'PENDING' || STATUS_WORKFLOW.indexOf(request.status) > index);
        
        return {
          status,
          label: status.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
          completed: isCompleted,
          current: isCurrent,
          future: isFuture,
          timestamp: historyEntry ? historyEntry.change_date : null,
          actor: historyEntry ? { name: historyEntry.actor_name, role: historyEntry.actor_role } : null,
          note: historyEntry ? historyEntry.note : null,
          step: index + 1
        };
      });

      // Add terminal status if applicable
      if (TERMINAL_STATUSES.includes(request.status)) {
        const terminalEntry = historyRes.rows.find(h => h.to_status === request.status);
        const terminalIndex = timeline.findIndex(t => t.status === request.status);
        if (terminalIndex >= 0) {
          timeline[terminalIndex] = {
            ...timeline[terminalIndex],
            completed: true,
            current: true,
            timestamp: terminalEntry ? terminalEntry.change_date : null,
            actor: terminalEntry ? { name: terminalEntry.actor_name, role: terminalEntry.actor_role } : null,
            note: terminalEntry ? terminalEntry.note : null
          };
        }
      }

      // Calculate progress percentage
      const completedSteps = timeline.filter(t => t.completed).length;
      const totalSteps = STATUS_WORKFLOW.length;
      const progress = Math.round((completedSteps / totalSteps) * 100);

      res.json({
        status: 'success',
        code: 200,
        data: {
          request: {
            requestId: request.request_id,
            patientName: request.patient_name,
            bloodGroup: request.blood_group,
            component: request.component,
            unitsRequested: request.units_requested,
            priority: request.priority,
            currentStatus: request.status,
            hospitalName: request.hospital_name,
            hospitalAddress: request.hospital_address,
            requiredDate: request.required_date,
            createdAt: request.created_at
          },
          timeline,
          progress,
          currentStep: timeline.findIndex(t => t.current) + 1,
          totalSteps
        },
        message: 'Request timeline retrieved'
      });
    } catch (err) {
      console.error('Request timeline error:', err);
      res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
    }
  }
);

// @route   GET /api/blood-requests/:id/stream
// @desc    Server-Sent Events for real-time request updates
// @access  Private (request creator, hospital, assigned donors, admin)
router.get(
  '/:id/stream',
  [
    param('id').isInt().withMessage('Valid request ID required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const requestId = parseInt(req.params.id);

      // Verify request exists and user has access
      const requestRes = await pool.query(
        `SELECT br.*, h.name as hospital_name
         FROM blood_requests br
         LEFT JOIN hospitals h ON h.id = br.hospital_id
         WHERE br.request_id = $1`,
        [requestId]
      );

      if (!requestRes.rows.length) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Blood request not found'
        });
      }

      const request = requestRes.rows[0];
      const isCreator = request.created_by === req.user.id;
      const isHospital = request.hospital_id && req.user.orgId === request.hospital_id;
      const isAdmin = req.user.roleId === 1;
      const isAssignedDonor = await pool.query(
        'SELECT 1 FROM donor_matches WHERE request_id = $1 AND user_id = $2',
        [requestId, req.user.id]
      ).then(r => r.rows.length > 0);

      if (!isCreator && !isHospital && !isAdmin && !isAssignedDonor) {
        return res.status(403).json({ status: 'error', code: 403, message: 'Forbidden' });
      }

      // Set up SSE
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders();

      // Send initial status
      res.write(`data: ${JSON.stringify({ type: 'connected', requestId, currentStatus: request.status, timestamp: new Date().toISOString() })}\n\n`);

      // Heartbeat interval
      const heartbeat = setInterval(() => {
        res.write(`: heartbeat\n\n`);
      }, 30000);

      // Listen for status changes (using PostgreSQL LISTEN/NOTIFY would be better for production)
      // For now, we'll poll the database
      let lastStatus = request.status;
      let lastHistoryCount = 0;

      const pollInterval = setInterval(async () => {
        try {
          const currentRes = await pool.query(
            'SELECT status FROM blood_requests WHERE request_id = $1',
            [requestId]
          );

          if (currentRes.rows.length === 0) {
            res.write(`data: ${JSON.stringify({ type: 'deleted', requestId, timestamp: new Date().toISOString() })}\n\n`);
            clearInterval(pollInterval);
            clearInterval(heartbeat);
            res.end();
            return;
          }

          const current = currentRes.rows[0];
          
          if (current.status !== lastStatus) {
            lastStatus = current.status;
            res.write(`data: ${JSON.stringify({ type: 'status_change', requestId, status: current.status, timestamp: new Date().toISOString() })}\n\n`);
          }

          // Check for new history entries
          const historyRes = await pool.query(
            `SELECT COUNT(*)::int as count FROM blood_request_status_history WHERE request_id = $1`,
            [requestId]
          );
          
          const currentHistoryCount = historyRes.rows[0].count;
          if (currentHistoryCount > lastHistoryCount) {
            lastHistoryCount = currentHistoryCount;
            const newHistory = await pool.query(
              `SELECT brsh.*, u.full_name as actor_name 
               FROM blood_request_status_history brsh
               LEFT JOIN users u ON u.user_id = brsh.actor_id
               WHERE brsh.request_id = $1
               ORDER BY brsh.change_date DESC LIMIT 1`,
              [requestId]
            );
            if (newHistory.rows.length) {
              const h = newHistory.rows[0];
              res.write(`data: ${JSON.stringify({ 
                type: 'history_update', 
                requestId, 
                history: { 
                  fromStatus: h.from_status, 
                  toStatus: h.to_status, 
                  actor: h.actor_name, 
                  note: h.note, 
                  timestamp: h.change_date 
                },
                timestamp: new Date().toISOString() 
              })}\n\n`);
            }
          }
        } catch (pollErr) {
          console.error('SSE poll error:', pollErr);
        }
      }, 5000);

      // Cleanup on client disconnect
      req.on('close', () => {
        clearInterval(pollInterval);
        clearInterval(heartbeat);
      });

    } catch (err) {
      console.error('SSE stream error:', err);
      if (!res.headersSent) {
        res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
      }
    }
  }
);

module.exports = router;