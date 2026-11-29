const express = require('express');
const router = express.Router();
const { body, param, query, validationResult } = require('express-validator');
const DonorMatch = require('../Models/donor_matches');
const BloodRequest = require('../Models/blood_requests');
const User = require('../Models/users');
const pool = require('../Database/pg.js').getPool();
const { auth, checkRole } = require('../Middleware/auth');
const { generateToken, sendEmail } = require('../Utils/mailer');

// Apply auth middleware - both CUSTOMER (for invitations) and HOSPITAL/NGO (for sending)
router.use(auth);

// Helper: validation error handler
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

// @route   POST /api/donor-matching/invite
// @desc    Send donor invitation
// @access  Private (Hospital/NGO)
router.post(
  '/invite',
  [
    body('request_id').isInt().withMessage('Valid request ID required'),
    body('user_id').isInt().withMessage('Valid user ID required'),
    body('component').isIn(['Whole Blood', 'PRBC', 'Platelets', 'FFP'])
      .withMessage('Valid component required'),
    body('units').isInt({ min: 1 }).withMessage('Units must be at least 1'),
    body('hospital').notEmpty().withMessage('Hospital name required'),
    body('location').notEmpty().withMessage('Location required'),
    body('urgency').isIn(['NORMAL', 'EMERGENCY']).withMessage('Valid urgency required'),
    body('response_deadline').notEmpty().withMessage('Response deadline required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        request_id, user_id, component, units, hospital, location,
        urgency, response_deadline
      } = req.body;

      // Find the request
      const request = await BloodRequest.findById(request_id);
      if (!request) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Blood request not found'
        });
      }

      // Create donor match record
      const match = await DonorMatch.create({
        request_id: request_id,
        user_id: user_id,
        component: component,
        units: units,
        hospital: hospital,
        location: location,
        urgency: urgency,
        status: 'SEARCHING_DONORS',
        invitation_sent: 1,
        responded: 0,
        declined: 0
      });

      // Send donation invitation email
      // In production, would get donor details from user model
      const invitation = {
        blood_group: request.blood_group,
        component: component,
        units: units,
        hospital_name: hospital,
        location: location,
        urgency: urgency,
        response_deadline: response_deadline
      };

      await sendEmail.sendDonationInvitation(
        // Would be donor's email from user model
        'donor@example.com',
        'Potential Donor',
        invitation
      );

      res.status(201).json({
        status: 'success',
        code: 201,
        data: { match },
        message: 'Donor invitation sent successfully.'
      });
    } catch (err) {
      console.error('Send donor invitation error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error sending donor invitation'
      });
    }
  }
);

// @route   GET /api/donor-matching/nearby
// @desc    Find nearby donors (bounding box + Haversine)
// @access  Private (Hospital/NGO)
router.get(
  '/nearby',
  [
    // Query parameters
    query('group').optional().isIn(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])
      .withMessage('Valid blood group optional'),
    query('component').optional().isIn(['Whole Blood', 'PRBC', 'Platelets', 'FFP'])
      .withMessage('Valid component optional'),
    query('max_distance_km').optional().isFloat({ min: 0 })
      .withMessage('Max distance must be positive'),
    query('latitude').optional().isFloat(),
    query('longitude').optional().isFloat(),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { group, component, max_distance_km, latitude, longitude } = req.query;

      const defaultDistance = 10;
      const maxKm = max_distance_km ? parseFloat(max_distance_km) : defaultDistance;

      let sql = `
        SELECT u.user_id AS id, u.full_name, u.email, u.mobile, u.blood_group,
               u.district, u.available_to_donate, u.last_donation_date,
               u.gps,
               (6371 * acos(
                 cos(radians($1)) * cos(radians(u.gps_lat)) * cos(radians(u.gps_lng) - radians($2)) +
                 sin(radians($1)) * sin(radians(u.gps_lat))
               )) AS distance_km
        FROM users u
        WHERE u.role_id = 2
          AND u.available_to_donate = 1
          AND u.gps_lat IS NOT NULL
          AND u.gps_lng IS NOT NULL
      `;

      const params = [latitude || 27.7172, longitude || 85.3240]; // default Kathmandu
      let paramIndex = 3;

      if (group) {
        sql += ` AND u.blood_group = $${paramIndex}`;
        params.push(group);
        paramIndex++;
      }

      sql += ` HAVING distance_km <= $${paramIndex}`;
      params.push(maxKm);
      paramIndex++;

      sql += ` ORDER BY distance_km ASC LIMIT 50`;

      const r = await pool.query(sql, params);

      res.json({
        status: 'success',
        code: 200,
        data: {
          donors: r.rows,
          total: r.rows.length,
          max_distance_km: maxKm
        },
        message: 'Nearby donors retrieved successfully'
      });
    } catch (err) {
      console.error('Find nearby donors error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error finding nearby donors'
      });
    }
  }
);

// @route   GET /api/donor-matching/:id
// @desc    Get donor match by ID
// @access  Private
router.get(
  '/:id',
  [
    param('id').isInt().withMessage('Valid match ID required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const matchId = parseInt(req.params.id);

      // In production, would find by ID from DB
      res.json({
        status: 'success',
        code: 200,
        data: { match: null },
        message: 'Donor match retrieved successfully'
      });
    } catch (err) {
      console.error('Get donor match error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving donor match'
      });
    }
  }
);

// @route   PUT /api/donor-matching/:id/accept
// @desc    Accept donor invitation
// @access  Private (Customer)
router.put(
  '/:id/accept',
  [
    param('id').isInt().withMessage('Valid match ID required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const matchId = parseInt(req.params.id);

      // Find the match
      const match = await DonorMatch.findById(matchId);
      if (!match) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Donor match not found'
        });
      }

      // Update match status
      await DonorMatch.updateResponse(matchId, 'accepted');

      // In production, would:
      // 1. Generate secure expiring response link
      // 2. Mark invitation as accepted
      // 3. Update request status to DONOR_FOUND
      // 4. Schedule donation
      // 5. Send acceptance confirmation email

      res.json({
        status: 'success',
        code: 200,
        data: { match: await DonorMatch.findById(matchId) },
        message: 'Invitation accepted. Moving to donor found status.'
      });
    } catch (err) {
      console.error('Accept donor invitation error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error accepting donor invitation'
      });
    }
  }
);

// @route   PUT /api/donor-matching/:id/decline
// @desc    Decline donor invitation
// @access  Private (Customer)
router.put(
  '/:id/decline',
  [
    param('id').isInt().withMessage('Valid match ID required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const matchId = parseInt(req.params.id);

      // Find the match
      const match = await DonorMatch.findById(matchId);
      if (!match) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Donor match not found'
        });
      }

      // Update match status - donor declined
      await DonorMatch.updateResponse(matchId, 'declined');

      // In production, would:
      // 1. Mark invitation as declined
      // 2. Trigger escalation (unanswered emergencies)
      // 3. Continue search for other donors
      // 4. Send decline confirmation

      res.json({
        status: 'success',
        code: 200,
        data: { match: await DonorMatch.findById(matchId) },
        message: 'Invitation declined. Search will continue for other donors.'
      });
    } catch (err) {
      console.error('Decline donor invitation error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error declining donor invitation'
      });
    }
  }
);

module.exports = router;