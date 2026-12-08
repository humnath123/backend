const express = require('express');
const router = express.Router();
const { body, param, query, validationResult } = require('express-validator');
const DonorMatch = require('../Models/donor_matches');
const BloodRequest = require('../Models/blood_requests');
const User = require('../Models/users');
const pool = require('../Database/pg.js').getPool();
const { auth, checkRole } = require('../Middleware/auth');
const { generateToken, sendEmail, sendDonationInvitation } = require('../Utils/mailer');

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

      // Email the donor at their real address instead of a placeholder. A send
      // failure must not fail the request, because the match row already exists.
      const donorRow = await pool.query(
        'SELECT full_name, email FROM users WHERE user_id = $1',
        [user_id]
      );
      const donor = donorRow.rows[0];

      if (donor && donor.email) {
        const invitation = {
          blood_group: request.blood_group,
          component: component,
          units: units,
          hospital_name: hospital,
          location: location,
          urgency: urgency,
          response_deadline: response_deadline
        };

        try {
          await sendDonationInvitation(donor.email, donor.full_name || 'Donor', invitation);
        } catch (mailErr) {
          console.error('Donor invitation email failed:', mailErr.message);
        }
      }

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
        SELECT id, full_name, email, mobile, blood_group,
               district, available_to_donate, last_donation_date,
               gps, distance_km
        FROM (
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
        ) AS sub
      `;

      const params = [latitude || 27.7172, longitude || 85.3240]; // default Kathmandu
      let paramIndex = 3;

      const outerConditions = [];
      if (group) {
        outerConditions.push(`blood_group = $${paramIndex}`);
        params.push(group);
        paramIndex++;
      }
      outerConditions.push(`distance_km <= $${paramIndex}`);
      params.push(maxKm);
      paramIndex++;

      sql += ` WHERE ${outerConditions.join(' AND ')}`;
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

// @route   GET /api/donor-matching/network-map
// @desc    Get all donors with GPS coordinates for network map visualization
// @access  Private (Hospital/NGO/Blood Bank/Admin)
router.get(
  '/network-map',
  [
    query('group').optional().isIn(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])
      .withMessage('Valid blood group optional'),
    query('limit').optional().isInt({ min: 1, max: 1000 })
      .withMessage('Limit must be between 1 and 1000'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { group, limit } = req.query;
      const resultLimit = limit ? parseInt(limit) : 500;

      let sql = `
        SELECT u.user_id AS id, u.full_name, u.email, u.mobile, u.blood_group,
               u.district, u.available_to_donate, u.last_donation_date,
               u.gps_lat AS latitude, u.gps_lng AS longitude,
               u.gps,
               dp.total_donations,
               dp.next_eligible_date
        FROM users u
        LEFT JOIN donor_profiles dp ON dp.user_id = u.user_id
        WHERE u.role_id = 2
          AND u.is_active = 1
          AND u.gps_lat IS NOT NULL
          AND u.gps_lng IS NOT NULL
      `;

      const params = [];
      let paramIndex = 1;

      if (group) {
        sql += ` AND u.blood_group = $${paramIndex}`;
        params.push(group);
        paramIndex++;
      }

      sql += ` ORDER BY u.created_at DESC LIMIT $${paramIndex}`;
      params.push(resultLimit);

      const r = await pool.query(sql, params);

      const donors = r.rows.map(d => ({
        id: d.id,
        fullName: d.full_name,
        email: d.email,
        mobile: d.mobile,
        bloodGroup: d.blood_group,
        district: d.district,
        availableToDonate: !!d.available_to_donate,
        lastDonationDate: d.last_donation_date ? new Date(d.last_donation_date).toISOString() : null,
        latitude: parseFloat(d.latitude),
        longitude: parseFloat(d.longitude),
        totalDonations: d.total_donations || 0,
        nextEligibleDate: d.next_eligible_date ? new Date(d.next_eligible_date).toISOString() : null,
      }));

      res.json({
        status: 'success',
        code: 200,
        data: {
          donors,
          total: donors.length,
        },
        message: 'Network map donors retrieved successfully'
      });
    } catch (err) {
      console.error('Network map error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving network map donors'
      });
    }
  }
);

// @route   GET /api/donor-matching/mine
// @desc    Get invitations sent directly to the logged-in donor
// @access  Private (Customer/Donor)
router.get(
  '/mine',
  async (req, res) => {
    try {
      const limit = Math.min(parseInt(req.query.limit, 10) || 50, 100);
      const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
      const r = await pool.query(
        `SELECT dm.match_id, dm.request_id, dm.component, dm.units, dm.hospital, dm.location,
                dm.urgency, dm.status, dm.responded, dm.declined, dm.created_at,
                br.blood_group, br.priority, br.required_date, br.status AS request_status,
                h.id AS hospital_id, h.name AS hospital_name
         FROM donor_matches dm
         LEFT JOIN blood_requests br ON br.request_id = dm.request_id
         LEFT JOIN hospitals h ON h.id = br.hospital_id
         WHERE dm.user_id = $1
         ORDER BY dm.created_at DESC
         LIMIT $2 OFFSET $3`,
        [req.user.id, limit, offset]
      );
      res.json({
        status: 'success',
        code: 200,
        data: { invitations: r.rows, total: r.rows.length },
        message: 'Donor invitations retrieved successfully'
      });
    } catch (err) {
      console.error('Get my donor invitations error:', err);
      res.status(500).json({ status: 'error', code: 500, message: 'Server error retrieving invitations' });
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

      // A donor can only respond to their own invitation.
      if (match.user_id !== req.user.id && req.user.roleId !== 1) {
        return res.status(403).json({
          status: 'error',
          code: 403,
          message: 'Access denied. This invitation is not yours.'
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

      // A donor can only respond to their own invitation.
      if (match.user_id !== req.user.id && req.user.roleId !== 1) {
        return res.status(403).json({
          status: 'error',
          code: 403,
          message: 'Access denied. This invitation is not yours.'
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

// Blood group compatibility matrix
const BLOOD_COMPATIBILITY = {
  'O-': ['O-'],
  'O+': ['O-', 'O+'],
  'A-': ['O-', 'A-'],
  'A+': ['O-', 'O+', 'A-', 'A+'],
  'B-': ['O-', 'B-'],
  'B+': ['O-', 'O+', 'B-', 'B+'],
  'AB-': ['O-', 'A-', 'B-', 'AB-'],
  'AB+': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+']
};

function getCompatibleGroups(requestBloodGroup) {
  return BLOOD_COMPATIBILITY[requestBloodGroup] || [requestBloodGroup];
}

function calculateMatchScore(donor, request, requestBloodGroup, requestComponent) {
  let score = 0;
  const weights = {
    bloodGroupMatch: 30,
    distance: 25,
    availability: 20,
    eligibility: 15,
    lastDonationRecency: 10
  };

  // Blood group compatibility (exact match = 100%, compatible = 70%)
  const compatibleGroups = getCompatibleGroups(requestBloodGroup);
  if (donor.blood_group === requestBloodGroup) {
    score += weights.bloodGroupMatch;
  } else if (compatibleGroups.includes(donor.blood_group)) {
    score += Math.round(weights.bloodGroupMatch * 0.7);
  } else {
    return 0; // Incompatible
  }

  // Distance score (closer = higher score, max 20km)
  if (donor.distance_km !== null && donor.distance_km !== undefined) {
    const distanceScore = Math.max(0, weights.distance * (1 - donor.distance_km / 20));
    score += Math.round(distanceScore);
  }

  // Availability
  if (donor.available_to_donate) {
    score += weights.availability;
  }

  // Eligibility (based on last donation date)
  if (donor.last_donation_date) {
    const lastDonation = new Date(donor.last_donation_date);
    const daysSinceDonation = Math.floor((Date.now() - lastDonation.getTime()) / (1000 * 60 * 60 * 24));
    if (daysSinceDonation >= 90) {
      score += weights.eligibility;
    } else if (daysSinceDonation >= 60) {
      score += Math.round(weights.eligibility * 0.5);
    }
    // Recency bonus for recent regular donors
    if (daysSinceDonation <= 180) {
      score += weights.lastDonationRecency;
    }
  } else {
    // First-time donor bonus
    score += weights.eligibility;
    score += weights.lastDonationRecency;
  }

  return Math.min(100, score);
}

// @route   GET /api/donor-matching/smart
// @desc    Smart donor matching with compatibility scoring
// @access  Private (Hospital/NGO/Blood Bank/Admin)
router.get(
  '/smart',
  [
    query('request_id').isInt().withMessage('Valid request ID required'),
    query('max_distance_km').optional().isFloat({ min: 0, max: 100 }),
    query('min_score').optional().isInt({ min: 0, max: 100 }),
    query('limit').optional().isInt({ min: 1, max: 100 }),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { request_id, max_distance_km, min_score, limit } = req.query;
      const requestId = parseInt(request_id);
      const maxKm = max_distance_km ? parseFloat(max_distance_km) : 50;
      const minScore = min_score ? parseInt(min_score) : 40;
      const resultLimit = limit ? parseInt(limit) : 20;

      // Get request details
      const requestRes = await pool.query(
        `SELECT br.*, h.latitude as hospital_lat, h.longitude as hospital_lng, h.name as hospital_name
         FROM blood_requests br
         JOIN hospitals h ON h.id = br.hospital_id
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
      const requestBloodGroup = request.blood_group;
      const requestComponent = request.component;
      const hospitalLat = request.hospital_lat || request.location_latitude;
      const hospitalLng = request.hospital_lng || request.location_longitude;

      if (!hospitalLat || !hospitalLng) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Hospital location not available'
        });
      }

      // Get compatible blood groups
      const compatibleGroups = getCompatibleGroups(requestBloodGroup);
      const groupPlaceholders = compatibleGroups.map((_, i) => `$${i + 1}`).join(',');
      
      // Find eligible donors
      // The distance is a computed column, so it has to be filtered in an outer
      // query: PostgreSQL does not allow a SELECT alias inside WHERE/HAVING.
      const donorsRes = await pool.query(
        `SELECT * FROM (
           SELECT u.user_id AS id, u.full_name, u.email, u.mobile, u.blood_group,
                  u.district, u.available_to_donate, u.last_donation_date,
                  u.gps_lat, u.gps_lng,
                  dp.total_donations, dp.next_eligible_date, dp.health_screening_status,
                  (6371 * acos(
                    cos(radians($${compatibleGroups.length + 1})) * cos(radians(u.gps_lat)) * cos(radians(u.gps_lng) - radians($${compatibleGroups.length + 2})) +
                    sin(radians($${compatibleGroups.length + 1})) * sin(radians(u.gps_lat))
                  )) AS distance_km
           FROM users u
           LEFT JOIN donor_profiles dp ON dp.user_id = u.user_id
           WHERE u.role_id = 2
             AND u.available_to_donate = 1
             AND u.gps_lat IS NOT NULL
             AND u.gps_lng IS NOT NULL
             AND u.blood_group IN (${groupPlaceholders})
         ) candidates
         WHERE distance_km <= $${compatibleGroups.length + 3}
         ORDER BY distance_km ASC
         LIMIT 200`,
        [...compatibleGroups, hospitalLat, hospitalLng, maxKm]
      );

      // Score and filter donors
      const scoredDonors = donorsRes.rows
        .map(donor => ({
          ...donor,
          distance_km: donor.distance_km ? Math.round(donor.distance_km * 10) / 10 : null,
          matchScore: calculateMatchScore(donor, request, requestBloodGroup, requestComponent),
          compatible: compatibleGroups.includes(donor.blood_group),
          exactMatch: donor.blood_group === requestBloodGroup
        }))
        .filter(d => d.matchScore >= minScore)
        .sort((a, b) => b.matchScore - a.matchScore)
        .slice(0, resultLimit);

      // Group by compatibility
      const exactMatches = scoredDonors.filter(d => d.exactMatch);
      const compatibleMatches = scoredDonors.filter(d => d.compatible && !d.exactMatch);

      res.json({
        status: 'success',
        code: 200,
        data: {
          request: {
            requestId: request.request_id,
            bloodGroup: requestBloodGroup,
            component: requestComponent,
            unitsRequested: request.units_requested,
            hospitalName: request.hospital_name,
            priority: request.priority
          },
          matches: {
            exact: exactMatches,
            compatible: compatibleMatches,
            total: scoredDonors.length
          },
          scoring: {
            weights: {
              bloodGroupMatch: 30,
              distance: 25,
              availability: 20,
              eligibility: 15,
              lastDonationRecency: 10
            },
            minScore,
            maxDistanceKm: maxKm
          }
        },
        message: 'Smart donor matching completed'
      });
    } catch (err) {
      console.error('Smart donor matching error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error during smart donor matching'
      });
    }
  }
);

// @route   POST /api/donor-matching/notify-matched
// @desc    Notify matched donors for a request
// @access  Private (Hospital/NGO/Blood Bank/Admin)
router.post(
  '/notify-matched',
  [
    body('request_id').isInt().withMessage('Valid request ID required'),
    body('donor_ids').isArray({ min: 1 }).withMessage('At least one donor ID required'),
    body('message').optional().isString(),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { request_id, donor_ids, message } = req.body;
      const requestId = parseInt(request_id);

      // Get request details
      const requestRes = await pool.query(
        `SELECT br.*, h.name as hospital_name, h.address as hospital_address
         FROM blood_requests br
         JOIN hospitals h ON h.id = br.hospital_id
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

      // Create donor matches and send notifications
      const email = require('../services/email');
      const results = [];

      for (const donorId of donor_ids) {
        // Check if already matched
        const existing = await pool.query(
          'SELECT match_id FROM donor_matches WHERE request_id = $1 AND user_id = $2',
          [requestId, donorId]
        );

        if (existing.rows.length > 0) {
          results.push({ donorId, status: 'already_matched', matchId: existing.rows[0].match_id });
          continue;
        }

        // Create match record
        const matchRes = await pool.query(
          `INSERT INTO donor_matches (request_id, user_id, component, units, hospital, location, urgency, status, invitation_sent, responded, declined)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'SEARCHING_DONORS', 1, 0, 0)
           RETURNING match_id`,
          [requestId, donorId, request.component, request.units_requested, request.hospital_name, request.hospital_address, request.priority]
        );

        const matchId = matchRes.rows[0].match_id;

        // Get donor info
        const donorRes = await pool.query(
          'SELECT user_id, full_name, email, mobile, blood_group FROM users WHERE user_id = $1',
          [donorId]
        );

        if (donorRes.rows.length > 0) {
          const donor = donorRes.rows[0];

          // Send email notification
          await email.enqueue({
            to: donor.email,
            template: 'event',
            essential: true,
            dedupeKey: `match:${matchId}:${donorId}`,
            data: {
              type: 'DONOR_MATCH',
              color: '#2e7d32',
              label: 'YOU ARE A MATCH',
              subject: `You're a match for ${request.blood_group} ${request.component} request`,
              userName: donor.full_name,
              eventName: `${request.blood_group} ${request.component} - ${request.units_requested} units`,
              organizer: request.hospital_name,
              dayDate: new Date(request.required_date).toLocaleDateString(),
              time: new Date(request.required_date).toLocaleTimeString(),
              venue: request.hospital_address,
              viewLink: `${process.env.APP_BASE_URL}/matches/${matchId}`,
              mapLink: `https://maps.google.com/?q=${request.location_latitude},${request.location_longitude}`,
              customMessage: message,
              matchId
            }
          }).catch(() => {});

          // Create in-app notification
          await pool.query(
            `INSERT INTO notifications (user_id, type, title, body, priority, data)
             VALUES ($1, 'DONOR_INVITE', $2, $3, 'HIGH', $4)`,
            [donorId, `Match found: ${request.blood_group} ${request.component}`,
             `You've been matched for a ${request.priority} request at ${request.hospital_name}`,
             JSON.stringify({ matchId, requestId, bloodGroup: request.blood_group, component: request.component, hospitalId: request.hospital_id })]
          ).catch(() => {});
        }

        results.push({ donorId, status: 'notified', matchId });
      }

      // Update request status if it was SEARCHING_DONORS
      if (['SEARCHING_DONORS', 'APPROVED'].includes(request.status)) {
        await pool.query(
          `UPDATE blood_requests SET status = 'DONOR_FOUND', updated_at = CURRENT_TIMESTAMP WHERE request_id = $1`,
          [requestId]
        );
        await pool.query(
          `INSERT INTO blood_request_status_history (request_id, from_status, to_status, actor_id, actor_role, note)
           VALUES ($1, $2, 'DONOR_FOUND', $3, $4, $5)`,
          [requestId, request.status, req.user.id, req.user.role, `Donors notified via smart matching`]
        );
      }

      res.json({
        status: 'success',
        code: 200,
        data: { results, notifiedCount: results.filter(r => r.status === 'notified').length },
        message: `Notified ${results.filter(r => r.status === 'notified').length} matched donors`
      });
    } catch (err) {
      console.error('Notify matched donors error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error notifying matched donors'
      });
    }
  }
);

module.exports = router;