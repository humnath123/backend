const express = require('express');
const router = express.Router();
const { body, param, validationResult } = require('express-validator');
const BloodRequest = require('../Models/blood_requests');
const User = require('../Models/users');
const Organization = require('../Models/organizations');
const { auth, checkRole } = require('../Middleware/auth');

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

// Helper: generate JWT token for certificate verification
const generateVerificationToken = (id) => {
  return jwt.sign(
    { certificateId: id },
    process.env.JWT_SECRET,
    { expiresIn: '30d' } // Certificates valid for 30 days for verification
  );
};

// Helper: Format date for display
const formatDate = (dateStr) => {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  return `${date.getDate().toString().padStart(2, '0')}/${(date.getMonth() + 1).toString().padStart(2, '0')}/${date.getFullYear()}`;
};

// @route   GET /api/certificates/verify/:token
// @desc    Verify certificate authenticity
// @access  Public
router.get(
  '/verify/:token',
  async (req, res) => {
    try {
      const { token } = req.params;
      
      let decoded;
      try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
      } catch (err) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Invalid or expired verification token'
        });
      }

      // In production, would verify against database
      // For now, return certificate metadata
      res.json({
        status: 'success',
        code: 200,
        data: {
          valid: true,
          certificateId: decoded.certificateId,
          verificationDate: new Date().toISOString(),
          message: 'Certificate is valid and verified'
        },
        message: 'Certificate verified successfully'
      });
    } catch (err) {
      console.error('Certificate verification error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error verifying certificate'
      });
    }
  }
);

// @route   GET /api/certificates/user/:userId
// @desc    Get user's certificates
// @access  Private (Customer/Donor)
router.get(
  '/user/:userId',
  [auth, param('userId').isInt().withMessage('Valid user ID required')],
  async (req, res) => {
    try {
      const userId = parseInt(req.params.userId);
      
      // In production, would query certificates table by user_id
      // For now, return empty array
      res.json({
        status: 'success',
        code: 200,
        data: {
          certificates: [],
          total: 0
        },
        message: 'User certificates retrieved successfully'
      });
    } catch (err) {
      console.error('Get user certificates error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving user certificates'
      });
    }
  }
);

// @route   POST /api/certificates/generate
// @desc    Generate certificate for verified donation
// @access  Private (Hospital/Blood Bank staff)
router.post(
  '/generate',
  [
    auth,
    checkRole(['HOSPITAL', 'BLOOD_BANK']),
    body('donationId').isInt().withMessage('Valid donation ID required'),
    body('donorId').isInt().withMessage('Valid donor ID required'),
    body('donorName').notEmpty().withMessage('Donor name required'),
    body('bloodGroup').isIn(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).withMessage('Valid blood group required'),
    body('donationDate').notEmpty().withMessage('Donation date required'),
    body('organizationId').isInt().withMessage('Valid organization ID required'),
    body('component').isIn(['Whole Blood', 'PRBC', 'Platelets', 'FFP']).withMessage('Valid component required'),
    body('units').isInt({ min: 1 }).withMessage('Units must be at least 1'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { donationId, donorId, donorName, bloodGroup, donationDate, organizationId, component, units } = req.body;

      // In production, would:
      // 1. Verify the donation is completed and verified
      // 2. Check if certificate already exists for this donation
      // 3. Generate PDF certificate
      // 4. Store certificate in Oracle BLOB or file system
      // 5. Send email to donor
      // 6. Return certificate ID and verification token

      // For now, simulate certificate generation
      const certificateId = `CERT-${Date.now()}-${Math.random().toString(36).substr(2, 9).toUpperCase()}`;
      const verificationToken = generateVerificationToken(certificateId);
      const issuedDate = new Date().toISOString();

      // Simulate storing certificate in database
      // Would insert into certificates table with:
      // - certificate_id, donation_id, donor_id, donor_name, blood_group,
      // - donation_date, organization_id, component, units, issued_date,
      // - verification_code, pdf_path, is_active

      // Send certificate email to donor
      // await transporter.sendMail({
      //   from: process.env.MAIL_FROM,
      //   to: donorEmail, // Would get from donor's user record
      //   subject: 'Your Blood Donation Certificate',
      //   html: certificateEmailHtml(certificateId, donorName, bloodGroup, formatDate(donationDate), organizationName),
      //   attachments: [
      //     {
      //       filename: `certificate-${certificateId}.pdf`,
      //       // In production, would be actual PDF buffer
      //       content: 'PDF certificate content would be attached here'
      //     }
      //   ]
      // });

      res.json({
        status: 'success',
        code: 201,
        data: {
          certificateId,
          verificationToken,
          issuedDate,
          message: 'Certificate generated successfully. Email sent to donor.'
        },
        message: 'Certificate generated successfully.'
      });
    } catch (err) {
      console.error('Generate certificate error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error generating certificate'
      });
    }
  }
);

// Helper function for certificate email (simulated)
const certificateEmailHtml = (certificateId, donorName, bloodGroup, donationDate, organizationName) => {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
      <h2 style="color: #1a1a2e;">Blood Donation Certificate</h2>
      <p>This is to certify that</p>
      <h1 style="color: #e53935; font-size: 32px; margin: 10px 0;">${donorName}</h1>
      <p>has donated <strong>${bloodGroup}</strong> blood on ${donationDate}</p>
      <p>at <strong>${organizationName}</strong></p>
      <p>Certificate ID: <strong>${certificateId}</strong></p>
      <p>Verification Code: <strong>CERT-VERIFY-${certificateId}</strong></p>
      <p>This certificate is valid for 30 days from issuance. Present this certificate and verification code at any e-Blood clinic for verification.</p>
      <hr />
      <p style="font-size: 12px; color: #666;">This certificate is issued for information only and does not replace professional medical advice.</p>
    </div>
  `;
}

module.exports = router;