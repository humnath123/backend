const express = require('express');
const router = express.Router();
const { body, param, validationResult } = require('express-validator');
const BloodRequest = require('../Models/blood_requests');
const User = require('../Models/users');
const Organization = require('../Models/organizations');
const { auth, checkRole } = require('../Middleware/auth');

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

// Configure nodemailer transport
const nodemailer = require('nodemailer');
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT),
  secure: process.env.SMTP_SECURE === 'true',
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS
  }
});

// Transportation statuses
const TRANSPORT_STATUSES = ['PENDING', 'ASSIGNED', 'BLOOD_COLLECTED', 'IN_TRANSIT', 'DELIVERED', 'FAILED', 'CANCELLED'];

// Helper: Format date for display
const formatDate = (dateStr) => {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  return `${date.getFullYear()}-${(date.getMonth() + 1).toString().padStart(2, '0')}-${date.getDate().toString().padStart(2, '0')}`;
};

// Helper: Format datetime for display
const formatDateTime = (dateStr) => {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  return `${formatDate(dateStr)} ${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
};

// @route   POST /api/transportation/requests
// @desc    Create a new transportation request
// @access  Private (Hospital/Blood Bank)
router.post(
  '/',
  [
    auth,
    checkRole(['HOSPITAL', 'BLOOD_BANK']),
    body('requestId').isInt().withMessage('Valid request ID required'),
    body('component').isIn(['Whole Blood', 'PRBC', 'Platelets', 'FFP']).withMessage('Valid component required'),
    body('quantity').isInt({ min: 1 }).withMessage('Units must be at least 1'),
    body('pickupLocation').notEmpty().withMessage('Pickup location required'),
    body('destination').notEmpty().withMessage('Destination required'),
    body('pickupDateTime').notEmpty().withMessage('Pickup datetime required'),
    body('deliveryDateTime').notEmpty().withMessage('Delivery datetime required'),
    body('assignedTo').notEmpty().withMessage('Assigned personnel required'),
    body('temperatureCheck').optional().isIn(['NORMAL', 'WARNING', 'CRITICAL']).withMessage('Invalid temperature check'),
    body('handlingChecks').optional().isString().withMessage('Handling checks must be string'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        requestId, component, quantity, pickupLocation, destination,
        pickupDateTime, deliveryDateTime, assignedTo, temperatureCheck, handlingChecks
      } = req.body;

      // Find the blood request to verify it exists and get details
      const request = await BloodRequest.findById(requestId);
      if (!request) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Blood request not found'
        });
      }

      // In production, would save to transportation_requests and transportation_assignments tables
      // For now, simulate transportation request creation
      const transportId = `TRANS-${Date.now()}-${Math.random().toString(36).substr(2, 8).toUpperCase()}`;

      // Simulate assigning transportation
      const transportationData = {
        transportId,
        requestId,
        component,
        quantity,
        pickupLocation,
        destination,
        pickupDateTime: pickupDateTime,
        deliveryDateTime: deliveryDateTime,
        assignedTo,
        status: 'PENDING',
        temperatureCheck: temperatureCheck || 'NORMAL',
        handlingChecks: handlingChecks || '',
        createdAt: new Date().toISOString(),
      };

      // Send notification to relevant parties
      // await transporter.sendMail({
      //   from: process.env.MAIL_FROM,
      //   to: '', // Would get recipient email based on role
      //   subject: 'Transportation Request Created',
      //   html: `Transportation request ${transportId} has been created for blood component ${component}, ${quantity} units.`
      // });

      res.json({
        status: 'success',
        code: 201,
        data: { transportation: transportationData },
        message: 'Transportation request created successfully.'
      });
    } catch (err) {
      console.error('Create transportation error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error creating transportation request'
      });
    }
  }
);

// @route   GET /api/transportation/requests
// @desc    Get transportation requests with filters
// @access  Private (Hospital/Blood Bank/NGO/admin)
router.get(
  '/',
  [
    auth,
    // Optional query params: status, requestId, assignedTo
  ],
  async (req, res) => {
    try {
      // In production, would query transportation_requests table with filters
      // For now, return empty array
      res.json({
        status: 'success',
        code: 200,
        data: { transports: [], total: 0 },
        message: 'Transportation requests retrieved successfully'
      });
    } catch (err) {
      console.error('Get transportation requests error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving transportation requests'
      });
    }
  }
);

// @route   GET /api/transportation/requests/:transportId
// @desc    Get transportation request by ID
// @access  Private
router.get(
  '/:transportId',
  [
    param('transportId').isString().withMessage('Valid transport ID required'),
  ],
  async (req, res) => {
    try {
      const transportId = req.params.transportId;
      
      // In production, would query transportation_requests by transportId
      // For now, return mock data
      const mockTransport = {
        transportId,
        requestId: 1,
        component: 'PRBC',
        quantity: 2,
        pickupLocation: 'General Hospital, Kathmandu',
        destination: 'Community Hospital, Pokhara',
        pickupDateTime: formatDateTime('2024-01-20T10:00:00'),
        deliveryDateTime: formatDateTime('2024-01-20T14:00:00'),
        assignedTo: 'Dr. Sharma',
        status: 'DELIVERED',
        temperatureCheck: 'NORMAL',
        handlingChecks: 'Maintained cold chain throughout',
        createdAt: formatDateTime('2024-01-18T09:30:00'),
      };

      res.json({
        status: 'success',
        code: 200,
        data: { transport: mockTransport },
        message: 'Transportation request retrieved successfully'
      });
    } catch (err) {
      console.error('Get transportation request error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving transportation request'
      });
    }
  }
);

// @route   PUT /api/transportation/requests/:transportId/status
// @desc    Update transportation status
// @access  Private (Hospital/Blood Bank/NGO/admin)
router.put(
  '/:transportId/status',
  [
    param('transportId').isString().withMessage('Valid transport ID required'),
    body('status').isIn(TRANSPORT_STATUSES).withMessage('Valid status required'),
    body('notes').optional().trim(),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const transportId = req.params.transportId;
      const { status, notes } = req.body;

      // In production, would update transportation_requests status
      // For now, simulate status update
      const validTransitions = {
        PENDING: ['ASSIGNED', 'CANCELLED'],
        ASSIGNED: ['BLOOD_COLLECTED', 'CANCELLED'],
        BLOOD_COLLECTED: ['IN_TRANSIT', 'CANCELLED'],
        IN_TRANSIT: ['DELIVERED', 'FAILED', 'CANCELLED'],
        DELIVERED: [], // Terminal state
        FAILED: [], // Terminal state
        CANCELLED: [], // Terminal state
      };

      // Check if transition is valid
      const currentStatus = 'PENDING'; // Would get from DB
      if (!validTransitions[currentStatus] || !validTransitions[currentStatus].includes(status)) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: `Invalid status transition from ${currentStatus} to ${status}`
        });
      }

      res.json({
        status: 'success',
        code: 200,
        data: { transportId, status, notes },
        message: `Transportation status updated to ${status}.`
      });
    } catch (err) {
      console.error('Update transportation status error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error updating transportation status'
      });
    }
  }
);

module.exports = router;