const express = require('express');
const router = express.Router();
const { body, param, validationResult } = require('express-validator');
const User = require('../Models/users');
const Organization = require('../Models/organizations');
const Role = require('../Models/roles');
const { createOrganizationAccount } = require('../services/organizationAccounts');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { auth, checkRole } = require('../Middleware/auth');
const pool = require('../Database/pg.js').getPool();
const { getFirebaseDb, isFirebaseReady, getAuth: getFirebaseAuth } = require('../src/firebase');

const transporter = require('../Utils/transporter');
const { renderEmail, FROM } = require('../Utils/emailTemplate');

// Helper: generate JWT access token
const generateAccessToken = (id, roleId, orgId = null, tokenVersion = 0) => {
  return jwt.sign(
    { id, roleId, orgId, tv: tokenVersion, type: 'access' },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '24h' }
  );
};

// Helper: generate JWT refresh token
const generateRefreshToken = (id, tokenVersion = 0) => {
  return jwt.sign(
    { id, tv: tokenVersion, type: 'refresh' },
    process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET,
    { expiresIn: '30d' }
  );
};

// Helper: validation error handler
const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const e = errors.array()[0];
    return res.status(400).json({
      status: 'error',
      code: 400,
      message: e.msg,
      field: e.path || e.param
    });
  }
  next();
};

// Helper: hash token for storage
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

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
      .custom(v => { const age = (Date.now() - new Date(v).getTime()) / 31557600000; if (age < 18) throw new Error('Must be 18 or older'); return true; }),
    body('gender').isIn(['MALE', 'FEMALE', 'OTHER']).withMessage('Gender must be MALE, FEMALE, or OTHER'),
    body('bloodGroup').isIn(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).withMessage('Valid blood group required'),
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
        return res.status(500).json({ status: 'error', code: 500, message: 'Database error: CUSTOMER role not found', field: null });
      }

      const existingEmail = await User.findByEmail(email);
      if (existingEmail) {
        return res.status(409).json({ status: 'error', code: 409, message: 'Email already registered', field: 'email' });
      }
      const existingPhone = await User.findByPhone(phone);
      if (existingPhone) {
        return res.status(409).json({ status: 'error', code: 409, message: 'Phone already registered', field: 'phone' });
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

      // Generate email verification token
      const verificationToken = crypto.randomBytes(32).toString('hex');
      const verificationTokenHash = hashToken(verificationToken);
      const verificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours
      
      await pool.query(
        `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
        [newUser.user_id, verificationTokenHash, verificationExpires]
      );

      // Send verification email
      const verificationUrl = `${process.env.APP_BASE_URL}/verify-email?token=${verificationToken}&userId=${newUser.user_id}`;
      const { html, text, attachments } = renderEmail({
        label: 'EMAIL VERIFICATION',
        heading: 'Verify Your Email Address',
        name: fullName,
        message: 'Welcome to eBlood! Please click the button below to verify your email address and activate your account.',
        button: { href: verificationUrl, text: 'Verify Email' },
        highlight: 'This link will expire in 24 hours',
        highlightKind: 'success'
      });

      await transporter.sendMail({
        from: FROM,
        to: email,
        subject: 'Verify Your Email - eBlood',
        html,
        text,
        attachments
      });

      // Send welcome email
      const { html: welcomeHtml, text: welcomeText, attachments: welcomeAttachments } = renderEmail({
        label: 'WELCOME',
        heading: 'Welcome to eBlood – One Drop. One Hope.',
        name: fullName,
        message: `Welcome to eBlood!

Thank you for joining a community committed to saving lives.

Through eBlood, you can connect with blood donors, discover donation camps, request blood and contribute to a stronger blood donation network.

Every drop matters. Your willingness to help could give someone another chance at life.

One Drop. One Hope.

The eBlood Team.`
      });

      await transporter.sendMail({
        from: FROM,
        to: email,
        subject: 'Welcome to eBlood – One Drop. One Hope.',
        html: welcomeHtml,
        text: welcomeText,
        attachments: welcomeAttachments
      });

      res.status(201).json({
        status: 'success',
        code: 201,
        data: { userId: newUser.user_id, fullName, email, bloodGroup, role: 'CUSTOMER' },
        message: 'Customer registration successful. Please verify your email.'
      });

    } catch (err) {
      console.error('Customer registration error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error during registration'
      });
    }
  }
);

// @route   POST /api/auth/register-hospital
// @desc    Register a new hospital (PENDING, cannot login until approved)
// @access  Public
const hospitalService = require('../services/hospitalRegistration');
router.post('/register-hospital', async (req, res) => {
  try {
    const { documents, ...data } = req.body || {};
    const result = await hospitalService.register(data, documents);
    if (result.errors) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Validation failed', fieldErrors: result.errors });
    }
    res.status(201).json({
      status: 'success',
      code: 201,
      data: { hospitalId: result.hospitalId, status: result.status },
      message: 'Hospital registration submitted. Status PENDING. Cannot login until approved.',
    });
  } catch (err) {
    console.error('Hospital registration error:', err);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error during hospital registration' });
  }
});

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

      const accessToken = generateAccessToken(user.user_id, user.role_id, orgId, user.token_version || 0);
      const refreshToken = generateRefreshToken(user.user_id, user.token_version || 0);

      // Store refresh token
      const refreshTokenHash = hashToken(refreshToken);
      await pool.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
        [user.user_id, refreshTokenHash, new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)]
      );

      res.status(201).json({
        status: 'success',
        code: 201,
        data: {
          accessToken,
          token: accessToken,
          refreshToken,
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

      // Check if account is active
      if (!user.is_active) {
        return res.status(403).json({
          status: 'error',
          code: 403,
          message: 'Account is deactivated. Contact support.'
        });
      }

      // Check if password matches
      const isMatch = await User.validateLogin(user.user_id, password);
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
      if (role.role_name === 'HOSPITAL') {
        const h = await pool.query('SELECT status FROM hospitals WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [user.user_id]);
        const status = h.rows[0] ? h.rows[0].status : 'PENDING';
        if (status !== 'APPROVED') {
          return res.status(403).json({
            status: 'error',
            code: 403,
            message: status === 'REJECTED' ? 'Hospital registration rejected. Please resubmit.' : 'Hospital account is pending approval.',
          });
        }
      }
      if (role.role_name === 'BLOOD_BANK') {
        const b = await pool.query('SELECT status FROM blood_banks WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [user.user_id]);
        const status = b.rows[0] ? b.rows[0].status : 'PENDING';
        if (status !== 'APPROVED') {
          return res.status(403).json({
            status: 'error',
            code: 403,
            message: 'Blood bank account is not approved. Only approved blood banks can log in.',
          });
        }
      }
      if (role.role_name === 'BUSINESS') {
        const b = await pool.query('SELECT status FROM businesses WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [user.user_id]);
        const status = b.rows[0] ? b.rows[0].status : 'PENDING';
        if (status !== 'APPROVED') {
          return res.status(403).json({ status: 'error', code: 403, message: 'Business account is pending approval.' });
        }
      }

      // Generate tokens
      const accessToken = generateAccessToken(user.user_id, user.role_id, user.org_id, user.token_version || 0);
      const refreshToken = generateRefreshToken(user.user_id, user.token_version || 0);

      // Store refresh token
      const refreshTokenHash = hashToken(refreshToken);
      await pool.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, user_agent, ip_address) VALUES ($1, $2, $3, $4, $5)`,
        [user.user_id, refreshTokenHash, new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), req.headers['user-agent'] || '', req.ip]
      );

      // Update last login
      await User.updateLastLogin(user.user_id);

      res.json({
        status: 'success',
        code: 200,
        data: {
          accessToken,
          token: accessToken,
          refreshToken,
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

// @route   POST /api/auth/refresh
// @desc    Refresh access token using refresh token
// @access  Public
router.post(
  '/refresh',
  [
    body('refreshToken').notEmpty().withMessage('Refresh token required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { refreshToken } = req.body;
      const refreshTokenHash = hashToken(refreshToken);

      // Find and validate refresh token
      const result = await pool.query(
        `SELECT rt.*, u.role_id, u.org_id, u.token_version, u.is_active
         FROM refresh_tokens rt
         JOIN users u ON u.user_id = rt.user_id
         WHERE rt.token_hash = $1 AND rt.revoked = 0 AND rt.expires_at > CURRENT_TIMESTAMP`,
        [refreshTokenHash]
      );

      if (result.rows.length === 0) {
        return res.status(401).json({
          status: 'error',
          code: 401,
          message: 'Invalid or expired refresh token'
        });
      }

      const tokenData = result.rows[0];
      
      if (!tokenData.is_active) {
        return res.status(403).json({
          status: 'error',
          code: 403,
          message: 'Account is deactivated'
        });
      }

      // Check token version matches
      if ((tokenData.token_version || 0) !== (tokenData.tv || 0)) {
        return res.status(401).json({
          status: 'error',
          code: 401,
          message: 'Session expired. Please log in again.'
        });
      }

      // Rotate refresh token (revoke old, create new)
      const newRefreshToken = generateRefreshToken(tokenData.user_id, tokenData.token_version || 0);
      const newRefreshTokenHash = hashToken(newRefreshToken);
      
      await pool.query(
        `UPDATE refresh_tokens SET revoked = 1, revoked_at = CURRENT_TIMESTAMP, replaced_by_token_hash = $1 WHERE token_id = $2`,
        [newRefreshTokenHash, tokenData.token_id]
      );
      
      await pool.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, user_agent, ip_address) VALUES ($1, $2, $3, $4, $5)`,
        [tokenData.user_id, newRefreshTokenHash, new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), req.headers['user-agent'] || '', req.ip]
      );

      // Generate new access token
      const accessToken = generateAccessToken(tokenData.user_id, tokenData.role_id, tokenData.org_id, tokenData.token_version || 0);

      res.json({
        status: 'success',
        code: 200,
        data: {
          accessToken,
          token: accessToken,
          refreshToken: newRefreshToken
        },
        message: 'Token refreshed successfully'
      });

    } catch (err) {
      console.error('Token refresh error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error during token refresh'
      });
    }
  }
);

// @route   POST /api/auth/logout
// @desc    Logout user (revoke refresh token)
// @access  Private
router.post(
  '/logout',
  auth,
  async (req, res) => {
    try {
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.split(' ')[1];
        // Also revoke any refresh tokens for this user (optional: just current session)
        // For now, we just return success - client should delete tokens
      }
      res.json({
        status: 'success',
        code: 200,
        message: 'Logged out successfully'
      });
    } catch (err) {
      console.error('Logout error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error during logout'
      });
    }
  }
);

// @route   POST /api/auth/logout-all
// @desc    Logout from all devices (revoke all refresh tokens)
// @access  Private
router.post(
  '/logout-all',
  auth,
  async (req, res) => {
    try {
      await pool.query(
        `UPDATE refresh_tokens SET revoked = 1, revoked_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND revoked = 0`,
        [req.user.id]
      );
      // Also increment token version to invalidate all access tokens
      await User.incrementTokenVersion(req.user.id);
      
      res.json({
        status: 'success',
        code: 200,
        message: 'Logged out from all devices'
      });
    } catch (err) {
      console.error('Logout all error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error during logout'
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
      const resetToken = crypto.randomBytes(32).toString('hex');
      const resetTokenHash = hashToken(resetToken);
      const resetExpires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

      // Store token hash in DB
      await pool.query(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
        [user.user_id, resetTokenHash, resetExpires]
      );

      // Send email
      const resetUrl = `${process.env.APP_BASE_URL}/password-reset?token=${resetToken}&userId=${user.user_id}`;
      const { html, text, attachments } = renderEmail({
        label: 'PASSWORD RESET',
        heading: 'Reset Your Password',
        name: user.full_name || user.email,
        message: 'We received a request to reset your password. Click the button below to create a new password.',
        button: { href: resetUrl, text: 'Reset Password' },
        highlight: 'This link will expire in 1 hour',
        highlightKind: 'success'
      });

      await transporter.sendMail({
        from: FROM,
        to: user.email,
        subject: 'Password Reset - eBlood',
        html,
        text,
        attachments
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

// @route   POST /api/auth/password-reset
// @desc    Reset password with token
// @access  Public
router.post(
  '/password-reset',
  [
    body('token').notEmpty().withMessage('Reset token required'),
    body('userId').isInt().withMessage('Valid user ID required'),
    body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { token, userId, password } = req.body;
      const tokenHash = hashToken(token);

      // Find valid token
      const result = await pool.query(
        `SELECT * FROM password_reset_tokens WHERE user_id = $1 AND token_hash = $2 AND used = 0 AND expires_at > CURRENT_TIMESTAMP`,
        [userId, tokenHash]
      );

      if (result.rows.length === 0) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Invalid or expired reset token'
        });
      }

      // Hash new password
      const passwordHash = await bcrypt.hash(password, 10);

      // Update user password and increment token version (invalidates all sessions)
      await pool.query(
        `UPDATE users SET password_hash = $1, token_version = token_version + 1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2`,
        [passwordHash, userId]
      );

      // Mark token as used
      await pool.query(
        `UPDATE password_reset_tokens SET used = 1, used_at = CURRENT_TIMESTAMP WHERE token_id = $1`,
        [result.rows[0].token_id]
      );

      // Revoke all refresh tokens
      await pool.query(
        `UPDATE refresh_tokens SET revoked = 1, revoked_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND revoked = 0`,
        [userId]
      );

      res.json({
        status: 'success',
        code: 200,
        message: 'Password reset successful. Please log in with your new password.'
      });

    } catch (err) {
      console.error('Password reset error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error during password reset'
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
    body('userId').isInt().withMessage('Valid user ID required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { token, userId } = req.body;
      const tokenHash = hashToken(token);

      // Find valid token
      const result = await pool.query(
        `SELECT * FROM email_verification_tokens WHERE user_id = $1 AND token_hash = $2 AND used = 0 AND expires_at > CURRENT_TIMESTAMP`,
        [userId, tokenHash]
      );

      if (result.rows.length === 0) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Invalid or expired verification token'
        });
      }

      // Update user email verification status
      await User.updateEmailVerification(userId, 1);

      // Mark token as used
      await pool.query(
        `UPDATE email_verification_tokens SET used = 1, used_at = CURRENT_TIMESTAMP WHERE token_id = $1`,
        [result.rows[0].token_id]
      );

      const user = await User.findById(userId);

      res.json({
        status: 'success',
        code: 200,
        message: 'Email verified successfully',
        data: { isEmailVerified: user.is_email_verified }
      });

    } catch (err) {
      console.error('Email verification error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error during verification'
      });
    }
  }
);

// @route   POST /api/auth/resend-verification
// @desc    Resend email verification token
// @access  Private
router.post(
  '/resend-verification',
  auth,
  async (req, res) => {
    try {
      const user = await User.findById(req.user.id);
      if (!user) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'User not found'
        });
      }

      if (user.is_email_verified) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Email is already verified'
        });
      }

      // Invalidate old tokens
      await pool.query(
        `UPDATE email_verification_tokens SET used = 1, used_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND used = 0`,
        [user.user_id]
      );

      // Generate new verification token
      const verificationToken = crypto.randomBytes(32).toString('hex');
      const verificationTokenHash = hashToken(verificationToken);
      const verificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
      
      await pool.query(
        `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
        [user.user_id, verificationTokenHash, verificationExpires]
      );

      // Send verification email
      const verificationUrl = `${process.env.APP_BASE_URL}/verify-email?token=${verificationToken}&userId=${user.user_id}`;
      const { html, text, attachments } = renderEmail({
        label: 'EMAIL VERIFICATION',
        heading: 'Verify Your Email Address',
        name: user.full_name,
        message: 'Please click the button below to verify your email address and activate your account.',
        button: { href: verificationUrl, text: 'Verify Email' },
        highlight: 'This link will expire in 24 hours',
        highlightKind: 'success'
      });

      await transporter.sendMail({
        from: FROM,
        to: user.email,
        subject: 'Verify Your Email - eBlood',
        html,
        text,
        attachments
      });

      res.json({
        status: 'success',
        code: 200,
        message: 'Verification email sent'
      });

    } catch (err) {
      console.error('Resend verification error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error'
      });
    }
  }
);

// @route   POST /api/auth/google-login
// @desc    Login with Google via Firebase ID token
// @access  Public
router.post('/google-login', async (req, res) => {
  try {
    const { idToken, role = 'CUSTOMER' } = req.body || {};

    if (!idToken) {
      return res.status(400).json({
        status: 'error',
        code: 400,
        message: 'Firebase ID token is required'
      });
    }

    if (!isFirebaseReady()) {
      return res.status(503).json({
        status: 'error',
        code: 503,
        message: 'Firebase authentication not configured on server'
      });
    }

    // Verify Firebase ID token
    let decodedToken;
    try {
      decodedToken = await getFirebaseAuth().verifyIdToken(idToken);
    } catch (err) {
      console.error('Firebase ID token verification failed:', err.message);
      return res.status(401).json({
        status: 'error',
        code: 401,
        message: 'Invalid Firebase ID token'
      });
    }

    const firebaseUid = decodedToken.uid;
    const email = decodedToken.email;
    const name = decodedToken.name || decodedToken.email?.split('@')[0] || 'Google User';
    const emailVerified = decodedToken.email_verified ? 1 : 0;
    const picture = decodedToken.picture || null;

    if (!email) {
      return res.status(400).json({
        status: 'error',
        code: 400,
        message: 'Google account email not available'
      });
    }

    // Validate role
    const RoleModel = require('../Models/roles');
    const userRole = await RoleModel.findByName(role);
    if (!userRole) {
      return res.status(500).json({
        status: 'error',
        code: 500,
        message: `Role ${role} not found`
      });
    }

    // Check if user exists by Firebase UID (prevents account takeover)
    let user = await User.findByFirebaseUid(firebaseUid);

    if (!user) {
      // Check if user exists by email (but different provider)
      const existingByEmail = await User.findByEmail(email);
      if (existingByEmail) {
        // Account exists with different provider - link if it's a local account without password
        if (existingByEmail.provider === 'local' && !existingByEmail.password_hash) {
          // Link the Firebase account
          await User.linkFirebaseAccount(existingByEmail.user_id, firebaseUid, 'google');
          user = await User.findById(existingByEmail.user_id);
        } else {
          // Account exists with password - don't allow linking without password verification
          return res.status(409).json({
            status: 'error',
            code: 409,
            message: 'An account with this email already exists. Please log in with your password or use the "forgot password" flow.'
          });
        }
      } else {
        // Create new user from Google account
        const newUser = await User.create({
          full_name: name,
          email,
          mobile: null,
          password_hash: null, // Google user, no password
          date_of_birth: null,
          blood_group: null,
          province: null,
          district: null,
          municipality: null,
          ward: null,
          gender: null,
          photo_url: picture,
          GPS: null,
          gps_lat: null,
          gps_lng: null,
          role_name: role,
          role_id: userRole.role_id,
          is_email_verified: emailVerified,
          last_login: new Date(),
          created_at: new Date(),
          updated_at: new Date(),
          address: null,
          last_donation_date: null,
          available_to_donate: 0,
          token_version: 0,
          firebase_uid: firebaseUid,
          provider: 'google',
          is_active: 1
        });
        user = newUser;
      }
    } else {
      // Update last login
      await User.updateLastLogin(user.user_id);
      
      // Update profile info from Google if changed
      if (user.full_name !== name || user.photo_url !== picture) {
        await User.updateProfile(user.user_id, {
          full_name: name,
          photo_url: picture
        });
      }
    }

    // Check organization status for org roles
    if (['HOSPITAL', 'BLOOD_BANK', 'NGO'].includes(role)) {
      const roleObj = await RoleModel.getById(user.role_id);
      if (roleObj && roleObj.role_name === 'HOSPITAL') {
        const h = await pool.query('SELECT status FROM hospitals WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [user.user_id]);
        const status = h.rows[0] ? h.rows[0].status : 'PENDING';
        if (status !== 'APPROVED') {
          return res.status(403).json({
            status: 'error',
            code: 403,
            message: status === 'REJECTED' ? 'Hospital registration rejected. Please resubmit.' : 'Hospital account is pending approval.'
          });
        }
      } else if (roleObj && roleObj.role_name === 'BLOOD_BANK') {
        const b = await pool.query('SELECT status FROM blood_banks WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [user.user_id]);
        const status = b.rows[0] ? b.rows[0].status : 'PENDING';
        if (status !== 'APPROVED') {
          return res.status(403).json({
            status: 'error',
            code: 403,
            message: 'Blood bank account is not approved. Only approved blood banks can log in.'
          });
        }
      } else if (roleObj && roleObj.role_name === 'NGO') {
        const n = await pool.query('SELECT status FROM ngos WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [user.user_id]);
        const status = n.rows[0] ? n.rows[0].status : 'UNVERIFIED';
        if (!['UNVERIFIED', 'VERIFIED', 'PENDING_VERIFICATION'].includes(status)) {
          return res.status(403).json({
            status: 'error',
            code: 403,
            message: 'NGO account is not active.'
          });
        }
      }
    }

    // Generate tokens
    const accessToken = generateAccessToken(user.user_id, user.role_id, user.org_id, user.token_version || 0);
    const refreshToken = generateRefreshToken(user.user_id, user.token_version || 0);

    // Store refresh token
    const refreshTokenHash = hashToken(refreshToken);
    await pool.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
      [user.user_id, refreshTokenHash, new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)]
    );

    // Sync to Firebase Realtime Database (optional)
    if (isFirebaseReady()) {
      try {
        await getFirebaseDb().ref(`users/${user.user_id}`).set({
          firebaseUid,
          email,
          fullName: name,
          role,
          emailVerified: !!emailVerified,
          lastLogin: new Date().toISOString(),
          provider: 'google'
        });
      } catch (dbErr) {
        console.error('Firebase RTDB sync error:', dbErr.message);
        // Non-fatal, continue
      }
    }

    res.json({
      status: 'success',
      code: 200,
      data: {
        accessToken,
          token: accessToken,
        refreshToken,
        user: {
          userId: user.user_id,
          fullName: user.full_name,
          email: user.email,
          role: role,
          isEmailVerified: !!emailVerified,
          firebaseUid
        }
      },
      message: 'Google login successful'
    });

  } catch (err) {
    console.error('Google login error:', err);
    res.status(500).json({
      status: 'error',
      code: 500,
      message: 'Server error during Google login'
    });
  }
});

// @route   POST /api/auth/deactivate
// @desc    Deactivate own account
// @access  Private
router.post(
  '/deactivate',
  auth,
  async (req, res) => {
    try {
      const { password } = req.body || {};
      
      if (!password) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Password is required to deactivate account'
        });
      }

      const user = await User.findById(req.user.id);
      if (!user) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'User not found'
        });
      }

      // Verify password
      const isMatch = await User.validateLogin(user.user_id, password);
      if (!isMatch) {
        return res.status(401).json({
          status: 'error',
          code: 401,
          message: 'Invalid password'
        });
      }

      // Deactivate account
      await User.deactivateUser(user.user_id, user.user_id);

      // Revoke all refresh tokens
      await pool.query(
        `UPDATE refresh_tokens SET revoked = 1, revoked_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND revoked = 0`,
        [user.user_id]
      );

      res.json({
        status: 'success',
        code: 200,
        message: 'Account deactivated successfully'
      });

    } catch (err) {
      console.error('Account deactivation error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error during account deactivation'
      });
    }
  }
);

// @route   GET /api/auth/me
// @desc    Get current user profile
// @access  Private
router.get(
  '/me',
  auth,
  async (req, res) => {
    try {
      const user = await User.findById(req.user.id);
      
      if (!user) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'User not found'
        });
      }

      const role = await Role.getById(user.role_id);
      const org = user.org_id ? await Organization.findById(user.org_id) : null;

      res.json({
        status: 'success',
        code: 200,
        data: {
          userId: user.user_id,
          fullName: user.full_name,
          email: user.email,
          mobile: user.mobile,
          role: role?.role_name || 'CUSTOMER',
          roleId: user.role_id,
          bloodGroup: user.blood_group,
          isEmailVerified: user.is_email_verified,
          isActive: user.is_active,
          verificationStatus: org?.verification_status,
          firebaseUid: user.firebase_uid,
          provider: user.provider,
          // Role-specific data
          ...(role?.role_name === 'CUSTOMER' && {
            province: user.province,
            district: user.district,
            municipality: user.municipality,
            ward: user.ward,
            dateOfBirth: user.date_of_birth,
            gender: user.gender,
            address: user.address,
            lastDonationDate: user.last_donation_date,
            availableToDonate: user.available_to_donate
          }),
          ...(role?.role_name === 'HOSPITAL' && {
            organizationName: org?.name,
            verificationStatus: org?.verification_status
          }),
          ...(role?.role_name === 'NGO' && {
            verificationStatus: org?.verification_status,
            limitedFeatures: org?.verification_status === 'UNVERIFIED'
          }),
          ...(role?.role_name === 'BLOOD_BANK' && {
            organizationName: org?.name,
            verificationStatus: org?.verification_status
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

module.exports = router;