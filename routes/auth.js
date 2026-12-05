const express = require('express');
const router = express.Router();
const { body, param, query, validationResult } = require('express-validator');
const User = require('../Models/users');
const Organization = require('../Models/organizations');
const Role = require('../Models/roles');
const { createOrganizationAccount } = require('../services/organizationAccounts');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { auth, checkRole } = require('../Middleware/auth');
const { otpRequestLimiter, otpVerifyLimiter } = require('../Middleware/rateLimiters');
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

// Helper: generate short-lived temporary token for Admin OTP verification flows
// Explicitly uses a non-'access' token type so auth middleware rejects it on protected routes.
const generateTempAdminOtpToken = (user, purpose = 'admin_2fa_otp', extra = {}) => {
  return jwt.sign(
    {
      id: user.user_id,
      roleId: user.role_id,
      tv: user.token_version || 0,
      purpose,
      type: 'temp_otp_verification',
      ...extra
    },
    process.env.JWT_SECRET,
    { expiresIn: '5m' }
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

// Helper: Google Sign-In audience (one or more client IDs, comma-separated)
const GOOGLE_CLIENT_IDS = (process.env.GOOGLE_CLIENT_ID || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

let googleOAuthClient = null;
function getGoogleOAuthClient() {
  if (!googleOAuthClient && GOOGLE_CLIENT_IDS.length > 0) {
    const { OAuth2Client } = require('google-auth-library');
    googleOAuthClient = new OAuth2Client(GOOGLE_CLIENT_IDS[0]);
  }
  return googleOAuthClient;
}

// Verify a raw Google ID token (JWT issued by Google Sign-In).
// Returns the token payload on success, or null on failure.
async function verifyGoogleIdToken(idToken) {
  const client = getGoogleOAuthClient();
  if (!client) return null;
  try {
    const ticket = await client.verifyIdToken({
      idToken,
      audience: GOOGLE_CLIENT_IDS,
    });
    return ticket.getPayload();
  } catch (err) {
    console.error('Google ID token verification failed:', err.message);
    return null;
  }
}

// Verify a Firebase ID token and normalize it to the same shape as a Google payload.
async function verifyFirebaseIdToken(idToken) {
  if (!isFirebaseReady()) return null;
  try {
    const decoded = await getFirebaseAuth().verifyIdToken(idToken);
    return {
      sub: decoded.uid,
      email: decoded.email,
      name: decoded.name,
      picture: decoded.picture,
      email_verified: decoded.email_verified,
    };
  } catch (err) {
    console.error('Firebase ID token verification failed:', err.message);
    return null;
  }
}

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
        message: 'Welcome to eBlood! Please click the button below to verify your email address and activate your account.\n\nYour verification token: ' + verificationToken,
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

      // Admin accounts MUST complete 2FA OTP verification before receiving session tokens
      if (role.role_name === 'ADMIN' || user.role_id === 1) {
        const clientIp = req.ip || req.connection?.remoteAddress;
        const userAgent = req.headers['user-agent'] || '';
        const otpState = await issueAdminLoginOtp(user, clientIp, userAgent, { allowPendingReuse: true });
        const verificationToken = generateTempAdminOtpToken(user, 'admin_2fa_otp');

        return res.json({
          status: 'success',
          code: 200,
          data: {
            requiresOtp: true,
            otpRequired: true,
            verificationToken,
            tempToken: verificationToken,
            expiresIn: otpState.expiresIn,
            retryAfter: otpState.retryAfter || 0,
            otpAlreadySent: !!otpState.reused,
            user: {
              userId: user.user_id,
              fullName: user.full_name,
              email: user.email,
              role: role.role_name,
              isEmailVerified: user.is_email_verified
            }
          },
          message: otpState.reused
            ? 'Admin 2FA OTP already sent. Please enter the 6-digit code sent to your trusted email.'
            : 'Admin 2FA OTP required. A 6-digit code has been sent to the trusted admin email.'
        });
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

// Admin OTP 2FA routes
const ADMIN_OTP_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
const ADMIN_OTP_MAX_ATTEMPTS = 5;
const ADMIN_OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const ADMIN_TRUSTED_EMAIL = process.env.ADMIN_TRUSTED_EMAIL || 'godavid914@gmail.com';

function hashOTP(otp) {
  return crypto.createHash('sha256').update(String(otp)).digest('hex');
}

function generateOTP() {
  // Generate cryptographically secure 6-digit OTP
  return crypto.randomInt(100000, 1000000).toString().padStart(6, '0');
}

// Shared helper to issue & email an Admin 2FA OTP
async function issueAdminLoginOtp(user, clientIp, userAgent, { allowPendingReuse = false } = {}) {
  const existingOtp = await pool.query(
    `SELECT otp_id, expires_at, attempts, max_attempts, created_at
     FROM admin_otp_codes
     WHERE user_id = $1 AND verified_at IS NULL AND expires_at > CURRENT_TIMESTAMP
     ORDER BY created_at DESC LIMIT 1`,
    [user.user_id]
  );

  if (existingOtp.rows.length > 0) {
    const otpData = existingOtp.rows[0];
    const timeSinceCreated = Date.now() - new Date(otpData.created_at).getTime();

    if (otpData.attempts >= otpData.max_attempts) {
      if (allowPendingReuse) {
        const err = new Error('Maximum OTP attempts exceeded. Please wait for OTP to expire before requesting a new one.');
        err.statusCode = 429;
        throw err;
      }
      const err = new Error('Maximum OTP attempts exceeded. Please wait for OTP to expire before requesting a new one.');
      err.statusCode = 429;
      throw err;
    }

    if (timeSinceCreated < ADMIN_OTP_RESEND_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((ADMIN_OTP_RESEND_COOLDOWN_MS - timeSinceCreated) / 1000);
      if (allowPendingReuse) {
        const remainingMs = Math.max(0, new Date(otpData.expires_at).getTime() - Date.now());
        return { reused: true, retryAfter: waitSeconds, expiresIn: Math.ceil(remainingMs / 1000) };
      }
      const err = new Error(`Please wait ${waitSeconds} seconds before requesting a new OTP.`);
      err.statusCode = 429;
      err.retryAfter = waitSeconds;
      throw err;
    }
  }

  const otp = generateOTP();
  const otpHash = hashOTP(otp);
  const expiresAt = new Date(Date.now() + ADMIN_OTP_EXPIRY_MS);

  // Expire any unverified OTPs without marking them verified
  await pool.query(
    `UPDATE admin_otp_codes
     SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second'
     WHERE user_id = $1 AND verified_at IS NULL AND expires_at > CURRENT_TIMESTAMP`,
    [user.user_id]
  );

  await pool.query(
    `INSERT INTO admin_otp_codes (user_id, otp_hash, expires_at, max_attempts, ip_address, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [user.user_id, otpHash, expiresAt, ADMIN_OTP_MAX_ATTEMPTS, clientIp, userAgent]
  );

  const emailService = require('../services/email');
  await emailService.sendImmediate({
    to: ADMIN_TRUSTED_EMAIL,
    template: 'admin_otp',
    data: {
      name: user.full_name,
      code: otp,
      time: new Date().toLocaleString('en-NP', { timeZone: 'Asia/Kathmandu' }),
      ip: clientIp
    }
  });

  if (user.email !== ADMIN_TRUSTED_EMAIL) {
    await emailService.sendImmediate({
      to: user.email,
      template: 'admin_otp',
      data: {
        name: user.full_name,
        code: otp,
        time: new Date().toLocaleString('en-NP', { timeZone: 'Asia/Kathmandu' }),
        ip: clientIp
      }
    });
  }

  return { reused: false, expiresIn: 300 };
}

// @route   POST /api/auth/admin/otp/send
// @desc    Send OTP to trusted admin email after password validation
// @access  Public (requires valid admin credentials)
router.post(
  '/admin/otp/send',
  otpRequestLimiter,
  [
    body('email').isEmail().withMessage('Valid email required'),
    body('password').notEmpty().withMessage('Password required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { email, password } = req.body;
      const clientIp = req.ip || req.connection?.remoteAddress;
      const userAgent = req.headers['user-agent'] || '';

      // Find user by email
      const user = await User.findByEmail(email);
      if (!user) {
        // Don't reveal if email exists - same response for security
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

      // Verify role is ADMIN (role_id = 1)
      if (user.role_id !== 1) {
        return res.status(403).json({
          status: 'error',
          code: 403,
          message: 'Admin access required'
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

      // Check for existing unexpired, unverified OTP (resend cooldown)
      const existingOtp = await pool.query(
        `SELECT otp_id, expires_at, attempts, max_attempts, created_at
         FROM admin_otp_codes 
         WHERE user_id = $1 AND verified_at IS NULL AND expires_at > CURRENT_TIMESTAMP 
         ORDER BY created_at DESC LIMIT 1`,
        [user.user_id]
      );

      if (existingOtp.rows.length > 0) {
        const otpData = existingOtp.rows[0];
        const timeSinceCreated = Date.now() - new Date(otpData.created_at).getTime();
        
        // Check if max attempts exceeded
        if (otpData.attempts >= otpData.max_attempts) {
          return res.status(429).json({
            status: 'error',
            code: 429,
            message: 'Maximum OTP attempts exceeded. Please wait for OTP to expire before requesting a new one.'
          });
        }

        // Check resend cooldown
        if (timeSinceCreated < ADMIN_OTP_RESEND_COOLDOWN_MS) {
          const waitSeconds = Math.ceil((ADMIN_OTP_RESEND_COOLDOWN_MS - timeSinceCreated) / 1000);
          return res.status(429).json({
            status: 'error',
            code: 429,
            message: `Please wait ${waitSeconds} seconds before requesting a new OTP.`
          });
        }
      }

      // Generate new OTP
      const otp = generateOTP();
      const otpHash = hashOTP(otp);
      const expiresAt = new Date(Date.now() + ADMIN_OTP_EXPIRY_MS);

      // Invalidate any existing unverified OTPs for this user without marking them verified
      await pool.query(
        `UPDATE admin_otp_codes SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE user_id = $1 AND verified_at IS NULL AND expires_at > CURRENT_TIMESTAMP`,
        [user.user_id]
      );

      // Store new OTP
      await pool.query(
        `INSERT INTO admin_otp_codes (user_id, otp_hash, expires_at, max_attempts, ip_address, user_agent)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [user.user_id, otpHash, expiresAt, ADMIN_OTP_MAX_ATTEMPTS, clientIp, userAgent]
      );

      // Send OTP email to trusted admin email
      const emailService = require('../services/email');
      await emailService.sendImmediate({
        to: ADMIN_TRUSTED_EMAIL,
        template: 'admin_otp',
        data: {
          name: user.full_name,
          code: otp,
          time: new Date().toLocaleString('en-NP', { timeZone: 'Asia/Kathmandu' }),
          ip: clientIp
        }
      });

      // Also send to admin's registered email (for convenience)
      if (user.email !== ADMIN_TRUSTED_EMAIL) {
        await emailService.sendImmediate({
          to: user.email,
          template: 'admin_otp',
          data: {
            name: user.full_name,
            code: otp,
            time: new Date().toLocaleString('en-NP', { timeZone: 'Asia/Kathmandu' }),
            ip: clientIp
          }
        });
      }

      const verificationToken = generateTempAdminOtpToken(user, 'admin_2fa_otp');

      // Return success (don't expose OTP in response)
      res.json({
        status: 'success',
        code: 200,
        data: {
          message: 'OTP sent to registered email',
          requiresOtp: true,
          verificationToken,
          tempToken: verificationToken,
          expiresIn: 300, // 5 minutes in seconds
          emailSent: true
        },
        message: 'OTP sent successfully. Please check your email.'
      });

    } catch (err) {
      console.error('Admin OTP send error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error sending OTP'
      });
    }
  }
);

// @route   POST /api/auth/admin/otp/verify
// @desc    Verify OTP and issue admin tokens
// @access  Public (requires valid OTP and either email or verificationToken)
router.post(
  '/admin/otp/verify',
  otpVerifyLimiter,
  [
    body('email').optional().isEmail().withMessage('Valid email required'),
    body('otp').isLength({ min: 6, max: 6 }).isNumeric().withMessage('Valid 6-digit OTP required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { email, otp } = req.body;
      const vToken = req.body.verificationToken || req.body.tempToken;
      const clientIp = req.ip || req.connection?.remoteAddress;

      let user = null;
      if (vToken) {
        let decoded;
        try {
          decoded = jwt.verify(vToken, process.env.JWT_SECRET);
        } catch (tokenErr) {
          return res.status(401).json({
            status: 'error',
            code: 401,
            message: 'Invalid or expired verification session. Please log in again.'
          });
        }
        if (decoded.type !== 'temp_otp_verification' || decoded.purpose !== 'admin_2fa_otp') {
          return res.status(401).json({
            status: 'error',
            code: 401,
            message: 'Invalid verification token type'
          });
        }
        user = await User.findById(decoded.id);
        if (!user || (user.token_version || 0) !== (decoded.tv || 0)) {
          return res.status(401).json({
            status: 'error',
            code: 401,
            message: 'Verification session expired. Please log in again.'
          });
        }
      } else if (email) {
        user = await User.findByEmail(email);
      } else {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Email or verification token is required'
        });
      }

      if (!user) {
        return res.status(401).json({
          status: 'error',
          code: 401,
          message: 'Invalid credentials'
        });
      }

      // Verify role is ADMIN
      if (user.role_id !== 1) {
        return res.status(403).json({
          status: 'error',
          code: 403,
          message: 'Admin access required'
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

      // Find latest unexpired, unverified OTP
      const otpResult = await pool.query(
        `SELECT otp_id, otp_hash, attempts, max_attempts, expires_at
         FROM admin_otp_codes
         WHERE user_id = $1 AND verified_at IS NULL AND expires_at > CURRENT_TIMESTAMP
         ORDER BY created_at DESC LIMIT 1`,
        [user.user_id]
      );

      if (otpResult.rows.length === 0) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'No valid OTP found. Please request a new OTP.'
        });
      }

      const otpData = otpResult.rows[0];

      // Check attempts
      if (otpData.attempts >= otpData.max_attempts) {
        // Expire OTP without marking it verified
        await pool.query(
          `UPDATE admin_otp_codes SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE otp_id = $1`,
          [otpData.otp_id]
        );
        return res.status(429).json({
          status: 'error',
          code: 429,
          message: 'Maximum verification attempts exceeded. Please request a new OTP.'
        });
      }

      // Verify OTP
      const otpHash = hashOTP(otp);
      const isValid = otpHash === otpData.otp_hash;

      // Increment attempts
      await pool.query(
        `UPDATE admin_otp_codes SET attempts = attempts + 1 WHERE otp_id = $1`,
        [otpData.otp_id]
      );

      if (!isValid) {
        const remainingAttempts = Math.max(0, otpData.max_attempts - otpData.attempts - 1);
        if (remainingAttempts === 0) {
          await pool.query(
            `UPDATE admin_otp_codes SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE otp_id = $1`,
            [otpData.otp_id]
          );
          return res.status(429).json({
            status: 'error',
            code: 429,
            message: 'Maximum verification attempts exceeded. Please request a new OTP.'
          });
        }
        return res.status(401).json({
          status: 'error',
          code: 401,
          message: `Invalid OTP. ${remainingAttempts} attempts remaining.`
        });
      }

      // OTP verified successfully - mark as verified & consumed (single-use)
      await pool.query(
        `UPDATE admin_otp_codes
         SET verified_at = CURRENT_TIMESTAMP,
             expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second'
         WHERE otp_id = $1`,
        [otpData.otp_id]
      );
      await pool.query(
        `UPDATE admin_otp_codes
         SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second'
         WHERE user_id = $1 AND otp_id <> $2 AND verified_at IS NULL AND expires_at > CURRENT_TIMESTAMP`,
        [user.user_id, otpData.otp_id]
      );

      // Update user's last OTP verified timestamp
      await pool.query(
        `UPDATE users SET last_otp_verified = CURRENT_TIMESTAMP WHERE user_id = $1`,
        [user.user_id]
      );

      // Generate tokens
      const Role = require('../Models/roles');
      const role = await Role.getById(user.role_id);
      
      const accessToken = generateAccessToken(user.user_id, user.role_id, user.org_id, user.token_version || 0);
      const refreshToken = generateRefreshToken(user.user_id, user.token_version || 0);

      // Store refresh token
      const refreshTokenHash = hashToken(refreshToken);
      await pool.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, user_agent, ip_address) VALUES ($1, $2, $3, $4, $5)`,
        [user.user_id, refreshTokenHash, new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), req.headers['user-agent'] || '', clientIp]
      );

      // Update last login
      await User.updateLastLogin(user.user_id);

      // Log successful admin login with 2FA
      await pool.query(
        `INSERT INTO audit_logs (action, entity_type, entity_id, changed_by, new_values, ip_address, severity)
         VALUES ('ADMIN_LOGIN_2FA', 'USER', $1, $1, $2, $3, 'INFO')`,
        [user.user_id, JSON.stringify({ method: 'EMAIL_OTP', trustedEmail: ADMIN_TRUSTED_EMAIL }), clientIp]
      );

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
            role: role?.role_name || 'ADMIN',
            isEmailVerified: user.is_email_verified
          }
        },
        message: 'Admin login successful'
      });

    } catch (err) {
      console.error('Admin OTP verify error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error verifying OTP'
      });
    }
  }
);

// @route   POST /api/auth/admin/otp/resend
// @desc    Resend OTP (with cooldown)
// @access  Public
router.post(
  '/admin/otp/resend',
  otpRequestLimiter,
  [
    body('email').optional().isEmail().withMessage('Valid email required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    // Reuse the send logic with 60s cooldown
    try {
      const { email } = req.body;
      const vToken = req.body.verificationToken || req.body.tempToken;
      const clientIp = req.ip || req.connection?.remoteAddress;
      const userAgent = req.headers['user-agent'] || '';

      let user = null;
      if (vToken) {
        try {
          const decoded = jwt.verify(vToken, process.env.JWT_SECRET);
          if (decoded.type === 'temp_otp_verification' && decoded.purpose === 'admin_2fa_otp') {
            user = await User.findById(decoded.id);
          }
        } catch (_) {
          return res.status(401).json({ status: 'error', code: 401, message: 'Invalid or expired verification session.' });
        }
      } else if (email) {
        user = await User.findByEmail(email);
      } else {
        return res.status(400).json({ status: 'error', code: 400, message: 'Email or verification token is required' });
      }

      if (!user || user.role_id !== 1 || !user.is_active) {
        // Generic response for security
        return res.json({
          status: 'success',
          code: 200,
          message: 'If the account exists and is an admin, OTP has been resent.'
        });
      }

      // Check existing unverified OTP for cooldown
      const existingOtp = await pool.query(
        `SELECT otp_id, expires_at, attempts, max_attempts, created_at
         FROM admin_otp_codes 
         WHERE user_id = $1 AND verified_at IS NULL AND expires_at > CURRENT_TIMESTAMP 
         ORDER BY created_at DESC LIMIT 1`,
        [user.user_id]
      );

      if (existingOtp.rows.length > 0) {
        const otpData = existingOtp.rows[0];
        const timeSinceCreated = Date.now() - new Date(otpData.created_at).getTime();
        
        if (timeSinceCreated < ADMIN_OTP_RESEND_COOLDOWN_MS) {
          const waitSeconds = Math.ceil((ADMIN_OTP_RESEND_COOLDOWN_MS - timeSinceCreated) / 1000);
          return res.status(429).json({
            status: 'error',
            code: 429,
            message: `Please wait ${waitSeconds} seconds before requesting a new OTP.`
          });
        }
      }

      // Generate new OTP
      const otp = generateOTP();
      const otpHash = hashOTP(otp);
      const expiresAt = new Date(Date.now() + ADMIN_OTP_EXPIRY_MS);

      // Expire old unverified OTPs without marking them verified
      await pool.query(
        `UPDATE admin_otp_codes SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE user_id = $1 AND verified_at IS NULL AND expires_at > CURRENT_TIMESTAMP`,
        [user.user_id]
      );

      // Store new OTP
      await pool.query(
        `INSERT INTO admin_otp_codes (user_id, otp_hash, expires_at, max_attempts, ip_address, user_agent)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [user.user_id, otpHash, expiresAt, ADMIN_OTP_MAX_ATTEMPTS, clientIp, userAgent]
      );

      // Send OTP email
      const emailService = require('../services/email');
      await emailService.sendImmediate({
        to: ADMIN_TRUSTED_EMAIL,
        template: 'admin_otp',
        data: {
          name: user.full_name,
          code: otp,
          time: new Date().toLocaleString('en-NP', { timeZone: 'Asia/Kathmandu' }),
          ip: clientIp
        }
      });

      if (user.email !== ADMIN_TRUSTED_EMAIL) {
        await emailService.sendImmediate({
          to: user.email,
          template: 'admin_otp',
          data: {
            name: user.full_name,
            code: otp,
            time: new Date().toLocaleString('en-NP', { timeZone: 'Asia/Kathmandu' }),
            ip: clientIp
          }
        });
      }

      res.json({
        status: 'success',
        code: 200,
        data: {
          message: 'OTP resent to registered email',
          expiresIn: 300
        },
        message: 'OTP resent successfully'
      });

    } catch (err) {
      console.error('Admin OTP resend error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error resending OTP'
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

      // Check token version matches JWT claim
      let decodedRefresh;
      try {
        decodedRefresh = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET);
      } catch (_) {
        return res.status(401).json({
          status: 'error',
          code: 401,
          message: 'Invalid or expired refresh token'
        });
      }

      if (decodedRefresh.type !== 'refresh' || (tokenData.token_version || 0) !== (decodedRefresh.tv || 0)) {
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
  otpRequestLimiter,
  [
    body('email').isEmail().withMessage('Valid email required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { email } = req.body;
      const genericMsg = 'If an account with that email exists, a password reset link has been sent.';

      // Find user by email
      const user = await User.findByEmail(email);
      if (!user || !user.is_active) {
        // Don't reveal if email exists or account status for security
        return res.json({
          status: 'success',
          code: 200,
          message: genericMsg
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
        message: genericMsg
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

// @route   GET /api/auth/verify-email
// @desc    Verify email with token via GET (for clicking link in email)
// @access  Public
router.get(
  '/verify-email',
  [
    query('token').notEmpty().withMessage('Verification token required'),
    query('userId').isInt().withMessage('Valid user ID required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { token, userId } = req.query;
      const tokenHash = hashToken(token);

      // Find valid token
      const result = await pool.query(
        `SELECT * FROM email_verification_tokens WHERE user_id = $1 AND token_hash = $2 AND used = 0 AND expires_at > CURRENT_TIMESTAMP`,
        [userId, tokenHash]
      );

      if (result.rows.length === 0) {
        return res.send(`<!DOCTYPE html>
<html><head><title>Email Verification Failed</title></head>
<body style="font-family:sans-serif;text-align:center;padding:50px;background:#f3f4f6;">
<div style="max-width:400px;margin:0 auto;background:#ffffff;padding:32px;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,0.1);">
<h2 style="color:#dc2626;">Verification Failed</h2>
<p style="color:#4b5563;">Invalid or expired verification token. Please request a new verification email.</p>
</div></body></html>`);
      }

      // Update user email verification status
      await User.updateEmailVerification(userId, 1);

      // Mark token as used
      await pool.query(
        `UPDATE email_verification_tokens SET used = 1, used_at = CURRENT_TIMESTAMP WHERE token_id = $1`,
        [result.rows[0].token_id]
      );

      const user = await User.findById(userId);

      res.send(`<!DOCTYPE html>
<html><head><title>Email Verified</title></head>
<body style="font-family:sans-serif;text-align:center;padding:50px;background:#f0fdf4;">
<div style="max-width:400px;margin:0 auto;background:#ffffff;padding:32px;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,0.1);">
<h2 style="color:#16a34a;">Email Verified Successfully!</h2>
<p style="color:#4b5563;">Welcome, ${user.full_name || 'User'}! Your email address has been verified. You can now log in to your account.</p>
<a href="${process.env.APP_BASE_URL}/login" style="display:inline-block;margin-top:16px;background:#c8102e;color:#ffffff;padding:12px 24px;text-decoration:none;border-radius:6px;font-weight:600;">Go to Login</a>
</div></body></html>`);

    } catch (err) {
      console.error('Email verification GET error:', err);
      res.status(500).send(`<!DOCTYPE html>
<html><head><title>Verification Error</title></head>
<body style="font-family:sans-serif;text-align:center;padding:50px;background:#f3f4f6;">
<div style="max-width:400px;margin:0 auto;background:#ffffff;padding:32px;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,0.1);">
<h2 style="color:#dc2626;">Server Error</h2>
<p style="color:#4b5563;">Something went wrong during verification. Please try again later.</p>
</div></body></html>`);
    }
  }
);

// @route   POST /api/auth/resend-verification
// @desc    Resend email verification token (supports authenticated user or login-page { email })
// @access  Public/Private
router.post(
  '/resend-verification',
  otpRequestLimiter,
  async (req, res, next) => {
    const { optionalAuth } = require('../Middleware/auth');
    optionalAuth(req, res, next);
  },
  async (req, res) => {
    try {
      const genericVerificationMsg = 'If an unverified account exists for that email, a verification email has been sent.';
      let user = null;
      const isAuthenticated = !!(req.user && req.user.id);

      if (isAuthenticated) {
        user = await User.findById(req.user.id);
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
      } else {
        const email = String((req.body || {}).email || '').trim().toLowerCase();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return res.status(400).json({
            status: 'error',
            code: 400,
            message: 'Valid email is required'
          });
        }
        user = await User.findByEmail(email);
        if (!user || !user.is_active || user.is_email_verified) {
          return res.json({
            status: 'success',
            code: 200,
            message: genericVerificationMsg
          });
        }
      }

      // Check 60-second resend cooldown on latest unused verification token
      const recentToken = await pool.query(
        `SELECT created_at FROM email_verification_tokens
         WHERE user_id = $1 AND used = 0 AND expires_at > CURRENT_TIMESTAMP
         ORDER BY created_at DESC LIMIT 1`,
        [user.user_id]
      );
      if (recentToken.rows.length > 0 && recentToken.rows[0].created_at) {
        const elapsed = Date.now() - new Date(recentToken.rows[0].created_at).getTime();
        if (elapsed < 60 * 1000) {
          const waitSeconds = Math.ceil((60 * 1000 - elapsed) / 1000);
          return res.status(429).json({
            status: 'error',
            code: 429,
            message: `Please wait ${waitSeconds} seconds before requesting another verification email.`
          });
        }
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
        message: 'Please click the button below to verify your email address and activate your account.\n\nYour verification token: ' + verificationToken,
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
        message: isAuthenticated ? 'Verification email sent' : genericVerificationMsg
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
// @desc    Login with Google by verifying a Google/Firebase ID token
// @access  Public
router.post('/google-login', async (req, res) => {
  try {
    const { idToken } = req.body || {};
    // Self-service Google sign-in may only create a CUSTOMER. Privileged roles
    // are provisioned through their own registration + admin-approval flows,
    // never by naming a role in the request body (that allowed ADMIN creation).
    const role = 'CUSTOMER';

    if (!idToken) {
      return res.status(400).json({
        status: 'error',
        code: 400,
        message: 'Google ID token is required'
      });
    }

    // Google Sign-In must be verifiable either via a configured Google client ID
    // or via Firebase Auth. If neither is available the endpoint cannot function.
    if (GOOGLE_CLIENT_IDS.length === 0 && !isFirebaseReady()) {
      return res.status(503).json({
        status: 'error',
        code: 503,
        message: 'Google authentication not configured on server'
      });
    }

    // Verify the ID token: prefer a raw Google ID token, fall back to Firebase.
    let payload = null;
    if (GOOGLE_CLIENT_IDS.length > 0) {
      payload = await verifyGoogleIdToken(idToken);
    }
    if (!payload) {
      payload = await verifyFirebaseIdToken(idToken);
    }

    if (!payload) {
      return res.status(401).json({
        status: 'error',
        code: 401,
        message: 'Invalid Google ID token'
      });
    }

    const firebaseUid = payload.sub;
    const email = payload.email;
    const name = payload.name || payload.email?.split('@')[0] || 'Google User';
    const emailVerified = payload.email_verified ? 1 : 0;
    const picture = payload.picture || null;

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
        // Account exists with a different provider. Link only passwordless accounts
        // (local or google) so a user can move between Firebase and raw Google Sign-In.
        if (!existingByEmail.password_hash && existingByEmail.provider !== 'google') {
          // Link the Google account to the existing passwordless account
          await User.linkFirebaseAccount(existingByEmail.user_id, firebaseUid, 'google');
          user = await User.findById(existingByEmail.user_id);
        } else if (existingByEmail.provider === 'google' && !existingByEmail.password_hash) {
          // Already a Google account (e.g. created via Firebase) - accept the new token
          // and keep the existing firebase_uid mapping.
          user = existingByEmail;
          await User.updateLastLogin(user.user_id);
        } else {
          // Account exists with a password - don't allow linking without password verification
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

    // Check if account is active (suspended users cannot log in via Google either)
    if (!user.is_active) {
      return res.status(403).json({
        status: 'error',
        code: 403,
        message: 'Account is deactivated. Contact support.'
      });
    }

    const actualRoleObj = await RoleModel.getById(user.role_id);
    const effectiveRole = (actualRoleObj && actualRoleObj.role_name) || role;

    // Admin accounts cannot bypass 2FA OTP via Google Sign-In
    if (effectiveRole === 'ADMIN' || user.role_id === 1) {
      const clientIp = req.ip || req.connection?.remoteAddress;
      const userAgent = req.headers['user-agent'] || '';
      const otpState = await issueAdminLoginOtp(user, clientIp, userAgent, { allowPendingReuse: true });
      const verificationToken = generateTempAdminOtpToken(user, 'admin_2fa_otp');

      return res.json({
        status: 'success',
        code: 200,
        data: {
          requiresOtp: true,
          otpRequired: true,
          verificationToken,
          tempToken: verificationToken,
          expiresIn: otpState.expiresIn,
          retryAfter: otpState.retryAfter || 0,
          user: {
            userId: user.user_id,
            fullName: user.full_name,
            email: user.email,
            role: 'ADMIN',
            isEmailVerified: !!emailVerified,
            firebaseUid
          }
        },
        message: 'Admin 2FA OTP required. A 6-digit code has been sent to the trusted admin email.'
      });
    }

    // Check organization status for org roles
    if (['HOSPITAL', 'BLOOD_BANK', 'NGO'].includes(effectiveRole)) {
      const roleObj = actualRoleObj;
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

// ============================================================================
// ADMIN CREDENTIAL CHANGE OTP ROUTES
// ============================================================================

const CRED_OTP_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
const CRED_OTP_MAX_ATTEMPTS = 5;
const CRED_OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds

// Middleware: authenticate either an active ADMIN access token OR a login-page admin credential/token
async function authenticateAdminCredentialRequest(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      let decoded;
      try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
      } catch (err) {
        return res.status(401).json({
          status: 'error',
          code: 401,
          message: err.name === 'TokenExpiredError' ? 'Token expired' : 'Invalid token'
        });
      }
      if (decoded.type !== 'access') {
        return res.status(401).json({ status: 'error', code: 401, message: 'Invalid token type' });
      }
      const user = await User.findById(decoded.id);
      if (!user) {
        return res.status(401).json({ status: 'error', code: 401, message: 'User not found' });
      }
      if (!user.is_active) {
        return res.status(403).json({ status: 'error', code: 403, message: 'Account is deactivated' });
      }
      if ((user.token_version || 0) !== (decoded.tv || 0)) {
        return res.status(401).json({ status: 'error', code: 401, message: 'Session expired. Please log in again.' });
      }
      if (user.role_id !== 1) {
        return res.status(403).json({ status: 'error', code: 403, message: 'Admin access required' });
      }
      req.user = { id: user.user_id, roleId: user.role_id, role: 'ADMIN' };
      req.adminUser = user;
      return next();
    }

    const credToken = (req.body && (req.body.credentialToken || req.body.verificationToken || req.body.tempToken)) || null;
    if (credToken) {
      let decoded;
      try {
        decoded = jwt.verify(credToken, process.env.JWT_SECRET);
      } catch (_) {
        return res.status(401).json({ status: 'error', code: 401, message: 'Invalid or expired credential verification session.' });
      }
      if (decoded.type !== 'temp_otp_verification' || decoded.purpose !== 'admin_credential_otp') {
        return res.status(401).json({ status: 'error', code: 401, message: 'Invalid credential token type' });
      }
      const user = await User.findById(decoded.id);
      if (!user || (user.token_version || 0) !== (decoded.tv || 0)) {
        return res.status(401).json({ status: 'error', code: 401, message: 'Session expired. Please restart verification.' });
      }
      if (!user.is_active) {
        return res.status(403).json({ status: 'error', code: 403, message: 'Account is deactivated' });
      }
      if (user.role_id !== 1) {
        return res.status(403).json({ status: 'error', code: 403, message: 'Admin access required' });
      }
      req.user = { id: user.user_id, roleId: user.role_id, role: 'ADMIN' };
      req.adminUser = user;
      return next();
    }

    const email = req.body && (req.body.email || req.body.currentEmail);
    const password = req.body && (req.body.password || req.body.currentPassword);
    if (!email || !password) {
      return res.status(401).json({
        status: 'error',
        code: 401,
        message: 'Authentication token or admin email and current password are required.'
      });
    }

    const user = await User.findByEmail(String(email).trim());
    if (!user) {
      return res.status(401).json({ status: 'error', code: 401, message: 'Invalid credentials' });
    }
    if (!user.is_active) {
      return res.status(403).json({ status: 'error', code: 403, message: 'Account is deactivated' });
    }
    if (user.role_id !== 1) {
      return res.status(403).json({ status: 'error', code: 403, message: 'Admin access required' });
    }
    const isMatch = await User.validateLogin(user.user_id, password);
    if (!isMatch) {
      return res.status(401).json({ status: 'error', code: 401, message: 'Invalid credentials' });
    }

    req.user = { id: user.user_id, roleId: user.role_id, role: 'ADMIN' };
    req.adminUser = user;
    req.credentialsAlreadyVerified = true;
    next();
  } catch (err) {
    console.error('Admin credential auth error:', err);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error authenticating admin request' });
  }
}

// @route   POST /api/auth/admin/credential/email-change/otp/send
// @desc    Send OTP for admin email change
// @access  Admin (authenticated OR login-page current email + password)
router.post(
  '/admin/credential/email-change/otp/send',
  otpRequestLimiter,
  authenticateAdminCredentialRequest,
  [
    body('newEmail').isEmail().withMessage('Valid new email required'),
    body('password').optional().notEmpty().withMessage('Current password required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const normalizedNewEmail = String(req.body.newEmail).trim().toLowerCase();
      const password = req.body.password || req.body.currentPassword;
      const userId = req.user.id;
      const clientIp = req.ip || req.connection?.remoteAddress;
      const userAgent = req.headers['user-agent'] || '';

      // Find user
      const user = req.adminUser || await User.findById(userId);
      if (!user || user.role_id !== 1) {
        return res.status(403).json({ status: 'error', code: 403, message: 'Admin access required' });
      }

      if (!user.is_active) {
        return res.status(403).json({ status: 'error', code: 403, message: 'Account is deactivated' });
      }

      // Verify current password (even for Bearer-authenticated sessions)
      if (!req.credentialsAlreadyVerified) {
        if (!password) {
          return res.status(400).json({ status: 'error', code: 400, message: 'Current password required' });
        }
        const isMatch = await User.validateLogin(user.user_id, password);
        if (!isMatch) {
          return res.status(401).json({ status: 'error', code: 401, message: 'Invalid password' });
        }
      }

      // Check if new email is already in use
      if (normalizedNewEmail === String(user.email).toLowerCase()) {
        return res.status(400).json({ status: 'error', code: 400, message: 'New email must be different from current email' });
      }
      const existingEmail = await User.findByEmail(normalizedNewEmail);
      if (existingEmail) {
        return res.status(409).json({ status: 'error', code: 409, message: 'Email already in use' });
      }

      // Check for existing unexpired, unverified OTP
      const existingOtp = await pool.query(
        `SELECT otp_id, expires_at, attempts, max_attempts, created_at
         FROM admin_credential_otp_codes
         WHERE user_id = $1 AND purpose = 'EMAIL_CHANGE' AND verified_at IS NULL AND expires_at > CURRENT_TIMESTAMP
         ORDER BY created_at DESC LIMIT 1`,
        [userId]
      );

      if (existingOtp.rows.length > 0) {
        const otpData = existingOtp.rows[0];
        const timeSinceCreated = Date.now() - new Date(otpData.created_at).getTime();

        if (otpData.attempts >= otpData.max_attempts) {
          return res.status(429).json({
            status: 'error', code: 429,
            message: 'Maximum OTP attempts exceeded. Please wait for OTP to expire.'
          });
        }
        if (timeSinceCreated < CRED_OTP_RESEND_COOLDOWN_MS) {
          const waitSeconds = Math.ceil((CRED_OTP_RESEND_COOLDOWN_MS - timeSinceCreated) / 1000);
          return res.status(429).json({
            status: 'error', code: 429,
            message: `Please wait ${waitSeconds} seconds before requesting a new OTP.`
          });
        }
      }

      // Generate new OTP
      const otp = generateOTP();
      const otpHash = hashOTP(otp);
      const expiresAt = new Date(Date.now() + CRED_OTP_EXPIRY_MS);

      // Expire existing unverified OTPs for this purpose (NEVER set verified_at)
      await pool.query(
        `UPDATE admin_credential_otp_codes
         SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second'
         WHERE user_id = $1 AND purpose = 'EMAIL_CHANGE' AND verified_at IS NULL AND expires_at > CURRENT_TIMESTAMP`,
        [userId]
      );

      // Store new OTP with new email
      await pool.query(
        `INSERT INTO admin_credential_otp_codes (user_id, otp_hash, purpose, new_email, expires_at, max_attempts, ip_address, user_agent)
         VALUES ($1, $2, 'EMAIL_CHANGE', $3, $4, $5, $6, $7)`,
        [userId, otpHash, normalizedNewEmail, expiresAt, CRED_OTP_MAX_ATTEMPTS, clientIp, userAgent]
      );

      // Send OTP emails
      const emailService = require('../services/email');
      await emailService.sendImmediate({
        to: ADMIN_TRUSTED_EMAIL,
        template: 'admin_otp',
        data: { name: user.full_name, code: otp, time: new Date().toLocaleString('en-NP', { timeZone: 'Asia/Kathmandu' }), ip: clientIp }
      });
      if (user.email !== ADMIN_TRUSTED_EMAIL) {
        await emailService.sendImmediate({
          to: user.email,
          template: 'admin_otp',
          data: { name: user.full_name, code: otp, time: new Date().toLocaleString('en-NP', { timeZone: 'Asia/Kathmandu' }), ip: clientIp }
        });
      }

      const credentialToken = generateTempAdminOtpToken(user, 'admin_credential_otp', { credPurpose: 'EMAIL_CHANGE' });

      res.json({
        status: 'success', code: 200,
        data: { message: 'OTP sent for email change', expiresIn: 300, credentialToken },
        message: 'OTP sent successfully. Please check your email.'
      });
    } catch (err) {
      console.error('Admin email change OTP send error:', err);
      res.status(500).json({ status: 'error', code: 500, message: 'Server error sending OTP' });
    }
  }
);

// @route   POST /api/auth/admin/credential/password-change/otp/send
// @desc    Send OTP for admin password change
// @access  Admin (authenticated OR login-page current email + password)
router.post(
  '/admin/credential/password-change/otp/send',
  otpRequestLimiter,
  authenticateAdminCredentialRequest,
  [
    body('password').optional().notEmpty().withMessage('Current password required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const password = req.body.password || req.body.currentPassword;
      const userId = req.user.id;
      const clientIp = req.ip || req.connection?.remoteAddress;
      const userAgent = req.headers['user-agent'] || '';

      const user = req.adminUser || await User.findById(userId);
      if (!user || user.role_id !== 1) {
        return res.status(403).json({ status: 'error', code: 403, message: 'Admin access required' });
      }
      if (!user.is_active) {
        return res.status(403).json({ status: 'error', code: 403, message: 'Account is deactivated' });
      }

      if (!req.credentialsAlreadyVerified) {
        if (!password) {
          return res.status(400).json({ status: 'error', code: 400, message: 'Current password required' });
        }
        const isMatch = await User.validateLogin(user.user_id, password);
        if (!isMatch) {
          return res.status(401).json({ status: 'error', code: 401, message: 'Invalid password' });
        }
      }

      const existingOtp = await pool.query(
        `SELECT otp_id, expires_at, attempts, max_attempts, created_at
         FROM admin_credential_otp_codes
         WHERE user_id = $1 AND purpose = 'PASSWORD_CHANGE' AND verified_at IS NULL AND expires_at > CURRENT_TIMESTAMP
         ORDER BY created_at DESC LIMIT 1`,
        [userId]
      );

      if (existingOtp.rows.length > 0) {
        const otpData = existingOtp.rows[0];
        const timeSinceCreated = Date.now() - new Date(otpData.created_at).getTime();
        if (otpData.attempts >= otpData.max_attempts) {
          return res.status(429).json({ status: 'error', code: 429, message: 'Maximum OTP attempts exceeded.' });
        }
        if (timeSinceCreated < CRED_OTP_RESEND_COOLDOWN_MS) {
          const waitSeconds = Math.ceil((CRED_OTP_RESEND_COOLDOWN_MS - timeSinceCreated) / 1000);
          return res.status(429).json({ status: 'error', code: 429, message: `Please wait ${waitSeconds} seconds.` });
        }
      }

      const otp = generateOTP();
      const otpHash = hashOTP(otp);
      const expiresAt = new Date(Date.now() + CRED_OTP_EXPIRY_MS);

      await pool.query(
        `UPDATE admin_credential_otp_codes
         SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second'
         WHERE user_id = $1 AND purpose = 'PASSWORD_CHANGE' AND verified_at IS NULL AND expires_at > CURRENT_TIMESTAMP`,
        [userId]
      );

      await pool.query(
        `INSERT INTO admin_credential_otp_codes (user_id, otp_hash, purpose, expires_at, max_attempts, ip_address, user_agent)
         VALUES ($1, $2, 'PASSWORD_CHANGE', $3, $4, $5, $6)`,
        [userId, otpHash, expiresAt, CRED_OTP_MAX_ATTEMPTS, clientIp, userAgent]
      );

      const emailService = require('../services/email');
      await emailService.sendImmediate({
        to: ADMIN_TRUSTED_EMAIL,
        template: 'admin_otp',
        data: { name: user.full_name, code: otp, time: new Date().toLocaleString('en-NP', { timeZone: 'Asia/Kathmandu' }), ip: clientIp }
      });
      if (user.email !== ADMIN_TRUSTED_EMAIL) {
        await emailService.sendImmediate({
          to: user.email,
          template: 'admin_otp',
          data: { name: user.full_name, code: otp, time: new Date().toLocaleString('en-NP', { timeZone: 'Asia/Kathmandu' }), ip: clientIp }
        });
      }

      const credentialToken = generateTempAdminOtpToken(user, 'admin_credential_otp', { credPurpose: 'PASSWORD_CHANGE' });

      res.json({
        status: 'success', code: 200,
        data: { message: 'OTP sent for password change', expiresIn: 300, credentialToken },
        message: 'OTP sent successfully. Please check your email.'
      });
    } catch (err) {
      console.error('Admin password change OTP send error:', err);
      res.status(500).json({ status: 'error', code: 500, message: 'Server error sending OTP' });
    }
  }
);

// @route   POST /api/auth/admin/credential/otp/verify
// @desc    Verify OTP for credential change
// @access  Admin (authenticated OR credentialToken / login-page credentials)
router.post(
  '/admin/credential/otp/verify',
  otpVerifyLimiter,
  authenticateAdminCredentialRequest,
  [
    body('otp').isLength({ min: 6, max: 6 }).isNumeric().withMessage('Valid 6-digit OTP required'),
    body('purpose').isIn(['EMAIL_CHANGE', 'PASSWORD_CHANGE']).withMessage('Invalid purpose'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { otp, purpose } = req.body;
      const userId = req.user.id;

      const user = req.adminUser || await User.findById(userId);
      if (!user || user.role_id !== 1) {
        return res.status(403).json({ status: 'error', code: 403, message: 'Admin access required' });
      }

      const otpResult = await pool.query(
        `SELECT otp_id, otp_hash, attempts, max_attempts, expires_at, new_email
         FROM admin_credential_otp_codes
         WHERE user_id = $1 AND purpose = $2 AND verified_at IS NULL AND expires_at > CURRENT_TIMESTAMP
         ORDER BY created_at DESC LIMIT 1`,
        [userId, purpose]
      );

      if (otpResult.rows.length === 0) {
        return res.status(400).json({ status: 'error', code: 400, message: 'No valid OTP found. Please request a new one.' });
      }

      const otpData = otpResult.rows[0];
      if (otpData.attempts >= otpData.max_attempts) {
        await pool.query(
          `UPDATE admin_credential_otp_codes SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE otp_id = $1`,
          [otpData.otp_id]
        );
        return res.status(429).json({ status: 'error', code: 429, message: 'Maximum verification attempts exceeded.' });
      }

      const otpHash = hashOTP(otp);
      const isValid = otpHash === otpData.otp_hash;

      await pool.query(`UPDATE admin_credential_otp_codes SET attempts = attempts + 1 WHERE otp_id = $1`, [otpData.otp_id]);

      if (!isValid) {
        const remaining = Math.max(0, otpData.max_attempts - otpData.attempts - 1);
        if (remaining === 0) {
          await pool.query(
            `UPDATE admin_credential_otp_codes SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE otp_id = $1`,
            [otpData.otp_id]
          );
          return res.status(429).json({ status: 'error', code: 429, message: 'Maximum verification attempts exceeded.' });
        }
        return res.status(401).json({ status: 'error', code: 401, message: `Invalid OTP. ${remaining} attempts remaining.` });
      }

      // Mark OTP as verified (valid for 5 minutes to complete the change)
      await pool.query(
        `UPDATE admin_credential_otp_codes
         SET verified_at = CURRENT_TIMESTAMP,
             expires_at = CURRENT_TIMESTAMP + INTERVAL '5 minutes'
         WHERE otp_id = $1`,
        [otpData.otp_id]
      );

      const credentialToken = generateTempAdminOtpToken(user, 'admin_credential_otp', { credPurpose: purpose, verifiedOtpId: otpData.otp_id });

      res.json({
        status: 'success', code: 200,
        data: { message: 'OTP verified successfully', purpose, newEmail: otpData.new_email || null, credentialToken },
        message: 'OTP verified. You can now complete the change.'
      });
    } catch (err) {
      console.error('Admin credential OTP verify error:', err);
      res.status(500).json({ status: 'error', code: 500, message: 'Server error verifying OTP' });
    }
  }
);

// @route   POST /api/auth/admin/credential/email-change/complete
// @desc    Complete admin email change after OTP verification
// @access  Admin (authenticated OR credentialToken / login-page credentials)
router.post(
  '/admin/credential/email-change/complete',
  otpVerifyLimiter,
  authenticateAdminCredentialRequest,
  [
    body('newEmail').isEmail().withMessage('Valid new email required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const normalizedNewEmail = String(req.body.newEmail).trim().toLowerCase();
      const userId = req.user.id;

      const user = req.adminUser || await User.findById(userId);
      if (!user || user.role_id !== 1) {
        return res.status(403).json({ status: 'error', code: 403, message: 'Admin access required' });
      }

      // Check for unexpired, unconsumed verified OTP
      const otpResult = await pool.query(
        `SELECT otp_id, new_email FROM admin_credential_otp_codes
         WHERE user_id = $1 AND purpose = 'EMAIL_CHANGE'
           AND verified_at IS NOT NULL
           AND expires_at > CURRENT_TIMESTAMP
           AND otp_hash NOT LIKE 'CONSUMED:%'
         ORDER BY verified_at DESC LIMIT 1`,
        [userId]
      );

      if (otpResult.rows.length === 0) {
        return res.status(400).json({ status: 'error', code: 400, message: 'No verified OTP found. Please verify OTP first.' });
      }

      if (!otpResult.rows[0].new_email || otpResult.rows[0].new_email.toLowerCase() !== normalizedNewEmail) {
        return res.status(400).json({ status: 'error', code: 400, message: 'Email does not match verified OTP' });
      }

      // Check if email already in use
      const existing = await User.findByEmail(normalizedNewEmail);
      if (existing && existing.user_id !== userId) {
        return res.status(409).json({ status: 'error', code: 409, message: 'Email already in use' });
      }

      // Consume verified OTP immediately (single-use)
      await pool.query(
        `UPDATE admin_credential_otp_codes
         SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second',
             otp_hash = 'CONSUMED:' || otp_hash
         WHERE otp_id = $1`,
        [otpResult.rows[0].otp_id]
      );

      // Update email and invalidate all sessions (require fresh login)
      await pool.query(
        `UPDATE users SET email = $1, pending_email = NULL, pending_email_verified_at = CURRENT_TIMESTAMP,
         token_version = COALESCE(token_version, 0) + 1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2`,
        [normalizedNewEmail, userId]
      );

      // Revoke all refresh tokens (force re-login)
      await pool.query(
        `UPDATE refresh_tokens SET revoked = 1, revoked_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND revoked = 0`,
        [userId]
      );

      // Log the change
      await pool.query(
        `INSERT INTO audit_logs (action, entity_type, entity_id, changed_by, old_values, new_values, ip_address, severity)
         VALUES ('ADMIN_EMAIL_CHANGE', 'USER', $1, $1, $2, $3, $4, 'INFO')`,
        [userId, JSON.stringify({ email: user.email }), JSON.stringify({ email: normalizedNewEmail }), req.ip]
      );

      res.json({
        status: 'success',
        code: 200,
        data: { requiresReLogin: true },
        message: 'Email changed successfully. Please log in again.'
      });
    } catch (err) {
      console.error('Admin email change complete error:', err);
      res.status(500).json({ status: 'error', code: 500, message: 'Server error completing email change' });
    }
  }
);

// @route   POST /api/auth/admin/credential/password-change/complete
// @desc    Complete admin password change after OTP verification
// @access  Admin (authenticated OR credentialToken / login-page credentials)
router.post(
  '/admin/credential/password-change/complete',
  otpVerifyLimiter,
  authenticateAdminCredentialRequest,
  [
    body('newPassword').isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { newPassword } = req.body;
      const userId = req.user.id;

      const user = req.adminUser || await User.findById(userId);
      if (!user || user.role_id !== 1) {
        return res.status(403).json({ status: 'error', code: 403, message: 'Admin access required' });
      }

      // Check for unexpired, unconsumed verified OTP
      const otpResult = await pool.query(
        `SELECT otp_id FROM admin_credential_otp_codes
         WHERE user_id = $1 AND purpose = 'PASSWORD_CHANGE'
           AND verified_at IS NOT NULL
           AND expires_at > CURRENT_TIMESTAMP
           AND otp_hash NOT LIKE 'CONSUMED:%'
         ORDER BY verified_at DESC LIMIT 1`,
        [userId]
      );

      if (otpResult.rows.length === 0) {
        return res.status(400).json({ status: 'error', code: 400, message: 'No verified OTP found. Please verify OTP first.' });
      }

      // Consume verified OTP immediately (single-use)
      await pool.query(
        `UPDATE admin_credential_otp_codes
         SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second',
             otp_hash = 'CONSUMED:' || otp_hash
         WHERE otp_id = $1`,
        [otpResult.rows[0].otp_id]
      );

      // Hash new password securely
      const passwordHash = await bcrypt.hash(newPassword, 12);

      // Update password and increment token version
      await pool.query(
        `UPDATE users SET password_hash = $1, token_version = COALESCE(token_version, 0) + 1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2`,
        [passwordHash, userId]
      );

      // Revoke all refresh tokens (force re-login)
      await pool.query(
        `UPDATE refresh_tokens SET revoked = 1, revoked_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND revoked = 0`,
        [userId]
      );

      // Log the change
      await pool.query(
        `INSERT INTO audit_logs (action, entity_type, entity_id, changed_by, ip_address, severity)
         VALUES ('ADMIN_PASSWORD_CHANGE', 'USER', $1, $1, $2, 'INFO')`,
        [userId, req.ip]
      );

      res.json({
        status: 'success',
        code: 200,
        data: { requiresReLogin: true },
        message: 'Password changed successfully. Please log in again.'
      });
    } catch (err) {
      console.error('Admin password change complete error:', err);
      res.status(500).json({ status: 'error', code: 500, message: 'Server error completing password change' });
    }
  }
);

module.exports = router;
module.exports.verifyGoogleIdToken = verifyGoogleIdToken;
module.exports.verifyFirebaseIdToken = verifyFirebaseIdToken;
module.exports.GOOGLE_CLIENT_IDS = GOOGLE_CLIENT_IDS;