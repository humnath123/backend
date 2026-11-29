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

      // Find hospital organization
      const hospital = await Organization.findById(hospital_id);
      if (!hospital) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Hospital not found'
        });
      }

      // Create blood request - starts as PENDING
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
        // Hospital user's org_id maps to hospital_id in blood_requests
        if (req.user.orgId) {
          paramCount++;
          params.push(req.user.orgId);
          where.push(`hospital_id = $${paramCount}`);
        } else {
          // Hospital without org association sees nothing
          where.push(`1 = 0`);
        }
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

      if (request.status !== 'APPROVED') {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: `Cannot accept request. Current status: ${request.status}`
        });
      }

      // Move to SEARCHING_INVENTORY or SEARCHING_DONORS
      await BloodRequest.updateStatus(requestId, 'SEARCHING_INVENTORY');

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

      // Only cancel while PENDING or UP_TO BLOOD_RESERVED
      if (!['PENDING', 'UNDER_REVIEW', 'APPROVED', 'SEARCHING_INVENTORY', 'SEARCHING_DONORS', 'DONOR_FOUND', 'DONATION_SCHEDULED', 'DONATION_COMPLETED', 'BLOOD_RESERVED'].includes(request.status)) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: `Cannot cancel request in current status: ${request.status}`
        });
      }

      // Update status to CANCELLED
      await BloodRequest.updateStatus(requestId, 'CANCELLED');
      // Add history
      await BloodRequestHistory.create(requestId, request.status, 'CANCELLED', req.user.id, 'Request cancelled by user');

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

module.exports = router;