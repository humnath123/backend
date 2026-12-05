const express = require('express');
const router = express.Router();
const pool = require('../Database/pg.js').getPool();
const { auth, checkRole } = require('../Middleware/auth');
const QRCode = require('qrcode');
const crypto = require('crypto');

// Helper: generate unique donor ID
function generateDonorId(userId) {
  return 'EB-DNR-' + String(userId).padStart(6, '0');
}

// Helper: generate QR verification token (stored in DB)
async function generateAndStoreVerificationToken(userId) {
  const token = 'EB-VRF-' + crypto.randomBytes(12).toString('hex').toUpperCase();
  await pool.query(
    `UPDATE donor_profiles SET verification_token = $1, verification_token_created = CURRENT_TIMESTAMP WHERE user_id = $2`,
    [token, userId]
  );
  return token;
}

// Helper: get or create verification token
async function getOrCreateVerificationToken(userId) {
  const res = await pool.query(
    `SELECT verification_token FROM donor_profiles WHERE user_id = $1`,
    [userId]
  );
  if (res.rows.length && res.rows[0].verification_token) {
    return res.rows[0].verification_token;
  }
  return await generateAndStoreVerificationToken(userId);
}

// @route   GET /api/donor/id-card/:userId
// @desc    Get digital donor ID card data
// @access  Private (donor themselves, hospital, blood bank, admin)
router.get('/id-card/:userId', auth, async (req, res) => {
  try {
    const targetUserId = parseInt(req.params.userId);
    const requestingUserId = req.user.id;
    const requestingRoleId = req.user.roleId;

    // Authorization: users can only view their own, or hospital/blood bank/admin can view any
    if (targetUserId !== requestingUserId && ![1, 3, 5].includes(requestingRoleId)) {
      return res.status(403).json({ status: 'error', code: 403, message: 'Forbidden' });
    }

    // Get donor profile with user info
    const donorRes = await pool.query(
      `SELECT 
        u.user_id, u.full_name, u.email, u.mobile, u.blood_group, u.photo_url,
        u.date_of_birth, u.district, u.province, u.gender,
        u.last_donation_date, u.available_to_donate, u.created_at,
        dp.donor_profile_id, dp.total_donations, dp.next_eligible_date,
        dp.health_screening_status, dp.last_screening_date,
        dp.preferred_blood_bank_id, dp.preferred_donation_type
      FROM users u
      LEFT JOIN donor_profiles dp ON dp.user_id = u.user_id
      WHERE u.user_id = $1 AND u.role_id = 2`,
      [targetUserId]
    );

    if (!donorRes.rows.length) {
      return res.status(404).json({ status: 'error', code: 404, message: 'Donor not found' });
    }

    const donor = donorRes.rows[0];

    // Get preferred blood bank info if set
    let bloodBankInfo = null;
    if (donor.preferred_blood_bank_id) {
      const bbRes = await pool.query(
        'SELECT id, name, official_email, phone FROM blood_banks WHERE id = $1',
        [donor.preferred_blood_bank_id]
      );
      if (bbRes.rows.length) bloodBankInfo = bbRes.rows[0];
    }

    // Generate donor ID and get stored verification token
    const donorId = generateDonorId(donor.user_id);
    const verificationToken = await getOrCreateVerificationToken(donor.user_id);
    const qrData = JSON.stringify({
      v: 1,
      id: donorId,
      t: verificationToken,
      ts: Date.now()
    });
    const qrCodeUrl = await QRCode.toDataURL(qrData, { width: 200, margin: 2 });

    // Registration date
    const registrationDate = donor.created_at ? new Date(donor.created_at).toISOString().split('T')[0] : null;

    // Verification status
    const verificationStatus = donor.health_screening_status === 'CLEARED' ? 'VERIFIED' : 
                              donor.health_screening_status === 'PENDING' ? 'PENDING_VERIFICATION' : 'NOT_VERIFIED';

    res.json({
      status: 'success',
      code: 200,
      data: {
        donorId,
        fullName: donor.full_name,
        bloodGroup: donor.blood_group,
        photoUrl: donor.photo_url,
        qrCode: qrCodeUrl,
        qrData,
        registrationDate,
        verificationStatus,
        totalDonations: donor.total_donations || 0,
        lastDonationDate: donor.last_donation_date ? new Date(donor.last_donation_date).toISOString().split('T')[0] : null,
        nextEligibleDate: donor.next_eligible_date ? new Date(donor.next_eligible_date).toISOString().split('T')[0] : null,
        availableToDonate: !!donor.available_to_donate,
        healthScreeningStatus: donor.health_screening_status,
        lastScreeningDate: donor.last_screening_date ? new Date(donor.last_screening_date).toISOString().split('T')[0] : null,
        dateOfBirth: donor.date_of_birth ? new Date(donor.date_of_birth).toISOString().split('T')[0] : null,
        gender: donor.gender,
        district: donor.district,
        province: donor.province,
        email: donor.email,
        mobile: donor.mobile,
        preferredBloodBank: bloodBankInfo,
        preferredDonationType: donor.preferred_donation_type
      },
      message: 'Donor ID card retrieved successfully'
    });
  } catch (err) {
    console.error('Donor ID card error:', err);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// Sanitize text for pdf-lib StandardFonts (WinAnsi encoding) so null/undefined or non-Latin characters never crash PDF generation
function safePdfText(val, fallback = 'N/A') {
  if (val === null || val === undefined) return fallback;
  const str = String(val).trim();
  if (!str) return fallback;
  // Replace characters outside printable Latin-1 / common WinAnsi range with '?'
  return str.replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

// Allow Bearer header OR ?token= query parameter for browser PDF download links
function authHeaderOrQuery(req, res, next) {
  if (!req.headers.authorization && req.query && req.query.token) {
    req.headers.authorization = `Bearer ${String(req.query.token).trim()}`;
  }
  return auth(req, res, next);
}

// @route   GET /api/donor/id-card/:userId/download
// @desc    Download donor ID card as PDF
// @access  Private (donor themselves, hospital, blood bank, admin)
router.get('/id-card/:userId/download', authHeaderOrQuery, async (req, res) => {
  try {
    const targetUserId = parseInt(req.params.userId, 10);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Valid user ID required' });
    }
    const requestingUserId = req.user.id;
    const requestingRoleId = req.user.roleId;

    if (targetUserId !== requestingUserId && ![1, 3, 5].includes(requestingRoleId)) {
      return res.status(403).json({ status: 'error', code: 403, message: 'Forbidden' });
    }

    // Reuse the data fetching logic
    const donorRes = await pool.query(
      `SELECT 
        u.user_id, u.full_name, u.email, u.mobile, u.blood_group, u.photo_url,
        u.date_of_birth, u.district, u.province, u.gender,
        u.last_donation_date, u.available_to_donate, u.created_at,
        dp.total_donations, dp.next_eligible_date, dp.health_screening_status
      FROM users u
      LEFT JOIN donor_profiles dp ON dp.user_id = u.user_id
      WHERE u.user_id = $1 AND u.role_id = 2`,
      [targetUserId]
    );

    if (!donorRes.rows.length) {
      return res.status(404).json({ status: 'error', code: 404, message: 'Donor not found' });
    }

    const donor = donorRes.rows[0];
    const donorId = generateDonorId(donor.user_id);
    const verificationToken = await getOrCreateVerificationToken(donor.user_id);
    const qrData = JSON.stringify({ v: 1, id: donorId, t: verificationToken, ts: Date.now() });
    const qrCodeBuffer = await QRCode.toBuffer(qrData, { width: 300, margin: 2 });

    // Generate certificate-style Donor ID PDF
    const { PDFDocument, rgb, StandardFonts } = require('pdf-lib');
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([640, 420]);
    const { width, height } = page.getSize();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const serifBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
    const serifItalic = await pdfDoc.embedFont(StandardFonts.TimesRomanItalic);

    const crimson = rgb(0.62, 0.05, 0.10);
    const gold = rgb(0.82, 0.63, 0.16);
    const parchment = rgb(0.992, 0.984, 0.965);
    const darkInk = rgb(0.12, 0.12, 0.14);
    const mutedInk = rgb(0.42, 0.42, 0.46);

    // Parchment background & double certificate border (crimson outer + gold inner)
    page.drawRectangle({ x: 0, y: 0, width, height, color: parchment });
    page.drawRectangle({ x: 14, y: 14, width: width - 28, height: height - 28, borderColor: crimson, borderWidth: 3 });
    page.drawRectangle({ x: 22, y: 22, width: width - 44, height: height - 44, borderColor: gold, borderWidth: 1.2 });

    // Subtle gold corner ornaments
    const cornerSize = 10;
    [
      [22, height - 22 - cornerSize],
      [width - 22 - cornerSize, height - 22 - cornerSize],
      [22, 22],
      [width - 22 - cornerSize, 22],
    ].forEach(([cx, cy]) => {
      page.drawRectangle({ x: cx, y: cy, width: cornerSize, height: cornerSize, borderColor: gold, borderWidth: 1.2, color: parchment });
    });

    // Header banner with gold bottom trim
    page.drawRectangle({ x: 22, y: height - 92, width: width - 44, height: 70, color: crimson });
    page.drawRectangle({ x: 22, y: height - 94, width: width - 44, height: 2.2, color: gold });
    page.drawText('eBLOOD OFFICIAL DONOR CREDENTIAL', { x: 40, y: height - 52, size: 17, font: serifBold, color: rgb(1, 1, 1) });
    page.drawText('Certificate of Verified Blood Donor Identity  |  Connecting Donors. Saving Lives.', {
      x: 40, y: height - 72, size: 9.5, font: serifItalic, color: rgb(1, 0.92, 0.88),
    });

    // Official blood-group seal on right side of header
    page.drawCircle({ x: width - 68, y: height - 57, size: 24, color: rgb(1, 1, 1), borderColor: gold, borderWidth: 2 });
    const bgText = safePdfText(donor.blood_group, 'N/A');
    const bgWidth = fontBold.widthOfTextAtSize(bgText, 14);
    page.drawText(bgText, { x: width - 68 - bgWidth / 2, y: height - 62, size: 14, font: fontBold, color: crimson });

    // Hero Nameplate & Verification Status Pill
    page.drawText('THIS CREDENTIAL IS PROUDLY ISSUED TO', { x: 40, y: height - 120, size: 8, font: fontBold, color: gold });
    page.drawText(safePdfText(donor.full_name, 'Valued Donor').slice(0, 36), {
      x: 40, y: height - 144, size: 21, font: serifBold, color: darkInk,
    });

    const isVerified = donor.health_screening_status === 'CLEARED';
    const isPending = donor.health_screening_status === 'PENDING';
    const badgeLabel = isVerified ? 'VERIFIED DONOR' : isPending ? 'PENDING SCREENING' : 'REGISTERED DONOR';
    const badgeBg = isVerified ? rgb(0.08, 0.50, 0.24) : isPending ? rgb(0.76, 0.47, 0.05) : rgb(0.35, 0.38, 0.44);
    page.drawRectangle({ x: width - 170, y: height - 146, width: 130, height: 22, color: badgeBg });
    const badgeTextWidth = fontBold.widthOfTextAtSize(badgeLabel, 8.5);
    page.drawText(badgeLabel, { x: width - 105 - badgeTextWidth / 2, y: height - 138, size: 8.5, font: fontBold, color: rgb(1, 1, 1) });

    // Gold divider under nameplate
    page.drawRectangle({ x: 40, y: height - 158, width: width - 80, height: 1, color: gold });

    // Left Column: QR Verification Frame
    page.drawRectangle({ x: 40, y: 78, width: 120, height: 162, color: rgb(1, 1, 1), borderColor: gold, borderWidth: 1.2 });
    const qrImage = await pdfDoc.embedPng(qrCodeBuffer);
    page.drawImage(qrImage, { x: 52, y: 128, width: 96, height: 96 });
    page.drawText('SCAN TO VERIFY', { x: 64, y: 112, size: 7.5, font: fontBold, color: crimson });
    page.drawText(donorId, { x: 60, y: 96, size: 8.5, font: fontBold, color: darkInk });
    page.drawText(verificationToken.slice(0, 14), { x: 56, y: 84, size: 7, font, color: mutedInk });

    // Right Area: Structured 2-column Details Panel
    const labelStyle = { size: 7.8, font: fontBold, color: mutedInk };
    const valueStyle = { size: 10.5, font: fontBold, color: darkInk };

    const leftFields = [
      ['DONOR ID', donorId],
      ['BLOOD GROUP', bgText],
      ['TOTAL DONATIONS', String(donor.total_donations || 0)],
      ['AVAILABLE TO DONATE', donor.available_to_donate ? 'Yes (Active)' : 'No'],
      ['DISTRICT / PROVINCE', safePdfText(donor.district ? `${donor.district}${donor.province ? `, ${donor.province}` : ''}` : donor.province)],
    ];

    const rightFields = [
      ['REGISTRATION DATE', donor.created_at ? new Date(donor.created_at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : 'N/A'],
      ['LAST DONATION', donor.last_donation_date ? new Date(donor.last_donation_date).toLocaleDateString('en-US') : 'Never'],
      ['NEXT ELIGIBLE DATE', donor.next_eligible_date ? new Date(donor.next_eligible_date).toLocaleDateString('en-US') : 'Eligible / N/A'],
      ['MOBILE', safePdfText(donor.mobile)],
      ['EMAIL', safePdfText(donor.email)],
    ];

    leftFields.forEach(([label, value], idx) => {
      const rowY = height - 182 - idx * 33;
      page.drawText(label, { x: 182, y: rowY, ...labelStyle });
      page.drawText(safePdfText(value).slice(0, 28), { x: 182, y: rowY - 13, ...valueStyle });
    });

    rightFields.forEach(([label, value], idx) => {
      const rowY = height - 182 - idx * 33;
      page.drawText(label, { x: 398, y: rowY, ...labelStyle });
      page.drawText(safePdfText(value).slice(0, 28), { x: 398, y: rowY - 13, ...valueStyle });
    });

    // Official Certificate Footer & Signatory Line
    page.drawRectangle({ x: 40, y: 62, width: width - 80, height: 0.75, color: rgb(0.85, 0.80, 0.72) });
    page.drawText('eBlood National Blood Registry', { x: 40, y: 45, size: 9, font: serifBold, color: crimson });
    page.drawText('Authorized Digital Identification Certificate', { x: 40, y: 33, size: 7.5, font: serifItalic, color: mutedInk });
    page.drawText(`Issued: ${new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}`, {
      x: width - 165, y: 45, size: 8.5, font: fontBold, color: darkInk,
    });
    page.drawText(`Verify ID: ${donorId}`, { x: width - 165, y: 33, size: 7.5, font, color: mutedInk });

    const pdfBytes = await pdfDoc.save();

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${donorId}.pdf"`);
    res.setHeader('Content-Length', pdfBytes.length);
    res.send(Buffer.from(pdfBytes));
  } catch (err) {
    console.error('Donor ID card download error:', err);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error generating donor ID PDF' });
  }
});

// @route   GET /api/donor/verify/:donorId
// @desc    Public verification of donor ID (no auth required)
// @access  Public
router.get('/verify/:donorId', async (req, res) => {
  try {
    const { donorId } = req.params;
    const { token } = req.query; // Optional token from QR code
    
    // Extract userId from donorId format: EB-DNR-XXXXXX
    const match = donorId.match(/^EB-DNR-(\d+)$/);
    if (!match) {
      return res.status(400).json({ 
        success: false, 
        message: 'Invalid donor ID format', 
        data: null 
      });
    }
    const userId = parseInt(match[1]);

    const donorRes = await pool.query(
      `SELECT 
        u.full_name, u.blood_group, u.created_at, u.is_active, u.suspended_at, u.suspension_reason,
        dp.total_donations, dp.health_screening_status, dp.verification_token
       FROM users u
       LEFT JOIN donor_profiles dp ON dp.user_id = u.user_id
       WHERE u.user_id = $1 AND u.role_id = 2`,
      [userId]
    );

    if (!donorRes.rows.length) {
      return res.status(404).json({ 
        success: false, 
        message: 'Donor not found', 
        data: null 
      });
    }

    const donor = donorRes.rows[0];
    
    // Check if user is suspended
    if (!donor.is_active) {
      return res.status(403).json({ 
        success: false, 
        message: 'Donor account is suspended', 
        data: {
          donorId,
          status: 'SUSPENDED',
          suspensionReason: donor.suspension_reason,
          suspendedAt: donor.suspended_at ? new Date(donor.suspended_at).toISOString() : null
        }
      });
    }

    // Verify token if provided (from QR code scan)
    let tokenVerified = false;
    if (token && donor.verification_token) {
      tokenVerified = (token === donor.verification_token);
    }

    // Determine verification status
    let verificationStatus = 'NOT_VERIFIED';
    if (donor.health_screening_status === 'CLEARED') {
      verificationStatus = 'VERIFIED';
    } else if (donor.health_screening_status === 'PENDING') {
      verificationStatus = 'PENDING_VERIFICATION';
    }

    // If token provided but doesn't match
    if (token && donor.verification_token && !tokenVerified) {
      return res.status(400).json({ 
        success: false, 
        message: 'Invalid verification token', 
        data: {
          donorId,
          status: 'TOKEN_MISMATCH'
        }
      });
    }

    res.json({
      success: true,
      message: tokenVerified ? 'Donor verified successfully with token' : 'Donor verified successfully',
      data: {
        donorId,
        name: donor.full_name,
        bloodGroup: donor.blood_group,
        status: verificationStatus,
        tokenVerified,
        totalDonations: donor.total_donations || 0,
        verifiedBy: 'eBlood Platform',
        verifiedAt: new Date().toISOString()
      }
    });
  } catch (err) {
    console.error('Donor verification error:', err);
    res.status(500).json({ 
      success: false, 
      message: 'Server error', 
      data: null 
    });
  }
});

// @route   GET /api/donor/eligibility/:userId
// @desc    Get donor eligibility countdown and status
// @access  Private (donor themselves, hospital, blood bank, admin)
router.get('/eligibility/:userId', auth, async (req, res) => {
  try {
    const targetUserId = parseInt(req.params.userId);
    const requestingUserId = req.user.id;
    const requestingRoleId = req.user.roleId;

    // Authorization
    if (targetUserId !== requestingUserId && ![1, 3, 5].includes(requestingRoleId)) {
      return res.status(403).json({ status: 'error', code: 403, message: 'Forbidden' });
    }

    const DONATION_INTERVAL_DAYS = parseInt(process.env.DONATION_INTERVAL_DAYS) || 90;

    const donorRes = await pool.query(
      `SELECT 
        u.user_id, u.full_name, u.blood_group, u.last_donation_date, u.available_to_donate,
        u.date_of_birth, u.gender,
        dp.total_donations, dp.next_eligible_date, dp.last_screening_date,
        dp.health_screening_status, dp.deferral_reason, dp.deferral_until
      FROM users u
      LEFT JOIN donor_profiles dp ON dp.user_id = u.user_id
      WHERE u.user_id = $1 AND u.role_id = 2`,
      [targetUserId]
    );

    if (!donorRes.rows.length) {
      return res.status(404).json({ status: 'error', code: 404, message: 'Donor not found' });
    }

    const donor = donorRes.rows[0];
    const now = new Date();
    const lastDonation = donor.last_donation_date ? new Date(donor.last_donation_date) : null;
    const nextEligible = donor.next_eligible_date ? new Date(donor.next_eligible_date) : 
                         (lastDonation ? new Date(lastDonation.getTime() + DONATION_INTERVAL_DAYS * 24 * 60 * 60 * 1000) : null);
    
    let daysUntilEligible = null;
    let isEligible = false;
    let eligibilityStatus = 'NOT_ELIGIBLE';
    let message = '';

    if (!lastDonation) {
      isEligible = true;
      eligibilityStatus = 'ELIGIBLE';
      message = 'You have never donated before. You are eligible to donate!';
    } else if (donor.health_screening_status === 'DEFERRED' && donor.deferral_until && new Date(donor.deferral_until) > now) {
      isEligible = false;
      eligibilityStatus = 'DEFERRED';
      daysUntilEligible = Math.ceil((new Date(donor.deferral_until) - now) / (1000 * 60 * 60 * 24));
      message = `You are temporarily deferred: ${donor.deferral_reason || 'Medical reasons'}. Eligible after ${daysUntilEligible} days.`;
    } else if (nextEligible && nextEligible > now) {
      isEligible = false;
      eligibilityStatus = 'WAITING';
      daysUntilEligible = Math.ceil((nextEligible - now) / (1000 * 60 * 60 * 24));
      message = `You can donate again in ${daysUntilEligible} days (${DONATION_INTERVAL_DAYS} days after your last donation).`;
    } else {
      isEligible = true;
      eligibilityStatus = 'ELIGIBLE';
      message = 'You are eligible to donate!';
    }

    // Check age eligibility (18-65 years)
    let ageEligible = true;
    let ageMessage = '';
    if (donor.date_of_birth) {
      const dob = new Date(donor.date_of_birth);
      const age = now.getFullYear() - dob.getFullYear() - 
                  (now.getMonth() < dob.getMonth() || (now.getMonth() === dob.getMonth() && now.getDate() < dob.getDate()) ? 1 : 0);
      if (age < 18) {
        ageEligible = false;
        ageMessage = `You must be at least 18 years old to donate. Current age: ${age}.`;
      } else if (age > 65) {
        ageEligible = false;
        ageMessage = `Donors over 65 require special medical clearance. Current age: ${age}.`;
      }
    }

    // Check weight eligibility (minimum 50kg) - would need weight from profile
    // This is a placeholder - in reality you'd check donor_profiles.weight_kg

    // Medical guidelines explanation
    const guidelines = [
      'Minimum age: 18 years',
      'Maximum age: 65 years (65+ requires medical clearance)',
      'Minimum weight: 50 kg (110 lbs)',
      'Minimum hemoglobin: 12.5 g/dL (female), 13.0 g/dL (male)',
      `Minimum interval between donations: ${DONATION_INTERVAL_DAYS} days`,
      'No active infections, fever, or illness in past 7 days',
      'No major surgery in past 6 months',
      'No tattoos/piercings in past 6 months',
      'Not pregnant or breastfeeding',
      'No high-risk behaviors (IV drug use, unprotected sex with multiple partners)'
    ];

    res.json({
      status: 'success',
      code: 200,
      data: {
        donorId: 'EB-DNR-' + String(donor.user_id).padStart(6, '0'),
        fullName: donor.full_name,
        bloodGroup: donor.blood_group,
        isEligible: isEligible && ageEligible,
        eligibilityStatus,
        daysUntilEligible,
        lastDonationDate: lastDonation ? lastDonation.toISOString().split('T')[0] : null,
        nextEligibleDate: nextEligible ? nextEligible.toISOString().split('T')[0] : null,
        donationIntervalDays: DONATION_INTERVAL_DAYS,
        totalDonations: donor.total_donations || 0,
        availableToDonate: !!donor.available_to_donate,
        healthScreeningStatus: donor.health_screening_status,
        lastScreeningDate: donor.last_screening_date ? new Date(donor.last_screening_date).toISOString().split('T')[0] : null,
        deferralReason: donor.deferral_reason,
        deferralUntil: donor.deferral_until ? new Date(donor.deferral_until).toISOString().split('T')[0] : null,
        ageEligible,
        ageMessage,
        message,
        guidelines,
        disclaimer: 'This is an automated eligibility check based on donation records. Final medical eligibility must be determined by qualified blood bank personnel at the time of donation.'
      },
      message: 'Eligibility status retrieved successfully'
    });
  } catch (err) {
    console.error('Donor eligibility error:', err);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

module.exports = router;