const express = require('express');
const router = express.Router();
const { body, param, validationResult } = require('express-validator');
const Event = require('../Models/events');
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

// Helper: Format date for display
const formatDate = (dateStr) => {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  return `${date.getFullYear()}-${(date.getMonth() + 1).toString().padStart(2, '0')}-${date.getDate().toString().padStart(2, '0')}`;
};

// Transportation statuses
const EVENT_STATUSES = ['DRAFT', 'PUBLISHED', 'CANCELLED', 'COMPLETED'];

// @route   POST /api/events
// @desc    Create a new event
// @access  Private (Hospital/NGO)
router.post(
  '/',
  [
    auth,
    checkRole(['HOSPITAL', 'NGO']),
    body('title').notEmpty().withMessage('Event title required'),
    body('description').notEmpty().withMessage('Event description required'),
    body('category').isIn(['Donation Camp', 'Awareness Program', 'Emergency Drive', 'Community Event', 'Volunteer Recruitment']).withMessage('Valid category required'),
    body('date').notEmpty().withMessage('Event date required'),
    body('startTime').optional().isString(),
    body('endTime').optional().isString(),
    body('venue').notEmpty().withMessage('Venue required'),
    body('address').notEmpty().withMessage('Address required'),
    body('province').notEmpty().withMessage('Province required'),
    body('district').notEmpty().withMessage('District required'),
    body('municipality').notEmpty().withMessage('Municipality required'),
    body('ward').optional().isInt().withMessage('Valid ward required'),
    body('gps').optional().isString(),
    body('contactPerson').notEmpty().withMessage('Contact person required'),
    body('contactPhone').notEmpty().withMessage('Contact phone required'),
    body('targetGroups').optional().isString(),
    body('capacity').optional().isInt({ min: 1 }).withMessage('Capacity must be at least 1'),
    body('registrationDeadline').optional().isString(),
    body('eligibilityInfo').optional().isString(),
    body('organizer').notEmpty().withMessage('Organizer required'),
    body('banner').optional().isString(),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        title, description, category, date, startTime, endTime,
        venue, address, province, district, municipality, ward,
        gps, contactPerson, contactPhone, targetGroups, capacity,
        registrationDeadline, eligibilityInfo, organizer, banner
      } = req.body;

      // In production, would save to events table with organizer info
      // For now, simulate event creation
      const eventId = `EVENT-${Date.now()}-${Math.random().toString(36).substr(2, 8).toUpperCase()}`;

      const eventData = {
        eventId,
        title,
        description,
        category,
        date,
        startTime,
        endTime,
        venue,
        address,
        province,
        district,
        municipality,
        ward: ward || 0,
        gps,
        contactPerson,
        contactPhone,
        targetGroups,
        capacity: capacity || 0,
        registrationDeadline,
        eligibilityInfo,
        organizer,
        banner,
        status: 'DRAFT',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      // Send notification about new event
      // await transporter.sendMail({
      //   from: process.env.MAIL_FROM,
      //   to: '', // Would get recipients based on role and location
      //   subject: 'New Blood Donation Event Created',
      //   html: `New event: ${title} on ${date}. Organizer: ${organizer}.`,
      // });

      res.json({
        status: 'success',
        code: 201,
        data: { event: eventData },
        message: 'Event created successfully. Event is in DRAFT status by default.'
      });
    } catch (err) {
      console.error('Create event error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error creating event'
      });
    }
  }
);

// @route   GET /api/events
// @desc    Get events with filters and pagination
// @access  Private (All roles)
router.get(
  '/',
  [
    // Optional query params: status, category, province, district, search
  ],
  async (req, res) => {
    try {
      // In production, would query events table with pagination
      // For now, return mock data
      const mockEvents = [
        {
          eventId: 'EVENT-001',
          title: 'Blood Donation Camp',
          description: 'Summer blood donation camp',
          category: 'Donation Camp',
          date: '2024-02-15',
          startTime: '09:00',
          endTime: '16:00',
          venue: 'Main Hall',
          address: 'Kathmandu Main Road',
          province: 'Bagmati',
          district: 'Kathmandu',
          municipality: 'Kathmandu',
          ward: 5,
          gps: '27.7172, 85.3240',
          contactPerson: 'Dr. Sharma',
          contactPhone: '9841234567',
          targetGroups: 'A+, B+',
          capacity: 100,
          registrationDeadline: '2024-02-10',
          eligibilityInfo: 'Healthy individuals aged 18-60',
          organizer: 'General Hospital',
          banner: '',
          status: 'PUBLISHED',
          createdAt: '2024-01-10',
        },
        {
          eventId: 'EVENT-002',
          title: 'Awareness Program',
          description: 'Blood donation awareness session',
          category: 'Awareness Program',
          date: '2024-02-20',
          startTime: '10:00',
          endTime: '12:00',
          venue: 'Conference Room',
          address: 'Community Hospital',
          province: 'Gandaki',
          district: 'Pokhara',
          municipality: 'Pokhara',
          ward: 3,
          gps: '28.2096, 83.9853',
          contactPerson: 'Ms. Karki',
          contactPhone: '9851234567',
          targetGroups: 'All blood groups',
          capacity: 50,
          organizer: 'NGO Partner',
          status: 'DRAFT',
          createdAt: '2024-01-12',
        },
      ];

      res.json({
        status: 'success',
        code: 200,
        data: { events: mockEvents, total: mockEvents.length },
        message: 'Events retrieved successfully'
      });
    } catch (err) {
      console.error('Get events error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving events'
      });
    }
  }
);

// @route   GET /api/events/:eventId
// @desc    Get event by ID
// @access  Private
router.get(
  '/:eventId',
  [
    param('eventId').isString().withMessage('Valid event ID required'),
  ],
  async (req, res) => {
    try {
      const eventId = req.params.eventId;
      
      // In production, would query events table by eventId
      // For now, return mock data
      const mockEvent = {
        eventId,
        title: 'Sample Event',
        description: 'This is a sample event description',
        category: 'Donation Camp',
        date: '2024-03-15',
        startTime: '09:00',
        endTime: '16:00',
        venue: 'Main Hall',
        address: 'Kathmandu',
        province: 'Bagmati',
        district: 'Kathmandu',
        municipality: 'Kathmandu',
        ward: 5,
        gps: '27.7172, 85.3240',
        contactPerson: 'Dr. Sharma',
        contactPhone: '9841234567',
        targetGroups: 'A+, B+, O+',
        capacity: 100,
        registrationDeadline: '2024-03-10',
        eligibilityInfo: 'Healthy individuals aged 18-60',
        organizer: 'General Hospital',
        banner: '',
        status: 'PUBLISHED',
        createdAt: '2024-01-10',
        updatedAt: '2024-01-15',
      };

      res.json({
        status: 'success',
        code: 200,
        data: { event: mockEvent },
        message: 'Event retrieved successfully'
      });
    } catch (err) {
      console.error('Get event error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving event'
      });
    }
  }
);

// @route   PUT /api/events/:eventId/status
// @desc    Update event status (DRAFT, PUBLISHED, CANCELLED, COMPLETED)
// @access  Private (Hospital/NGO)
router.put(
  '/:eventId/status',
  [
    param('eventId').isString().withMessage('Valid event ID required'),
    body('status').isIn(EVENT_STATUSES).withMessage('Valid status required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const eventId = req.params.eventId;
      const { status } = req.body;

      // In production, would update events table status
      // For now, simulate status update
      res.json({
        status: 'success',
        code: 200,
        data: { eventId, status },
        message: `Event status updated to ${status}.`
      });
    } catch (err) {
      console.error('Update event status error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error updating event status'
      });
    }
  }
);

// @route   PUT /api/events/:eventId/register
// @desc    Register for an event
// @access  Private (Customer/Donor)
router.put(
  '/:eventId/register',
  [
    param('eventId').isString().withMessage('Valid event ID required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const eventId = req.params.eventId;
      const { fullName, email, phone, emergencyContact } = req.body;

      // In production, would register user for event and save to event_registrations table
      // For now, simulate registration
      const registrationId = `REG-${Date.now()}-${Math.random().toString(36).substr(2, 8).toUpperCase()}`;

      res.json({
        status: 'success',
        code: 201,
        data: { registrationId, eventId },
        message: 'Event registration successful.'
      });
    } catch (err) {
      console.error('Register for event error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error registering for event'
      });
    }
  }
);

// @route   PUT /api/events/:eventId/cancel
// @desc    Cancel event registration
// @access  Private (Customer/Donor)
router.put(
  '/:eventId/cancel-registration',
  [
    param('eventId').isString().withMessage('Valid event ID required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const eventId = req.params.eventId;

      // In production, would update event_registrations status
      // For now, simulate cancellation
      res.json({
        status: 'success',
        code: 200,
        data: { eventId },
        message: 'Event registration cancelled.'
      });
    } catch (err) {
      console.error('Cancel event registration error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error cancelling event registration'
      });
    }
  }
);

// @route   GET /api/events/upcoming
// @desc    Get upcoming published events
// @access  Private
router.get(
  '/upcoming',
  async (req, res) => {
    try {
      // In production, would query published events upcoming in date
      // For now, return mock data
      const mockUpcoming = [
        {
          eventId: 'EVENT-001',
          title: 'Blood Donation Camp',
          date: '2024-02-15',
          category: 'Donation Camp',
          status: 'PUBLISHED',
        },
      ];

      res.json({
        status: 'success',
        code: 200,
        data: { events: mockUpcoming, total: 1 },
        message: 'Upcoming events retrieved successfully'
      });
    } catch (err) {
      console.error('Get upcoming events error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving upcoming events'
      });
    }
  }
);

// @route   GET /api/events/ngo/:ngoId
// @desc    Get events for NGO
// @access  Private (NGO)
router.get(
  '/ngo/:ngoId',
  [
    param('ngoId').isString().withMessage('Valid NGO ID required'),
  ],
  async (req, res) => {
    try {
      const ngoId = req.params.ngoId;

      // In production, would query events by NGO ID
      // For now, return mock data
      const mockNgoEvents = [
        {
          eventId: 'EVENT-003',
          title: 'NGO Awareness Campaign',
          description: 'Blood donation awareness campaign by NGO',
          category: 'Awareness Program',
          date: '2024-03-01',
          status: 'PUBLISHED',
        },
      ];

      res.json({
        status: 'success',
        code: 200,
        data: { events: mockNgoEvents, total: 1 },
        message: 'NGO events retrieved successfully'
      });
    } catch (err) {
      console.error('Get NGO events error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving NGO events'
      });
    }
  }
);

module.exports = router;