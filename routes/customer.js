const express = require('express');
const router = express.Router();
const pool = require('../Database/pg.js').getPool();
const User = require('../Models/users');
const { auth, checkRole } = require('../Middleware/auth');
const { body, validationResult } = require('express-validator');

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

const DONATION_INTERVAL_DAYS = parseInt(process.env.DONATION_INTERVAL_DAYS) || 90;

const iso = (d) => (d ? new Date(d).toISOString() : null);
const addDays = (date, days) => {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
};

async function buildDonationLabReportPdf({
  donationId,
  donorName,
  bloodGroup,
  component,
  units,
  donationDate,
  facilityName,
  summary,
  abnormal,
  verifiedBy,
  verifiedAt,
  certificateId,
}) {
  const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
  const document = await PDFDocument.create();
  const page = document.addPage([612, 792]);
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.08, 0.13, 0.22);
  const muted = rgb(0.36, 0.42, 0.51);
  const red = rgb(0.72, 0.03, 0.09);
  const pale = rgb(0.97, 0.97, 0.98);
  const alert = abnormal ? rgb(1, 0.94, 0.92) : rgb(0.91, 0.97, 0.93);
  const dateLabel = (value) => value
    ? new Date(value).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
    : 'Not recorded';
  const drawWrapped = (text, x, y, maxWidth, size, font, lineHeight) => {
    const words = String(text || '').split(/\s+/);
    let line = '';
    let cursor = y;
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(candidate, size) > maxWidth) {
        page.drawText(line, { x, y: cursor, size, font, color: ink });
        cursor -= lineHeight;
        line = word;
      } else {
        line = candidate;
      }
    }
    if (line) page.drawText(line, { x, y: cursor, size, font, color: ink });
    return cursor - lineHeight;
  };

  page.drawRectangle({ x: 0, y: 0, width: 612, height: 792, color: rgb(1, 1, 1) });
  page.drawRectangle({ x: 0, y: 724, width: 612, height: 68, color: red });
  page.drawText('eBlood', { x: 42, y: 755, size: 22, font: bold, color: rgb(1, 1, 1) });
  page.drawText('DONATION LABORATORY REPORT', {
    x: 42, y: 738, size: 10, font: bold, color: rgb(1, 0.88, 0.72),
  });
  page.drawText(`Report #${donationId}`, { x: 450, y: 755, size: 11, font: bold, color: rgb(1, 1, 1) });
  page.drawText(`Generated ${dateLabel(verifiedAt)}`, { x: 420, y: 738, size: 8, font: regular, color: rgb(1, 1, 1) });

  page.drawText('Donor and collection details', { x: 42, y: 690, size: 14, font: bold, color: ink });
  page.drawRectangle({ x: 36, y: 574, width: 540, height: 96, color: pale });
  const details = [
    ['DONOR', donorName || 'Donor'],
    ['BLOOD GROUP', bloodGroup || 'Not recorded'],
    ['COMPONENT', component || 'Whole Blood'],
    ['UNITS', String(units || 1)],
    ['COLLECTION DATE', dateLabel(donationDate)],
    ['FACILITY', facilityName || 'eBlood Partner Facility'],
  ];
  details.forEach(([label, value], index) => {
    const column = index % 2;
    const row = Math.floor(index / 2);
    const x = 52 + column * 260;
    const y = 646 - row * 32;
    page.drawText(label, { x, y, size: 7.5, font: bold, color: muted });
    page.drawText(String(value).slice(0, 48), { x, y: y - 13, size: 10, font: regular, color: ink });
  });

  page.drawText('Laboratory result', { x: 42, y: 544, size: 14, font: bold, color: ink });
  page.drawRectangle({ x: 36, y: 488, width: 540, height: 40, color: alert });
  page.drawText(abnormal ? 'REVIEW REQUIRED' : 'RESULT RECORDED', {
    x: 52, y: 503, size: 10, font: bold, color: abnormal ? red : rgb(0.08, 0.42, 0.23),
  });
  page.drawText(abnormal ? 'Contact the issuing facility for follow-up.' : 'Staff reported no abnormal flag.', {
    x: 200, y: 503, size: 9, font: regular, color: ink,
  });
  page.drawText('Staff summary', { x: 42, y: 466, size: 9, font: bold, color: muted });
  const summaryBottom = drawWrapped(summary || 'No summary provided.', 42, 445, 520, 11, regular, 17);

  const metadataY = Math.min(summaryBottom - 20, 365);
  page.drawLine({
    start: { x: 42, y: metadataY + 16 },
    end: { x: 570, y: metadataY + 16 },
    thickness: 1,
    color: pale,
  });
  page.drawText(`Verified by: ${verifiedBy || 'Authorized facility staff'}`, {
    x: 42, y: metadataY, size: 9, font: regular, color: muted,
  });
  page.drawText(`Verified: ${dateLabel(verifiedAt)}`, {
    x: 42, y: metadataY - 16, size: 9, font: regular, color: muted,
  });
  page.drawText(`Certificate: ${certificateId || 'Issuance pending'}`, {
    x: 42, y: metadataY - 32, size: 9, font: bold, color: ink,
  });

  page.drawRectangle({ x: 36, y: 72, width: 540, height: 74, color: pale });
  page.drawText('IMPORTANT', { x: 52, y: 124, size: 8, font: bold, color: red });
  drawWrapped(
    'This report records information entered by authorized facility staff. It is not an independent diagnosis or a substitute for clinical advice. Contact the issuing facility if you have questions about these results.',
    52, 107, 505, 8.5, regular, 12,
  );
  page.drawText('eBlood • Verified donation record', {
    x: 42, y: 42, size: 8, font: regular, color: muted,
  });
  return Buffer.from(await document.save());
}

// Helper: completed (verified) donation count for a user
async function donationStats(userId) {
  const r = await pool.query(
    `SELECT COUNT(*)::int AS total,
            MAX(donation_date) AS last_date
     FROM donation_records
     WHERE donor_user_id = $1 AND status = 'COMPLETED'`,
    [userId]
  );
  const total = r.rows[0].total || 0;
  const lastDate = r.rows[0].last_date;
  const nextEligible = lastDate ? addDays(lastDate, DONATION_INTERVAL_DAYS) : null;
  return { total, lastDate: iso(lastDate), nextEligible: iso(nextEligible), intervalDays: DONATION_INTERVAL_DAYS };
}

// @route GET /api/customer/me
router.get('/customer/me', auth, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT user_id, full_name, email, blood_group, available_to_donate,
              last_donation_date, date_of_birth, gender, mobile, photo_url, district
       FROM users WHERE user_id = $1`,
      [req.user.id]
    );
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'User not found' });
    const u = r.rows[0];
    const stats = await donationStats(req.user.id);
    const lastDonation = u.last_donation_date || stats.lastDate;
    const nextEligible = lastDonation ? addDays(lastDonation, DONATION_INTERVAL_DAYS) : null;
    res.json({
      status: 'success',
      code: 200,
      data: {
        userId: u.user_id,
        fullName: u.full_name,
        email: u.email,
        bloodGroup: u.blood_group,
        availableToDonate: !!u.available_to_donate,
        gender: u.gender,
        mobile: u.mobile,
        photoUrl: u.photo_url,
        district: u.district,
        dateOfBirth: iso(u.date_of_birth),
        totalDonations: stats.total,
        lastDonationDate: iso(lastDonation),
        nextEligibleDate: iso(nextEligible),
      },
      message: 'Profile retrieved',
    });
  } catch (e) {
    console.error('customer/me error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route PATCH /api/customer/availability
router.patch('/customer/availability', auth, async (req, res) => {
  try {
    const { available } = req.body || {};
    if (typeof available !== 'boolean') {
      return res.status(400).json({ status: 'error', code: 400, message: 'available (boolean) required' });
    }
    await pool.query('UPDATE users SET available_to_donate = $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2',
      [available ? 1 : 0, req.user.id]);
    res.json({ status: 'success', code: 200, data: { availableToDonate: available }, message: 'Availability updated' });
  } catch (e) {
    console.error('availability error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

router.patch('/customer/location', auth, async (req, res) => {
  try {
    const { latitude, longitude, district, address } = req.body || {};
    if (latitude !== undefined && (!Number.isFinite(Number(latitude)) || Number(latitude) < -90 || Number(latitude) > 90)) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Valid latitude required' });
    }
    if (longitude !== undefined && (!Number.isFinite(Number(longitude)) || Number(longitude) < -180 || Number(longitude) > 180)) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Valid longitude required' });
    }
    await pool.query(
      `UPDATE users SET gps_lat = $1, gps_lng = $2,
              district = COALESCE($3, district), address = COALESCE($4, address),
              updated_at = CURRENT_TIMESTAMP
       WHERE user_id = $5`,
      [
        latitude !== undefined ? Number(latitude) : null,
        longitude !== undefined ? Number(longitude) : null,
        district || null,
        address || null,
        req.user.id,
      ]
    );
    res.json({
      status: 'success',
      code: 200,
      data: { latitude, longitude, district, address },
      message: 'Location updated',
    });
  } catch (e) {
    console.error('customer/location error:', e);
    res.status(500).json({
      status: 'error',
      code: 500,
      message: 'Unable to update location',
      detail: e.detail || e.message,
    });
  }
});

// @route PATCH /api/customer/profile-details
// @desc    Update donor profile details (name, DOB, blood group, gender, address, etc.)
// @access  Private (Customer)
router.patch(
  '/customer/profile-details',
  [
    auth,
    body('fullName').optional().trim().notEmpty().withMessage('Full name cannot be empty'),
    body('dateOfBirth').optional().isISO8601().toDate().withMessage('Valid date of birth required'),
    body('bloodGroup').optional().isIn(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).withMessage('Valid blood group required'),
    body('gender').optional().isIn(['MALE', 'FEMALE', 'OTHER']).withMessage('Gender must be MALE, FEMALE, or OTHER'),
    body('mobile').optional().matches(/^\d{10}$/).withMessage('Phone must be 10 digits'),
    body('province').optional().notEmpty().withMessage('Province cannot be empty'),
    body('district').optional().notEmpty().withMessage('District cannot be empty'),
    body('municipality').optional().notEmpty().withMessage('Municipality cannot be empty'),
    body('ward').optional().notEmpty().withMessage('Ward cannot be empty'),
    body('address').optional().notEmpty().withMessage('Address cannot be empty'),
    body('availableToDonate').optional().isBoolean(),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        fullName, dateOfBirth, bloodGroup, gender, mobile,
        province, district, municipality, ward, address, availableToDonate
      } = req.body;

      const updateData = {};
      if (fullName !== undefined) updateData.full_name = fullName;
      if (dateOfBirth !== undefined) updateData.date_of_birth = dateOfBirth;
      if (bloodGroup !== undefined) updateData.blood_group = bloodGroup;
      if (gender !== undefined) updateData.gender = gender;
      if (mobile !== undefined) updateData.mobile = mobile;
      if (province !== undefined) updateData.province = province;
      if (district !== undefined) updateData.district = district;
      if (municipality !== undefined) updateData.municipality = municipality;
      if (ward !== undefined) updateData.ward = ward;
      if (address !== undefined) updateData.address = address;
      if (availableToDonate !== undefined) updateData.available_to_donate = availableToDonate ? 1 : 0;

      const updatedUser = await User.updateProfile(req.user.id, updateData);

      if (!updatedUser) {
        return res.status(404).json({ status: 'error', code: 404, message: 'User not found' });
      }

      res.json({
        status: 'success',
        code: 200,
        data: {
          userId: updatedUser.user_id,
          fullName: updatedUser.full_name,
          email: updatedUser.email,
          mobile: updatedUser.mobile,
          bloodGroup: updatedUser.blood_group,
          gender: updatedUser.gender,
          province: updatedUser.province,
          district: updatedUser.district,
          municipality: updatedUser.municipality,
          ward: updatedUser.ward,
          address: updatedUser.address,
          dateOfBirth: iso(updatedUser.date_of_birth),
          availableToDonate: !!updatedUser.available_to_donate,
          photoUrl: updatedUser.photo_url,
        },
        message: 'Profile details updated successfully'
      });
    } catch (e) {
      console.error('profile details error:', e.message);
      res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
    }
  }
);

// @route PATCH /api/customer/profile-pic
// @desc    Upload/update profile picture (base64 data URL)
// @access  Private (Customer)
router.patch(
  '/customer/profile-pic',
  [
    body('photoUrl').notEmpty().withMessage('Photo URL (base64 data URL) is required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { photoUrl } = req.body;

      // Validate base64 data URL format
      if (!/^data:image\/(png|jpeg|jpg|gif|webp);base64,/.test(photoUrl)) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Invalid photo format. Must be a base64 data URL (image/png, image/jpeg, image/gif, image/webp)'
        });
      }

      // Limit image size to ~2MB base64
      if (photoUrl.length > 3000000) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Image too large. Maximum 2MB.'
        });
      }

      await pool.query(
        'UPDATE users SET photo_url = $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2',
        [photoUrl, req.user.id]
      );

      const user = await User.findById(req.user.id);

      if (!user) {
        return res.status(404).json({ status: 'error', code: 404, message: 'User not found' });
      }

      res.json({
        status: 'success',
        code: 200,
        data: { photoUrl: user.photo_url },
        message: 'Profile picture updated successfully'
      });
    } catch (e) {
      console.error('profile pic error:', e.message);
      res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
    }
  }
);

// @route GET /api/camps
router.get('/camps', auth, async (req, res) => {
  try {
     const r = await pool.query(
      `SELECT e.camp_id as id, e.camp_date as date, e.title, e.organizer_id as organizer, e.venue, e.start_time, e.end_time,
              e.contact_phone, e.GPS, e.status, e.category, e.description,
              cr.user_id IS NOT NULL AS is_joined
       FROM donation_camps e
       LEFT JOIN camp_registrations cr ON COALESCE(cr.camp_id, cr.event_id) = e.camp_id AND cr.user_id = $1
       WHERE e.camp_date >= CURRENT_TIMESTAMP
       ORDER BY e.camp_date ASC LIMIT 100`,
      [req.user.id]
    );
    res.json({ status: 'success', code: 200, data: r.rows.map((e) => ({ ...e, date: iso(e.date) })), message: 'Camps retrieved' });
  } catch (e) {
    console.error('camps error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route POST /api/camps  (HOSPITAL/NGO/ADMIN)
router.post('/camps', auth, checkRole(['HOSPITAL', 'NGO', 'ORGANIZATION', 'ADMIN']), async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.title || !b.date) return res.status(400).json({ status: 'error', code: 400, message: 'title and date required' });
    if (req.user.roleId === 4) {
      const n = await pool.query('SELECT status FROM ngos WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [req.user.id]);
      const status = n.rows[0] ? n.rows[0].status : 'UNVERIFIED';
      if (status !== 'VERIFIED') return res.status(403).json({ status: 'error', code: 403, message: 'NGO must be verified to publish camps' });
    }
    if (req.user.roleId === 6) {
      const o = await pool.query('SELECT status FROM org_accounts WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [req.user.id]);
      const status = o.rows[0] ? o.rows[0].status : 'UNVERIFIED';
      if (status !== 'VERIFIED') return res.status(403).json({ status: 'error', code: 403, message: 'Organization must be verified to publish camps' });
    }
    const r = await pool.query(
      `INSERT INTO donation_camps (title, description, category, camp_date, start_time, end_time, venue, address,
         province, district, municipality, ward, GPS, contact_person, contact_phone, organizer, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'PUBLISHED')
       RETURNING *`,
      [b.title, b.description || null, b.category || 'CAMP', b.date, b.start_time || null, b.end_time || null,
       b.venue || null, b.address || null, b.province || null, b.district || null, b.municipality || null,
       b.ward || 0, b.GPS || null, b.contact_person || null, b.contact_phone || null, b.organizer || null]
    );
    res.status(201).json({ status: 'success', code: 201, data: r.rows[0], message: 'Camp created' });
  } catch (e) {
    console.error('camp create error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route POST /api/camps/:id/join
router.post('/camps/:id/join', auth, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ status: 'error', code: 400, message: 'Invalid id' });
    const ev = await pool.query('SELECT camp_id as id, camp_date as date, title, organizer, venue, start_time, end_time, contact_phone, GPS FROM donation_camps WHERE camp_id = $1', [id]);
    if (!ev.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Camp not found' });
    if (new Date(ev.rows[0].date) < new Date()) return res.status(400).json({ status: 'error', code: 400, message: 'Cannot join a past camp' });
    const ins = await pool.query(
      `INSERT INTO camp_registrations (camp_id, event_id, user_id) VALUES ($1,$1,$2)
       ON CONFLICT (camp_id, user_id) DO NOTHING RETURNING registration_id`,
      [id, req.user.id]
    );
    if (!ins.rows.length) return res.status(409).json({ status: 'error', code: 409, message: 'Already joined' });
    const eventEmails = require('../services/eventEmails');
    const u = await pool.query('SELECT user_id, full_name, email FROM users WHERE user_id=$1', [req.user.id]);
    const qr = 'EVT' + id + '-' + req.user.id;
    await eventEmails.send('EVENT_CONFIRMED', { ...ev.rows[0], organizer: ev.rows[0].organizer, contact_phone: ev.rows[0].contact_phone, GPS: ev.rows[0].GPS }, u.rows[0], { qr });
    await eventEmails.scheduleReminders(ev.rows[0], u.rows[0]);
    res.status(201).json({ status: 'success', code: 201, data: { eventId: id, title: ev.rows[0].title, date: iso(ev.rows[0].date), qr }, message: 'Joined camp' });
  } catch (e) {
    console.error('camp join error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route DELETE /api/camps/:id/join
router.delete('/camps/:id/join', auth, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ status: 'error', code: 400, message: 'Invalid id' });
    const r = await pool.query('DELETE FROM camp_registrations WHERE camp_id = $1 AND user_id = $2 RETURNING registration_id', [id, req.user.id]);
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not joined' });
    const eventEmails = require('../services/eventEmails');
    const u = await pool.query('SELECT user_id, full_name, email FROM users WHERE user_id=$1', [req.user.id]);
    const ev = await pool.query('SELECT camp_id as id, camp_date as date, title, organizer, venue, start_time, end_time, contact_phone, GPS FROM donation_camps WHERE camp_id=$1', [id]);
    if (ev.rows[0]) await eventEmails.send('REGISTRATION_CANCELLED', ev.rows[0], u.rows[0]);
    await eventEmails.cancelReminders(id, req.user.id);
    res.json({ status: 'success', code: 200, data: { eventId: id }, message: 'Left camp' });
  } catch (e) {
    console.error('camp leave error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route GET /api/donations  (history of current user)
router.get('/donations', auth, async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    const offset = parseInt(req.query.offset) || 0;
    const status = req.query.status;
    const columnResult = await pool.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'donation_records'`
    );
    const columns = new Set(columnResult.rows.map((row) => row.column_name));
    const unitsColumn = columns.has('units') ? 'units' : 'units_donated';
    const dateColumn = columns.has('donation_date') ? 'donation_date' : 'collection_date';
    const hospitalJoin = columns.has('hospital_org_id')
      ? 'LEFT JOIN hospitals h ON h.id = dr.hospital_org_id'
      : '';
    
    let whereClause = 'WHERE dr.donor_user_id = $1';
    const params = [req.user.id];
    let paramCount = 1;
    
    if (status) {
      paramCount++;
      whereClause += ` AND dr.status = $${paramCount}`;
      params.push(status);
    }
    
    paramCount++;
    params.push(limit);
    paramCount++;
    params.push(offset);
    
    const r = await pool.query(
      `SELECT
         dr.donation_id, dr.request_id,
         ${columns.has('hospital_org_id') ? 'dr.hospital_org_id' : 'NULL'} AS hospital_org_id,
         dr.blood_group, dr.component, COALESCE(dr.${unitsColumn}, 1) AS units,
         dr.${dateColumn} AS donation_date, dr.status, dr.result_summary,
         dr.result_abnormal, dr.report_base64, dr.verified_by, dr.verified_at,
         ${columns.has('notes') ? 'dr.notes' : 'NULL'} AS notes,
         ${columns.has('hospital_org_id') ? 'h.name' : 'NULL'} AS hospital_name,
         ${columns.has('hospital_org_id') ? 'h.type' : 'NULL'} AS hospital_type,
         c.certificate_id, c.verification_code,
         c.issued_at AS certificate_issued_at, c.revoked AS certificate_revoked
       FROM donation_records dr
       ${hospitalJoin}
       LEFT JOIN certificates c
         ON (c.donation_record_id = dr.donation_id
             OR (c.donation_record_id IS NULL AND c.donation_id = dr.donation_id))
        AND c.donor_id = dr.donor_user_id
       ${whereClause}
       ORDER BY dr.${dateColumn} DESC
       LIMIT $${paramCount - 1} OFFSET $${paramCount}`,
      params
    );
    
    // Get total count
    const countRes = await pool.query(
      `SELECT COUNT(*)::int as total FROM donation_records dr ${whereClause}`,
      [req.user.id]
    );
    
    const donations = r.rows.map(d => ({
      donationId: d.donation_id,
      requestId: d.request_id,
      hospitalOrgId: d.hospital_org_id,
      hospitalName: d.hospital_name,
      hospitalType: d.hospital_type,
      bloodGroup: d.blood_group,
      component: d.component,
      units: d.units,
      donationDate: iso(d.donation_date),
      status: d.status,
      resultSummary: d.result_summary,
      resultAbnormal: !!d.result_abnormal,
      hasReport: !!d.report_base64,
      reportPath: d.report_base64 ? `/donations/${d.donation_id}/report` : null,
      verifiedBy: d.verified_by,
      verifiedAt: iso(d.verified_at),
      notes: d.notes,
      certificate: d.certificate_id ? {
        certificateId: d.certificate_id,
        verificationCode: d.verification_code,
        issuedAt: iso(d.certificate_issued_at),
        revoked: !!d.certificate_revoked,
        downloadUrl: d.certificate_revoked ? null : `${process.env.BACKEND_PUBLIC_URL || 'https://backend-9x7p.onrender.com'}/api/certificates/${d.certificate_id}/download`,
        verifyUrl: `${process.env.BACKEND_PUBLIC_URL || 'https://backend-9x7p.onrender.com'}/api/certificates/verify/${d.verification_code}`
      } : null
    }));
    
    // Group by year for timeline
    const timeline = {};
    donations.forEach(d => {
      const year = d.donationDate ? d.donationDate.split('-')[0] : 'Unknown';
      if (!timeline[year]) timeline[year] = [];
      timeline[year].push(d);
    });
    
    res.json({ 
      status: 'success', code: 200, 
      data: { 
        donations, 
        timeline: Object.entries(timeline).map(([year, items]) => ({ year: parseInt(year), donations: items })).sort((a, b) => b.year - a.year),
        total: parseInt(countRes.rows[0].total),
        limit, offset
      }, 
      message: 'Donation history retrieved' 
    });
  } catch (e) {
    console.error('donations list error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

router.get('/donations/:id/report', auth, async (req, res) => {
  try {
    const donationId = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(donationId)) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Invalid donation id' });
    }
    const result = await pool.query(
      'SELECT donor_user_id, report_base64 FROM donation_records WHERE donation_id = $1',
      [donationId]
    );
    if (!result.rows.length) {
      return res.status(404).json({ status: 'error', code: 404, message: 'Donation not found' });
    }
    const isStaff = ['HOSPITAL', 'BLOOD_BANK', 'ADMIN'].includes(req.user.role);
    if (result.rows[0].donor_user_id !== req.user.id && !isStaff) {
      return res.status(403).json({ status: 'error', code: 403, message: 'Forbidden' });
    }
    if (!result.rows[0].report_base64) {
      return res.status(404).json({ status: 'error', code: 404, message: 'Lab report is not available yet' });
    }
    res.json({
      status: 'success',
      code: 200,
      data: { reportBase64: result.rows[0].report_base64 },
      message: 'Lab report retrieved',
    });
  } catch (e) {
    console.error('donation report error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

router.get(
  '/donations/manage',
  auth,
  checkRole(['HOSPITAL', 'BLOOD_BANK', 'ADMIN']),
  async (req, res) => {
    try {
      const r = await pool.query(
        `SELECT dr.*, u.full_name AS donor_name, u.blood_group AS donor_blood_group,
                h.name AS hospital_name
         FROM donation_records dr
         LEFT JOIN users u ON u.user_id = dr.donor_user_id
         LEFT JOIN hospitals h ON h.id = dr.hospital_org_id
         ORDER BY dr.donation_date DESC
         LIMIT 200`
      );
      res.json({
        status: 'success',
        code: 200,
        data: { donations: r.rows },
        message: 'Staff donations retrieved',
      });
    } catch (e) {
      console.error('staff donations error:', e);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Unable to retrieve staff donations',
        detail: e.detail || e.message,
      });
    }
  }
);

// @route POST /api/donations  (create offer / schedule)
router.post('/donations', auth, async (req, res) => {
  try {
    const b = req.body || {};
    const r = await pool.query(
      `INSERT INTO donation_records (donor_user_id, request_id, hospital_org_id, blood_group, component, units, donation_date, status, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'SCHEDULED',$8) RETURNING donation_id, donation_date, status`,
      [req.user.id, b.requestId || null, b.hospitalOrgId || null, b.bloodGroup || null, b.component || 'Whole Blood',
       b.units || 1, b.donationDate || new Date().toISOString(), b.notes || null]
    );
    res.status(201).json({ status: 'success', code: 201, data: { ...r.rows[0], donation_date: iso(r.rows[0].donation_date) }, message: 'Donation scheduled' });
  } catch (e) {
    console.error('donation create error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route GET /api/rewards
router.get('/rewards', auth, async (req, res) => {
  try {
    const stats = await donationStats(req.user.id);
    const rewards = await pool.query(
      `SELECT r.*, c.claim_id IS NOT NULL AS claimed
       FROM rewards r
       LEFT JOIN reward_claims c ON c.reward_id = r.reward_id AND c.user_id = $1
       WHERE r.active = 1 ORDER BY r.donations_required ASC`,
      [req.user.id]
    );
    res.json({
      status: 'success', code: 200,
      data: rewards.rows.map((r) => ({ ...r, earned: stats.total >= r.donations_required, claimed: !!r.claimed })),
      message: 'Rewards retrieved',
    });
  } catch (e) {
    console.error('rewards error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route POST /api/rewards/:id/claim
router.post('/rewards/:id/claim', auth, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ status: 'error', code: 400, message: 'Invalid id' });
    const stats = await donationStats(req.user.id);
    const rw = await pool.query('SELECT * FROM rewards WHERE reward_id = $1 AND active = 1', [id]);
    if (!rw.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Reward not found' });
    if (stats.total < rw.rows[0].donations_required) {
      return res.status(403).json({ status: 'error', code: 403, message: 'Reward not earned yet' });
    }
    const c = await pool.query(
      `INSERT INTO reward_claims (reward_id, user_id) VALUES ($1,$2) ON CONFLICT (reward_id, user_id) DO NOTHING RETURNING claim_id`,
      [id, req.user.id]
    );
    if (!c.rows.length) return res.status(409).json({ status: 'error', code: 409, message: 'Already claimed' });
    res.status(201).json({ status: 'success', code: 201, data: { claimId: c.rows[0].claim_id, reward: rw.rows[0].name, value: rw.rows[0].value }, message: 'Reward claimed' });
  } catch (e) {
    console.error('reward claim error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route GET /api/badges
// @desc Get all available badges with user's earned status
router.get('/badges', auth, async (req, res) => {
  try {
    const stats = await donationStats(req.user.id);
    const badges = await pool.query(
      `SELECT b.*, ub.earned_at IS NOT NULL AS earned, ub.earned_at
       FROM badges b
       LEFT JOIN user_badges ub ON ub.badge_id = b.badge_id AND ub.user_id = $1
       WHERE b.is_active = 1
       ORDER BY b.badge_type, b.points_reward`,
      [req.user.id]
    );
    
    // Check eligibility for each badge
    const badgesWithEligibility = badges.rows.map(b => {
      let earned = !!b.earned;
      let eligible = false;
      let progress = 0;
      
      if (!earned) {
        const criteria = b.criteria || {};
        if (criteria.first_donation && stats.total >= 1) { eligible = true; progress = 100; }
        else if (criteria.donations) { 
          progress = Math.min(100, Math.round((stats.total / criteria.donations) * 100));
          eligible = stats.total >= criteria.donations;
        }
        else if (criteria.emergency_donation) { eligible = false; progress = 0; } // Would need to check emergency donations
        else if (criteria.camps_attended) { eligible = false; progress = 0; } // Would need camp attendance
        else if (criteria.camp_organized) { eligible = false; progress = 0; }
        else if (criteria.monthly_top) { eligible = false; progress = 0; }
        else if (criteria.blood_group) { 
          // Check user's blood group
          eligible = false; progress = 0;
        }
      }
      
      return { ...b, earned, eligible, progress, earnedAt: b.earned_at };
    });
    
    res.json({ status: 'success', code: 200, data: badgesWithEligibility, message: 'Badges retrieved' });
  } catch (e) {
    console.error('badges error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route GET /api/badges/earned
// @desc Get user's earned badges with details
router.get('/badges/earned', auth, async (req, res) => {
  try {
    const earned = await pool.query(
      `SELECT b.*, ub.earned_at, ub.donation_id
       FROM user_badges ub
       JOIN badges b ON b.badge_id = ub.badge_id
       WHERE ub.user_id = $1
       ORDER BY ub.earned_at DESC`,
      [req.user.id]
    );
    res.json({ status: 'success', code: 200, data: earned.rows, message: 'Earned badges retrieved' });
  } catch (e) {
    console.error('earned badges error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route GET /api/leaderboard/monthly
// @desc Get monthly donation leaderboard
router.get('/leaderboard/monthly', auth, async (req, res) => {
  try {
    const year = parseInt(req.query.year) || new Date().getFullYear();
    const month = parseInt(req.query.month) || new Date().getMonth() + 1;
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    
    const leaderboard = await pool.query(
      `SELECT ml.rank, u.user_id, u.full_name, u.blood_group, ml.donations_count, ml.points_earned
       FROM monthly_leaderboard ml
       JOIN users u ON u.user_id = ml.user_id
       WHERE ml.year = $1 AND ml.month = $2
       ORDER BY ml.rank ASC
       LIMIT $3`,
      [year, month, limit]
    );
    
    res.json({ 
      status: 'success', code: 200, 
      data: { year, month, leaderboard: leaderboard.rows }, 
      message: 'Monthly leaderboard retrieved' 
    });
  } catch (e) {
    console.error('monthly leaderboard error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route GET /api/leaderboard/all-time
// @desc Get all-time donation leaderboard
router.get('/leaderboard/all-time', auth, async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    
    const leaderboard = await pool.query(
      `SELECT 
         ROW_NUMBER() OVER (ORDER BY dp.total_donations DESC, u.full_name) AS rank,
         u.user_id, u.full_name, u.blood_group, dp.total_donations
       FROM donor_profiles dp
       JOIN users u ON u.user_id = dp.user_id
       WHERE dp.total_donations > 0
       ORDER BY dp.total_donations DESC, u.full_name
       LIMIT $1`,
      [limit]
    );
    
    res.json({ 
      status: 'success', code: 200, 
      data: { leaderboard: leaderboard.rows }, 
      message: 'All-time leaderboard retrieved' 
    });
  } catch (e) {
    console.error('all-time leaderboard error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route GET /api/achievements
// @desc Get user's achievement summary (milestones, stats)
router.get('/achievements', auth, async (req, res) => {
  try {
    const stats = await donationStats(req.user.id);
    
    // Get earned badges count by type
    const badgeStats = await pool.query(
      `SELECT b.badge_type, COUNT(*) as count
       FROM user_badges ub
       JOIN badges b ON b.badge_id = ub.badge_id
       WHERE ub.user_id = $1
       GROUP BY b.badge_type`,
      [req.user.id]
    );
    
    // Get recent donations for streak calculation
    const recentDonations = await pool.query(
      `SELECT donation_date FROM donation_records 
       WHERE donor_user_id = $1 AND status = 'COMPLETED'
       ORDER BY donation_date DESC LIMIT 12`,
      [req.user.id]
    );
    
    // Calculate current streak (consecutive months with donation)
    let currentStreak = 0;
    let longestStreak = 0;
    let tempStreak = 0;
    const now = new Date();
    let currentMonth = now.getMonth();
    let currentYear = now.getFullYear();
    
    for (const d of recentDonations.rows) {
      const donationDate = new Date(d.donation_date);
      const donationMonth = donationDate.getMonth();
      const donationYear = donationDate.getFullYear();
      
      if (donationYear === currentYear && donationMonth === currentMonth) {
        tempStreak++;
        currentMonth--;
        if (currentMonth < 0) { currentMonth = 11; currentYear--; }
      } else if (donationYear === currentYear && donationMonth === currentMonth + 1 || 
                 (currentMonth === 11 && donationMonth === 0 && donationYear === currentYear + 1)) {
        tempStreak++;
        currentMonth = donationMonth;
        currentYear = donationYear;
      } else {
        break;
      }
    }
    currentStreak = tempStreak;
    
    // Longest streak calculation (simplified)
    longestStreak = Math.max(currentStreak, 0); // Would need full history for accurate
    
    const milestones = [
      { donations: 1, name: 'First Donation', achieved: stats.total >= 1 },
      { donations: 5, name: 'Lifesaver', achieved: stats.total >= 5 },
      { donations: 10, name: 'Regular Donor', achieved: stats.total >= 10 },
      { donations: 25, name: 'Hero Donor', achieved: stats.total >= 25 },
      { donations: 50, name: 'Legendary Donor', achieved: stats.total >= 50 },
      { donations: 100, name: 'Century Donor', achieved: stats.total >= 100 }
    ];
    
    const nextMilestone = milestones.find(m => !m.achieved) || null;
    
    res.json({
      status: 'success', code: 200,
      data: {
        totalDonations: stats.total,
        lastDonationDate: stats.lastDate,
        nextEligibleDate: stats.nextEligible,
        currentStreak,
        longestStreak,
        badgesByType: badgeStats.rows.reduce((acc, r) => { acc[r.badge_type] = r.count; return acc; }, {}),
        milestones,
        nextMilestone,
        pointsBalance: stats.total * 10 // Simplified: 10 points per donation
      },
      message: 'Achievements retrieved'
    });
  } catch (e) {
    console.error('achievements error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route GET /api/notifications
router.get('/notifications', auth, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT notification_id, type, title, body, is_read, created_at
       FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [req.user.id]
    );
    res.json({ status: 'success', code: 200, data: r.rows.map((n) => ({ ...n, created_at: iso(n.created_at) })), message: 'Notifications retrieved' });
  } catch (e) {
    console.error('notifications error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route PUT /api/notifications/read-all
router.put('/notifications/read-all', auth, async (req, res) => {
  try {
    const r = await pool.query('UPDATE notifications SET is_read = 1 WHERE user_id = $1 AND COALESCE(is_read, 0) = 0', [req.user.id]);
    res.json({ status: 'success', code: 200, data: { updated: r.rowCount }, message: 'All notifications marked as read' });
  } catch (e) {
    console.error('notif read-all error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route PUT /api/notifications/:id/read
router.put('/notifications/:id/read', auth, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ status: 'error', code: 400, message: 'Invalid id' });
    const r = await pool.query('UPDATE notifications SET is_read = 1 WHERE notification_id = $1 AND user_id = $2 RETURNING notification_id', [id, req.user.id]);
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Notification not found' });
    res.json({ status: 'success', code: 200, data: { notificationId: id, isRead: true }, message: 'Marked as read' });
  } catch (e) {
    console.error('notif read error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route DELETE /api/notifications/:id
router.delete('/notifications/:id', auth, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ status: 'error', code: 400, message: 'Invalid id' });
    const r = await pool.query('DELETE FROM notifications WHERE notification_id = $1 AND user_id = $2 RETURNING notification_id', [id, req.user.id]);
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Notification not found' });
    res.json({ status: 'success', code: 200, data: { notificationId: id, deleted: true }, message: 'Notification deleted' });
  } catch (e) {
    console.error('notif delete error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route POST /api/donations/:id/confirm  (authorized staff)
router.post('/donations/:id/confirm', auth, checkRole(['HOSPITAL', 'BLOOD_BANK', 'ADMIN']), async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ status: 'error', code: 400, message: 'Invalid id' });
    const r = await pool.query(`UPDATE donation_records SET status='COMPLETED', verified_by=$1, verified_at=CURRENT_TIMESTAMP WHERE donation_id=$2 AND status <> 'COMPLETED' RETURNING donor_user_id`, [req.user.id, id]);
    if (!r.rows.length) return res.status(409).json({ status: 'error', code: 409, message: 'Not confirmable' });
    const code = await require('./business').issueDonorCode(r.rows[0].donor_user_id);
    res.json({ status: 'success', code: 200, data: { donationId: id, status: 'COMPLETED', promoCode: code ? code.code : null }, message: 'Donation confirmed' });
  } catch (e) { console.error('donation confirm error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

// @route POST /api/donations/:id/result  (authorized staff)
router.post('/donations/:id/result', auth, checkRole(['HOSPITAL', 'BLOOD_BANK', 'ADMIN']), async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ status: 'error', code: 400, message: 'Invalid id' });
    const { summary, abnormal } = req.body || {};
    const cleanSummary = typeof summary === 'string' ? summary.trim() : '';
    if (!cleanSummary || cleanSummary.length > 500) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Enter a result summary (maximum 500 characters).' });
    }
    if (typeof abnormal !== 'boolean') {
      return res.status(400).json({ status: 'error', code: 400, message: 'Abnormal flag must be true or false.' });
    }
    const d = await pool.query(
      'SELECT donation_id, donor_user_id FROM donation_records WHERE donation_id = $1',
      [id]
    );
    if (!d.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
    await pool.query(
      `UPDATE donation_records
       SET status = 'COMPLETED', result_summary = $1, result_abnormal = $2,
           verified_by = $3, verified_at = CURRENT_TIMESTAMP
       WHERE donation_id = $4`,
      [cleanSummary, abnormal ? 1 : 0, req.user.id, id]
    );
    const certificateId = await require('./certificates')
      .issueDonationRecordCertificate(id, d.rows[0].donor_user_id);
    if (!certificateId) throw new Error('Donation certificate could not be issued.');

    const detailColumns = await pool.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'donation_records'`
    );
    const columns = new Set(detailColumns.rows.map((row) => row.column_name));
    const unitsColumn = columns.has('units') ? 'units' : 'units_donated';
    const dateColumn = columns.has('donation_date') ? 'donation_date' : 'collection_date';
    const hospitalJoin = columns.has('hospital_org_id')
      ? 'LEFT JOIN hospitals h ON h.id = dr.hospital_org_id'
      : '';
    const detailResult = await pool.query(
      `SELECT dr.donation_id, dr.blood_group, dr.component,
              COALESCE(dr.${unitsColumn}, 1) AS units,
              COALESCE(dr.${dateColumn}, CURRENT_DATE) AS donation_date,
              u.full_name AS donor_name, verifier.full_name AS verified_by,
              ${columns.has('hospital_org_id') ? 'h.name' : 'NULL'} AS hospital_name,
              dr.verified_at
       FROM donation_records dr
       JOIN users u ON u.user_id = dr.donor_user_id
       LEFT JOIN users verifier ON verifier.user_id = dr.verified_by
       ${hospitalJoin}
       WHERE dr.donation_id = $1`,
      [id]
    );
    const detail = detailResult.rows[0];
    const pdf = await buildDonationLabReportPdf({
      donationId: id,
      donorName: detail.donor_name,
      bloodGroup: detail.blood_group,
      component: detail.component,
      units: detail.units,
      donationDate: detail.donation_date,
      facilityName: detail.hospital_name,
      summary: cleanSummary,
      abnormal,
      verifiedBy: detail.verified_by,
      verifiedAt: detail.verified_at,
      certificateId,
    });
    await pool.query(
      'UPDATE donation_records SET report_base64 = $1 WHERE donation_id = $2',
      [pdf.toString('base64'), id]
    );
    const u = await pool.query('SELECT email, full_name FROM users WHERE user_id=$1', [d.rows[0].donor_user_id]);
    const email = require('../services/email');
    const code = await require('./business').issueDonorCode(d.rows[0].donor_user_id);
    const link = `${process.env.BACKEND_PUBLIC_URL || 'https://backend-9x7p.onrender.com'}/api/certificates/${certificateId}/download`;
    await email.enqueue({ to: u.rows[0].email, template: 'donation_result', essential: true, dedupeKey: 'result:' + id, data: { link } });
    await pool.query(
      `INSERT INTO notifications (user_id,type,title,body) VALUES ($1,'DONATION','Donation report ready',$2)`,
      [d.rows[0].donor_user_id, abnormal ? 'Please contact medical staff about your results.' : 'Your report is ready.']
    ).catch((notificationError) => {
      console.error('donation report notification error:', notificationError.message);
    });
    res.json({ status: 'success', code: 200, data: { donationId: id, abnormal, promoCode: code ? code.code : null, certificateId, hasReport: true }, message: 'Lab report saved and donation certificate issued' + (abnormal ? '. Contact medical staff.' : '') });
  } catch (e) { console.error('result error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

module.exports = router;
module.exports.buildDonationLabReportPdf = buildDonationLabReportPdf;