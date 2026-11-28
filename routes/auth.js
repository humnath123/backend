const express = require('express');
const router = express.Router();
const { body, param, validationResult } = require('express-validator');
const User = require('../Models/users');
const Organization = require('../Models/organizations');
const Role = require('../Models/roles');
const { createOrganizationAccount } = require('../services/organizationAccounts');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const { auth, checkRole } = require('../Middleware/auth');

// Configure nodemailer transport
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT),
  secure: process.env.SMTP_SECURE === 'true',
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS
  }
});

// Helper: generate JWT token
const generateToken = (id, roleId, orgId = null) => {
  return jwt.sign(
    { id, roleId, orgId },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN }
  );
};

// Helper: validation error handler
const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const e = errors.array()[0];
    return res.status(400).json({
      message: e.msg,
      field: e.path || e.param
    });
  }
  next();
};

// @route   POST /api/auth/register-customer
// @desc    Register a new customer (donor/receiver)
// @access  Public
router.post(
  '/register-customer',
  [
    body('fullName').notEmpty().withMessage('Full name is required'),
    body('email').isEmail().withMessage('Valid email required'),
    body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
    body('phone').matches(/^\d{10}$/).withMessage('Phone must be 10 digits'),
    body('dateOfBirth').isISO8601().toDate().withMessage('Valid date of birth required')
      .custom(v => { const age = (Date.now()-new Date(v).getTime())/31557600000; if (age < 18) throw new Error('Must be 18 or older'); return true; }),
    body('gender').isIn(['MALE','FEMALE','OTHER']).withMessage('Gender must be MALE, FEMALE, or OTHER'),
    body('bloodGroup').isIn(['A+','A-','B+','B-','AB+','AB-','O+','O-']).withMessage('Valid blood group required'),
    body('district').notEmpty().withMessage('District is required'),
    body('address').notEmpty().withMessage('Address is required'),
    body('lastDonationDate').optional().isISO8601().toDate().custom(v => { if (new Date(v) > new Date()) throw new Error('Last donation date cannot be in the future'); return true; }),
    body('availableToDonate').optional().isBoolean(),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        fullName, email, password, phone, dateOfBirth, gender, bloodGroup,
        district, address, lastDonationDate, availableToDonate
      } = req.body;

      const customerRole = await Role.findByName('CUSTOMER');
      if (!customerRole) {
        return res.status(500).json({ message: 'Database error: CUSTOMER role not found', field: null });
      }

      const existingEmail = await User.findByEmail(email);
      if (existingEmail) {
        return res.status(409).json({ message: 'Email already registered', field: 'email' });
      }
      const existingPhone = await User.findByPhone(phone);
      if (existingPhone) {
        return res.status(409).json({ message: 'Phone already registered', field: 'phone' });
      }

      const saltRounds = 10;
      const passwordHash = await bcrypt.hash(password, saltRounds);

      const newUser = await User.create({
        full_name: fullName,
        email,
        mobile: phone,
        password_hash: passwordHash,
        date_of_birth: dateOfBirth,
        blood_group: bloodGroup,
        district,
        address,
        gender,
        last_donation_date: lastDonationDate || null,
        available_to_donate: availableToDonate ? 1 : 0,
        role_id: customerRole.role_id,
        role_name: customerRole.role_name,
        is_email_verified: 0,
        created_at: new Date(),
        updated_at: new Date()
      });

      res.status(201).json({
        status: 'success',
        code: 201,
        data: { userId: newUser.user_id, fullName, email, bloodGroup, role: 'CUSTOMER' },
        message: 'Customer registration successful.'
      });

    } catch (err) {
      console.error('Customer registration error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error during registration',
        debug: err.message
      });
    }
  }
);

// @route   POST /api/auth/register-hospital
// @desc    Register a new hospital (pending approval)
// @access  Public
router.post(
  '/register-hospital',
  [
    body('name').notEmpty().withMessage('Hospital name required'),
    body('type').isIn(['Government', 'Private', 'Teaching', 'Community']).withMessage('Valid hospital type required'),
    body('registration_number').notEmpty().withMessage('Registration number required'),
    body('pan_vat').optional(),
    body('official_email').isEmail().withMessage('Valid official email required'),
    body('phone').notEmpty().withMessage('Phone required'),
    body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
    body('address').notEmpty().withMessage('Address required'),
    body('gps').optional(),
    body('operating_hours').notEmpty().withMessage('Operating hours required'),
    body('operating_licence').notEmpty().withMessage('Operating licence required'),
    body('registration_certificate').notEmpty().withMessage('Registration certificate required'),
    body('pan_certificate').optional(),
    body('authorized_representative_name').notEmpty().withMessage('Authorized representative name required'),
    body('identity_document').notEmpty().withMessage('Identity document required'),
    body('authorization_letter').notEmpty().withMessage('Authorization letter required'),
    body('blood_bank_available').isBoolean().withMessage('Blood bank available flag required'),
    body('auth_document_if_yes').optional(),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        name, type, registration_number, pan_vat,
        official_email, phone, password, address, gps,
        operating_hours, operating_licence, registration_certificate,
        pan_certificate, authorized_representative_name, identity_document,
        authorization_letter, blood_bank_available, auth_document_if_yes
      } = req.body;

      // Hash password
      const saltRounds = 10;
      const passwordHash = await bcrypt.hash(password, saltRounds);

      const existingOrgByRegistration = await Organization.findByRegistrationNumber(registration_number);
      const existingOrgByEmail = await Organization.findByEmail(official_email);
      const existingUser = await User.findByEmail(official_email);
      if (existingOrgByRegistration || existingOrgByEmail || existingUser) {
        return res.status(409).json({
          status: 'error',
          code: 409,
          message: 'Organization email or registration number already registered'
        });
      }

      // Look up HOSPITAL role by name
      const hospitalRole = await Role.findByName('HOSPITAL');
      if (!hospitalRole) {
        return res.status(500).json({
          status: 'error',
          code: 500,
          message: 'Database error: HOSPITAL role not found'
        });
      }

      await createOrganizationAccount({
        org_type: 'HOSPITAL',
        registration_number,
        name,
        email: official_email,
        phone,
        password_hash: passwordHash,
        address,
        GPS: gps,
        admin_remarks: 'Hospital registration submitted. Awaiting admin approval.'
      }, {
        full_name: authorized_representative_name,
        email: official_email,
        mobile: phone,
        password_hash: passwordHash,
        role_id: hospitalRole.role_id,
        role_name: hospitalRole.role_name,
        is_email_verified: 0
      });

      res.status(201).json({
        status: 'success',
        code: 201,
        data: {
          message: 'Hospital registration submitted successfully. Please wait for admin approval.'
        },
        message: 'Hospital registration submitted successfully. Please wait for admin approval.'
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

// @route   POST /api/auth/register-blood-bank
// @desc    Register a new blood bank (pending approval)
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
    body('hours').notEmpty().withMessage('Hours required'),
    body('operating_licence').notEmpty().withMessage('Operating licence required'),
    body('registration_certificate').notEmpty().withMessage('Registration certificate required'),
    body('representative_identity_document').notEmpty().withMessage('Representative identity document required'),
    body('authorization_letter').notEmpty().withMessage('Authorization letter required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        name, registration_number, pan, official_email, phone, password,
        address, gps, hours, operating_licence, registration_certificate,
        representative_identity_document, authorization_letter
      } = req.body;

      // Hash password
      const saltRounds = 10;
      const passwordHash = await bcrypt.hash(password, saltRounds);

      const existingOrgByRegistration = await Organization.findByRegistrationNumber(registration_number);
      const existingOrgByEmail = await Organization.findByEmail(official_email);
      const existingUser = await User.findByEmail(official_email);
      if (existingOrgByRegistration || existingOrgByEmail || existingUser) {
        return res.status(409).json({
          status: 'error',
          code: 409,
          message: 'Organization email or registration number already registered'
        });
      }

      // Look up BLOOD_BANK role by name
      const bloodBankRole = await Role.findByName('BLOOD_BANK');
      if (!bloodBankRole) {
        return res.status(500).json({
          status: 'error',
          code: 500,
          message: 'Database error: BLOOD_BANK role not found'
        });
      }

      await createOrganizationAccount({
        org_type: 'BLOOD_BANK',
        registration_number,
        name,
        email: official_email,
        phone,
        password_hash: passwordHash,
        address,
        GPS: gps,
        admin_remarks: 'Blood bank registration submitted. Awaiting admin approval.'
      }, {
        full_name: name,
        email: official_email,
        mobile: phone,
        password_hash: passwordHash,
        role_id: bloodBankRole.role_id,
        role_name: bloodBankRole.role_name,
        is_email_verified: 0
      });

      res.status(201).json({
        status: 'success',
        code: 201,
        data: {
          message: 'Blood bank registration submitted successfully. Please wait for admin approval.'
        },
        message: 'Blood bank registration submitted successfully. Please wait for admin approval.'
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
        official_name, registration_number, official_email, phone, password,
        office_address, province, district, municipality, gps, logo,
        chairperson_name, objectives_and_activities,
        pan_number, pan_certificate, registration_certificate,
        swc_affiliation, representative_identity_document, authorization_letter
      } = req.body;

      // Look up NGO role by name
      const ngoRole = await Role.findByName('NGO');
      if (!ngoRole) {
        return res.status(500).json({
          status: 'error',
          code: 500,
          message: 'Database error: NGO role not found'
        });
      }

      // Hash password
      const saltRounds = 10;
      const passwordHash = await bcrypt.hash(password, saltRounds);

      // Check if the email is already used by an individual or an organization
      const existingOrg = await Organization.findByEmail(official_email);
      const existingUser = await User.findByEmail(official_email);
      const existingRegistration = await Organization.findByRegistrationNumber(registration_number);
      if (existingOrg || existingUser || existingRegistration) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Organization email or registration number already registered'
        });
      }

      const { orgId, user } = await createOrganizationAccount({
        org_type: 'NGO',
        registration_number,
        name: official_name,
        email: official_email,
        phone,
        password_hash: passwordHash,
        address: office_address,
        GPS: gps,
        verification_status: 'UNVERIFIED', // NGOs auto-login as UNVERIFIED
        admin_remarks: 'NGO registration submitted. Auto-login enabled with limited features.'
      }, {
        full_name: official_name,
        email: official_email,
        mobile: phone,
        password_hash: passwordHash,
        date_of_birth: null,
        blood_group: null,
        province,
        district,
        municipality,
        ward: null,
        gender: null,
        photo_url: logo || null,
        GPS: gps || null,
        role_id: ngoRole.role_id,
        role_name: ngoRole.role_name,
        is_email_verified: 0
      });

      const token = generateToken(user.user_id, user.role_id, orgId);

      res.status(201).json({
        status: 'success',
        code: 201,
        data: {
          token,
          user: {
            userId: user.user_id,
            fullName: user.full_name,
            email: user.email,
            role: 'NGO'
          }
        },
        message: 'NGO registration successful. Auto-login as UNVERIFIED account.',
        verificationNeeded: true,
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

// @route   POST /api/auth/login
// @desc    Login user
// @access  Public
router.post(
  '/login',
  [
    body('email').isEmail().withMessage('Valid email required'),
    body('password').notEmpty().withMessage('Password required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { email, password } = req.body;

      // Find user by email
      const user = await User.findByEmail(email);
      if (!user) {
        return res.status(401).json({
          status: 'error',
          code: 401,
          message: 'Invalid credentials'
        });
      }

      // Check if password matches
      const isMatch = await bcrypt.compare(password, user.password_hash);
      if (!isMatch) {
        return res.status(401).json({
          status: 'error',
          code: 401,
          message: 'Invalid credentials'
        });
      }

      const role = await Role.getById(user.role_id);
      if (!role) {
        return res.status(500).json({
          status: 'error',
          code: 500,
          message: 'User role not found'
        });
      }

      // Check if organization is pending/rejected/suspended
      // Organizations status is checked separately; for now allow login
      // The full check happens when accessing dashboard endpoints

      // Generate token
      const token = generateToken(user.user_id, user.role_id, user.org_id);

      res.json({
        status: 'success',
        code: 200,
        data: {
          token,
          user: {
            userId: user.user_id,
            fullName: user.full_name,
            email: user.email,
            role: role.role_name,
            isEmailVerified: user.is_email_verified
          }
        },
        message: 'Login successful'
      });

    } catch (err) {
      console.error('Login error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error during login'
      });
    }
  }
);

// @route   POST /api/auth/password-reset-request
// @desc    Request password reset token via email
// @access  Public
router.post(
  '/password-reset-request',
  [
    body('email').isEmail().withMessage('Valid email required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { email } = req.body;

      // Find user by email
      const user = await User.findByEmail(email);
      if (!user) {
        // Don't reveal if email exists or not for security
        return res.json({
          status: 'success',
          code: 200,
          message: 'If an account with that email exists, a password reset link has been sent.'
        });
      }

      // Generate reset token
      const resetToken = jwt.sign(
        { userId: user.user_id },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
      );

      // In a real implementation, store the token hash in DB with expiry
      // For now, just send email
      const resetUrl = `${process.env.APP_BASE_URL}/password-reset?token=${resetToken}`;

      await transporter.sendMail({
        from: process.env.MAIL_FROM,
        to: user.email,
        subject: 'Password Reset - e-Blood',
        html: `<p>Click the link to reset your password:</p>
               <a href="${resetUrl}">Reset Password</a>
               <p>This link will expire in 1 hour.</p>`
      });

      res.json({
        status: 'success',
        code: 200,
        message: 'Password reset link sent to email'
      });

    } catch (err) {
      console.error('Password reset request error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error'
      });
    }
  }
);

// @route   POST /api/auth/verify-email
// @desc    Verify email with token
// @access  Public
router.post(
  '/verify-email',
  [
    body('token').notEmpty().withMessage('Verification token required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { token } = req.body;

      // Verify token
      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      // Find user and mark email as verified
      const user = await User.findById(decoded.userId);
      if (!user) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'User not found'
        });
      }

      user.is_email_verified = 1;
      await user.save();

      res.json({
        status: 'success',
        code: 200,
        message: 'Email verified successfully',
        data: { isEmailVerified: user.is_email_verified }
      });

    } catch (err) {
      console.error('Email verification error:', err);
      if (err.name === 'TokenExpiredError') {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Verification link has expired'
        });
      }
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error during verification'
      });
    }
  }
);

module.exports = router;