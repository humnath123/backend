const express = require('express');
const router = express.Router();
const pool = require('../Database/pg.js').getPool();
const { auth, checkRole } = require('../Middleware/auth');

const DONATION_INTERVAL_DAYS = parseInt(process.env.DONATION_INTERVAL_DAYS) || 90;

const iso = (d) => (d ? new Date(d).toISOString() : null);
const addDays = (date, days) => {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
};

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

// @route GET /api/camps
router.get('/camps', auth, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT e.*, cr.user_id IS NOT NULL AS is_joined
       FROM events e
       LEFT JOIN camp_registrations cr ON cr.event_id = e.event_id AND cr.user_id = $1
       WHERE e.date >= CURRENT_TIMESTAMP
       ORDER BY e.date ASC LIMIT 100`,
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
      `INSERT INTO events (title, description, category, date, start_time, end_time, venue, address,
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
    const ev = await pool.query('SELECT event_id, date, title, organizer, venue, start_time, end_time, contact_phone, GPS FROM events WHERE event_id = $1', [id]);
    if (!ev.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Camp not found' });
    if (new Date(ev.rows[0].date) < new Date()) return res.status(400).json({ status: 'error', code: 400, message: 'Cannot join a past camp' });
    const ins = await pool.query(
      `INSERT INTO camp_registrations (event_id, user_id) VALUES ($1,$2)
       ON CONFLICT (event_id, user_id) DO NOTHING RETURNING registration_id`,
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
    const r = await pool.query('DELETE FROM camp_registrations WHERE event_id = $1 AND user_id = $2 RETURNING registration_id', [id, req.user.id]);
    if (!r.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not joined' });
    const eventEmails = require('../services/eventEmails');
    const u = await pool.query('SELECT user_id, full_name, email FROM users WHERE user_id=$1', [req.user.id]);
    const ev = await pool.query('SELECT event_id, date, title, organizer, venue, start_time, end_time, contact_phone, GPS FROM events WHERE event_id=$1', [id]);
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
    const r = await pool.query(
      `SELECT donation_id, request_id, hospital_org_id, blood_group, component, units, donation_date, status
       FROM donation_records WHERE donor_user_id = $1 ORDER BY donation_date DESC`,
      [req.user.id]
    );
    res.json({ status: 'success', code: 200, data: r.rows.map((d) => ({ ...d, donation_date: iso(d.donation_date) })), message: 'Donation history' });
  } catch (e) {
    console.error('donations list error:', e.message);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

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
    const d = await pool.query('SELECT donation_id, donor_user_id, donation_date FROM donation_records WHERE donation_id=$1', [id]);
    if (!d.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Not found' });
    const pdf = Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 144]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 60>>stream\nBT /F1 12 Tf 20 100 Td (eBlood Donation Report) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF`).toString('base64');
    await pool.query(`UPDATE donation_records SET status='COMPLETED', result_summary=$1, result_abnormal=$2, report_base64=$3, verified_by=$4, verified_at=CURRENT_TIMESTAMP WHERE donation_id=$5`,
      [summary || null, abnormal ? 1 : 0, pdf, req.user.id, id]);
    const u = await pool.query('SELECT email, full_name FROM users WHERE user_id=$1', [d.rows[0].donor_user_id]);
    const email = require('../services/email');
    const code = await require('./business').issueDonorCode(d.rows[0].donor_user_id);
    const cert = await require('./certificates').issueCertificate(id, d.rows[0].donor_user_id).catch(() => null);
    const link = cert ? `${process.env.BACKEND_PUBLIC_URL || 'https://backend-9x7p.onrender.com'}/api/certificates/${cert}/download` : `${process.env.APP_BASE_URL}/`;
    await email.enqueue({ to: u.rows[0].email, template: 'donation_result', essential: true, dedupeKey: 'result:' + id, data: { link } });
    await pool.query(`INSERT INTO notifications (user_id,type,title,body) VALUES ($1,'DONATION','Donation report ready',$2)`, [d.rows[0].donor_user_id, abnormal ? 'Please contact medical staff about your results.' : 'Your report is ready.']).catch(() => {});
    res.json({ status: 'success', code: 200, data: { donationId: id, abnormal: !!abnormal, promoCode: code ? code.code : null, certificateId: cert }, message: 'Result saved' + (abnormal ? '. Contact medical staff.' : '') });
  } catch (e) { console.error('result error:', e.message); res.status(500).json({ status: 'error', code: 500, message: 'Server error' }); }
});

module.exports = router;