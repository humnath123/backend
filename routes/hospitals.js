const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const bcrypt = require('bcryptjs');
const { auth } = require('../Middleware/auth');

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
const Organization = require('../Models/organizations');
const User = require('../Models/users');

// Hospital registration route
// @route   POST /api/auth/register-hospital
// @desc    Register a new hospital (PENDING approval)
// @access  Public
router.post(
  '/register-hospital',
  [
    body('name').notEmpty().withMessage('Hospital name required'),
    body('type').isIn(['Government', 'Private', 'Teaching', 'Community'])
      .withMessage('Valid hospital type required'),
    body('registration_number').notEmpty().withMessage('Registration number required'),
    body('pan_vat').optional(),
    body('official_email').isEmail().withMessage('Valid official email required'),
    body('phone').notEmpty().withMessage('Phone required'),
    body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
    body('address').notEmpty().withMessage('Address required'),
    body('gps').optional(),
    body('operating_hours').optional(),
    body('operating_licence').optional(),
    body('registration_certificate').optional(),
    body('pan_certificate').optional(),
    body('authorized_representative_name').notEmpty().withMessage('Representative name required'),
    body('identity_document').optional(),
    body('authorization_letter').optional(),
    body('blood_bank_available').isBoolean().withMessage('Blood bank available flag required'),
    body('authorization_document').optional(),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        name, type, registration_number, pan_vat,
        official_email, phone, password,
        address, gps, operating_hours,
        operating_licence, registration_certificate, pan_certificate,
        authorized_representative_name, identity_document,
        authorization_letter, blood_bank_available, authorization_document
      } = req.body;

      // Hash password
      const saltRounds = 10;
      const passwordHash = await bcrypt.hash(password, saltRounds);

      // Check if email or registration number already exists
      const existingOrg = await Organization.findByRegistrationNumber(registration_number);
      if (existingOrg) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Hospital registration number already exists'
        });
      }

      const existingEmail = await Organization.findByEmail(official_email);
      if (existingEmail) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Hospital email already registered'
        });
      }

       // Persist organization
       const org = await Organization.create({
         org_type: 'HOSPITAL',
         registration_number,
         name,
         email: official_email,
         phone,
         password_hash: passwordHash,
         address,
         GPS: gps || null,
         admin_remarks: null
       });

       res.status(201).json({
         status: 'success',
         code: 201,
         data: {
           message: 'Hospital registration submitted successfully. Please wait for admin approval.',
           orgId: org.org_id,
           orgType: type,
           registrationNumber: registration_number,
           status: 'PENDING'
         },
         message: 'Your hospital registration has been submitted successfully. Please wait for admin approval.',
         requiresApproval: true
       });

    } catch (err) {
      console.error('Hospital registration error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error during hospital registration'
      });
    }
  }
);

// NGO registration route
// @route   POST /api/auth/register-ngo
// @desc    Register a new NGO (auto-login as UNVERIFIED)
// @access  Public
router.post(
  '/register-ngo',
  [
    body('official_name').notEmpty().withMessage('Official name required'),
    body('registration_number').notEmpty().withMessage('Registration number required'),
    body('official_email').isEmail().withMessage('Valid official email required'),
    body('phone').notEmpty().withMessage('Phone required'),
    body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
    body('office_address').notEmpty().withMessage('Office address required'),
    body('province').notEmpty().withMessage('Province required'),
    body('district').notEmpty().withMessage('District required'),
    body('municipality').notEmpty().withMessage('Municipality required'),
    body('gps').optional(),
    body('logo').optional(),
    body('chairperson_name').notEmpty().withMessage('Chairperson name required'),
    body('objectives_and_activities').notEmpty().withMessage('Objectives and activities required'),
    body('pan_number').optional(),
    body('pan_certificate').optional(),
    body('registration_certificate').optional(),
    body('swc_affiliation').optional(),
    body('representative_identity_document').optional(),
    body('authorization_letter').optional(),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        official_name, registration_number, official_email, phone,
        password, office_address, province, district, municipality, gps,
        logo, chairperson_name, objectives_and_activities,
        pan_number, pan_certificate, registration_certificate,
        swc_affiliation, representative_identity_document, authorization_letter
      } = req.body;

      // Hash password
      const saltRounds = 10;
      const passwordHash = await bcrypt.hash(password, saltRounds);

      // Check if email or registration number already exists
      const existingOrg = await Organization.findByRegistrationNumber(registration_number);
      if (existingOrg) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'NGO registration number already exists'
        });
      }

      const existingEmail = await Organization.findByEmail(official_email);
      if (existingEmail) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'NGO email already registered'
        });
      }

      // Create organization with UNVERIFIED status
      const orgId = 1; // placeholder - use sequence in production
      
      // Create user associated with the organization
      const userId = 1; // placeholder - use sequence in production

      res.status(201).json({
        status: 'success',
        code: 201,
        data: {
          message: 'NGO registration successful. You can now log in with limited features.',
          orgType: 'NGO',
          verificationStatus: 'UNVERIFIED',
          registrationNumber: registration_number
        },
        message: 'NGO registration successful. You can now log in with limited features.',
        unverified: true,
        limitedFeatures: true
      });

    } catch (err) {
      console.error('NGO registration error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error during NGO registration'
      });
    }
  }
);

// Blood bank registration route
// @route   POST /api/auth/register-blood-bank
// @desc    Register a new blood bank (PENDING approval)
// @access  Public
router.post(
  '/register-blood-bank',
  [
    body('name').notEmpty().withMessage('Blood bank name required'),
    body('registration_number').notEmpty().withMessage('Registration number required'),
    body('pan').notEmpty().withMessage('PAN required'),
    body('official_email').isEmail().withMessage('Valid official email required'),
    body('phone').notEmpty().withMessage('Phone required'),
    body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
    body('address').notEmpty().withMessage('Address required'),
    body('gps').optional(),
    body('hours').optional(),
    body('operating_licence').optional(),
    body('registration_certificate').optional(),
    body('representative_identity_document').notEmpty().withMessage('Representative identity document required'),
    body('authorization_letter').notEmpty().withMessage('Authorization letter required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        name, registration_number, pan, official_email, phone,
        password, address, gps, hours,
        operating_licence, registration_certificate,
        representative_identity_document, authorization_letter
      } = req.body;

      // Hash password
      const saltRounds = 10;
      const passwordHash = await bcrypt.hash(password, saltRounds);

      // Check if registration number or PAN already exists
      const existingOrg = await Organization.findByRegistrationNumber(registration_number);
      if (existingOrg) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Blood bank registration number already exists'
        });
      }

      // Create organization with PENDING approval status
      res.status(201).json({
        status: 'success',
        code: 201,
        data: {
          message: 'Blood bank registration submitted successfully. Please wait for admin approval.',
          orgType: 'BLOOD_BANK',
          registrationNumber: registration_number,
          status: 'PENDING'
        },
        message: 'Your blood bank registration has been submitted successfully. Please wait for admin approval.',
        requiresApproval: true
      });

    } catch (err) {
      console.error('Blood bank registration error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error during blood bank registration'
      });
    }
  }
);

// @route   GET /api/hospitals
// @desc    List approved hospitals for dropdown pickers
// @access  Public
router.get('/', async (req, res) => {
  try {
    const pool = require('../Database/pg.js').getPool();
    const r = await pool.query(
      `SELECT org_id AS id, name, address AS district, org_type AS type, verification_status AS status
       FROM organizations
       WHERE org_type = 'HOSPITAL' AND verification_status = 'APPROVED'
       ORDER BY name ASC`
    );
    res.json({
      status: 'success',
      code: 200,
      data: r.rows,
      message: 'Approved hospitals retrieved successfully'
    });
  } catch (err) {
    console.error('Get hospitals error:', err);
    res.status(500).json({
      status: 'error',
      code: 500,
      message: 'Server error retrieving hospitals'
    });
  }
});

// Customer login with role-based redirect
// @route   GET /api/auth/me
// @desc    Get current user profile
// @access  Private
router.get(
  '/me',
  auth,
  async (req, res) => {
    try {
      const userId = req.user.id;
      
      let user = await User.findById(userId);
      
      if (!user) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'User not found'
        });
      }
       const roleName = (user && user.role) || req.user.role || 'CUSTOMER';
      const org = user.organization || null;

      res.json({
        status: 'success',
        code: 200,
        data: {
          userId: user.user_id,
          fullName: user.full_name,
          email: user.email,
          mobile: user.mobile,
          role: roleName,
          bloodGroup: user.blood_group,
          isEmailVerified: user.is_email_verified,
          verificationStatus: (org && org.verification_status),
          // Role-specific data
          ...(roleName === 'CUSTOMER' && {
            province: user.province,
            district: user.district,
            municipality: user.municipality,
            ward: user.ward
          }),
          ...(roleName === 'HOSPITAL' && {
            organizationName: (org && org.name),
            verificationStatus: (org && org.verification_status)
          }),
          ...(roleName === 'NGO' && {
            verificationStatus: (org && org.verification_status),
            limitedFeatures: (org && org.verification_status === 'UNVERIFIED')
          })
        },
        message: 'Profile retrieved successfully'
      });

    } catch (err) {
      console.error('Get profile error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving profile'
      });
    }
  }
);

// Logout - revoke JWT token
// @route   POST /api/auth/logout
// @desc    User logout
// @access  Private
router.post(
  '/logout',
  auth,
  async (req, res) => {
    // In a stateless JWT system, logout can just clear the token from client
    // Optionally, we can add to a revoked tokens list with expiry
    res.json({
      status: 'success',
      code: 200,
      message: 'Logged out successfully'
    });
  }
);

module.exports = router;