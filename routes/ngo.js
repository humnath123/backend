const express = require('express');
const router = express.Router();

const { query } = require('../Database/pg.js');
const { auth, checkRole } = require('../Middleware/auth');
const { validateBody, validateParams, validateQuery } = require('../Middleware/validate');
const V = require('../Validators/dashboards');
const NgoOrg = require('../Models/ngoOrg');
const { resolveNgo } = require('../Utils/tenant');
const { ok, paged, parsePaging, handle } = require('../Utils/responses');
const { toCsv, sendCsv } = require('../Utils/csv');

/**
 * NGO dashboard: camps, volunteers, attendance, targets and progress,
 * partnerships, campaign analytics, certificates and financial transparency.
 *
 * Every camp route first checks the camp belongs to the caller's NGO
 * (Models/ngoOrg.assertCampOwned).
 */

router.use(auth, checkRole(['NGO', 'ADMIN']));

router.get(
  '/profile',
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const row = await query(
      `SELECT n.id, n.name, n.dao_registration_number, n.pan, n.official_email, n.phone,
              n.website, n.description, n.street, n.district_id, n.org_id, o.verification_status
       FROM ngos n
       LEFT JOIN organizations o ON o.org_id = n.org_id
       WHERE n.id = $1`,
      [ngo.id]
    );

    if (!row.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'NGO not found.' });
    ok(res, row.rows[0], 'NGO profile retrieved');
  })
);

router.put(
  '/profile',
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const allowed = {
      name: 'name',
      phone: 'phone',
      website: 'website',
      description: 'description',
      street: 'street',
      organizesCamps: 'organizes_camps',
      providesTransport: 'provides_transport',
      volunteers: 'volunteers',
      vehicles: 'vehicles',
    };

    const fields = [];
    const params = [];
    Object.entries(allowed).forEach(([key, col]) => {
      if (req.body[key] !== undefined) {
        const val = ['organizesCamps', 'providesTransport'].includes(key) ? (req.body[key] ? 1 : 0) : req.body[key];
        params.push(val);
        fields.push(`${col} = $${params.length}`);
      }
    });

    if (!fields.length) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Nothing to update.' });
    }

    params.push(ngo.id);
    const row = await query(
      `UPDATE ngos SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = $${params.length}
       RETURNING id, name, phone, website, description, street, organizes_camps, provides_transport, volunteers, vehicles`,
      params
    );
    ok(res, row.rows[0], 'NGO profile updated');
  })
);

// ------------------------------------------------------------------ camps ---

router.get(
  '/camps',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const page = parsePaging(req);
    const result = await NgoOrg.listCamps(ngo, page);
    paged(res, result.rows, { ...page, total: result.total }, 'NGO camps retrieved');
  })
);

router.get(
  '/camps/:id/progress',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const progress = await NgoOrg.campProgress(ngo, req.validated.params.id);
    ok(res, progress, 'Camp progress retrieved');
  })
);

router.put(
  '/camps/:id/targets',
  validateParams(V.idParam),
  validateBody(V.targetBody),
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const targets = await NgoOrg.setTargets(ngo, req.validated.params.id, req.body);
    ok(res, targets, 'Camp targets saved');
  })
);

router.patch(
  '/camps/:id',
  validateParams(V.idParam),
  validateBody(V.campUpdateBody),
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    await NgoOrg.assertCampOwned(ngo, req.validated.params.id);

    const map = {
      title: 'title',
      description: 'description',
      bannerUrl: 'banner_url',
      campDate: 'camp_date',
      startTime: 'start_time',
      endTime: 'end_time',
      venue: 'venue',
      capacity: 'capacity',
      status: 'status',
    };

    const fields = [];
    const params = [];
    Object.entries(map).forEach(([k, col]) => {
      if (req.body[k] !== undefined) {
        params.push(req.body[k]);
        fields.push(`${col} = $${params.length}`);
      }
    });
    params.push(req.validated.params.id);
    const r = await query(
      `UPDATE donation_camps SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP
       WHERE camp_id = $${params.length} RETURNING *`,
      params
    );
    ok(res, r.rows[0], 'Camp updated');
  })
);

router.get(
  '/camps/:id/share',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    await NgoOrg.assertCampOwned(ngo, req.validated.params.id);
    const r = await query(
      `SELECT camp_id, title, description, banner_url, camp_date, start_time, end_time, venue, address
       FROM donation_camps WHERE camp_id = $1`,
      [req.validated.params.id]
    );
    const camp = r.rows[0];
    const base = process.env.APP_BASE_URL || 'http://localhost:3000';
    const shareUrl = `${base}/camps/${camp.camp_id}`;
    ok(res, {
      ...camp,
      shareUrl,
      shareText: `Join "${camp.title}" blood donation camp at ${camp.venue} on ${String(camp.camp_date).slice(0, 10)}. Register: ${shareUrl}`,
    }, 'Camp share details retrieved');
  })
);

router.post(
  '/camps/:id/notify',
  validateParams(V.idParam),
  validateBody(V.campNotifyBody),
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    await NgoOrg.assertCampOwned(ngo, req.validated.params.id);
    const campId = req.validated.params.id;
    const audience = req.body.audience || 'ALL';

    const userIds = new Set();
    if (audience === 'ALL' || audience === 'REGISTRANTS') {
      const regs = await query(`SELECT user_id FROM camp_registrations WHERE COALESCE(camp_id, event_id) = $1`, [campId]);
      regs.rows.forEach((r) => userIds.add(r.user_id));
    }
    if (audience === 'ALL' || audience === 'VOLUNTEERS') {
      const vols = await query(`SELECT user_id FROM camp_volunteers WHERE camp_id = $1 AND status = 'ACTIVE'`, [campId]);
      vols.rows.forEach((r) => userIds.add(r.user_id));
    }

    let sent = 0;
    for (const uid of userIds) {
      const ins = await query(
        `INSERT INTO notifications (user_id, type, title, body, priority, data)
         VALUES ($1, 'CAMP_UPDATE', $2, $3, 'NORMAL', $4::jsonb)
         RETURNING notification_id`,
        [uid, req.body.title, req.body.body, JSON.stringify({ campId })]
      ).catch(() => ({ rowCount: 0 }));
      if (ins.rowCount) sent += 1;
    }

    ok(res, { campId, targeted: userIds.size, sent }, `Sent ${sent} notification(s)`);
  })
);

// ------------------------------------------------------------- volunteers ---

router.get(
  '/camps/:id/volunteers',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    await NgoOrg.assertCampOwned(ngo, req.validated.params.id);
    ok(res, await NgoOrg.listVolunteers(ngo, req.validated.params.id), 'Volunteers retrieved');
  })
);

router.post(
  '/camps/:id/volunteers',
  validateParams(V.idParam),
  validateBody(V.volunteerBody),
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const row = await NgoOrg.addVolunteer(ngo, req.validated.params.id, req.body);
    ok(res, row, 'Volunteer added', 201);
  })
);

router.patch(
  '/camps/:id/volunteers/:volunteerId',
  validateBody(V.volunteerUpdateBody),
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const campId = parseInt(req.params.id, 10);
    const volunteerId = parseInt(req.params.volunteerId, 10);
    if (!Number.isInteger(campId) || !Number.isInteger(volunteerId)) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Invalid camp or volunteer id.' });
    }
    const row = await NgoOrg.updateVolunteer(ngo, campId, volunteerId, req.body);
    ok(res, row, 'Volunteer updated');
  })
);

router.delete(
  '/camps/:id/volunteers/:volunteerId',
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const volunteerId = parseInt(req.params.volunteerId, 10);
    if (!Number.isInteger(volunteerId) || volunteerId < 1) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Invalid volunteer id.' });
    }

    const row = await NgoOrg.removeVolunteer(ngo, parseInt(req.params.id, 10), volunteerId);
    ok(res, row, 'Volunteer removed');
  })
);

router.post(
  '/camps/:id/volunteers/:volunteerId/certificate',
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const campId = parseInt(req.params.id, 10);
    const volunteerId = parseInt(req.params.volunteerId, 10);
    if (!Number.isInteger(campId) || !Number.isInteger(volunteerId)) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Invalid camp or volunteer id.' });
    }
    const cert = await NgoOrg.issueVolunteerCertificate(ngo, campId, volunteerId, req.user.id);
    ok(res, cert, 'Volunteer certificate issued', 201);
  })
);

router.get(
  '/camps/:id/certificates',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const certs = await NgoOrg.listVolunteerCertificates(ngo, req.validated.params.id);
    ok(res, certs, 'Volunteer certificates retrieved');
  })
);

// ------------------------------------------------------------- camp donors --

router.get(
  '/camps/:id/donors',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const rows = await NgoOrg.listCampDonors(ngo, req.validated.params.id);
    ok(res, rows, 'Camp donors retrieved');
  })
);

router.post(
  '/camps/:id/donors',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const userId = parseInt(req.body.userId, 10);
    if (!Number.isInteger(userId) || userId < 1) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Valid userId is required.' });
    }
    const row = await NgoOrg.registerCampDonor(ngo, req.validated.params.id, userId);
    ok(res, row, 'Donor registered for camp', 201);
  })
);

// ------------------------------------------------------------- attendance ---

router.post(
  '/camps/:id/attendance',
  validateParams(V.idParam),
  validateBody(V.attendanceBody),
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const row = await NgoOrg.checkIn(ngo, req.validated.params.id, req.user.id, req.body);
    ok(res, row, 'Donor checked in', 201);
  })
);

router.get(
  '/camps/:id/attendance',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    ok(res, await NgoOrg.listAttendance(ngo, req.validated.params.id), 'Attendance retrieved');
  })
);

// ----------------------------------------------------------- partnerships ---

router.get(
  '/partners',
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    ok(res, await NgoOrg.listPartners(ngo), 'Partnerships retrieved');
  })
);

router.post(
  '/partners',
  validateBody(V.partnerBody),
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const row = await NgoOrg.requestPartner(ngo, req.user.id, req.body);
    ok(res, row, 'Partnership requested', 201);
  })
);

router.patch(
  '/partners/:id',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const status = req.body.status;
    if (!['ACTIVE', 'DECLINED', 'ENDED'].includes(status)) {
      return res.status(400).json({
        status: 'error',
        code: 400,
        message: 'status must be ACTIVE, DECLINED or ENDED.',
      });
    }

    const row = await NgoOrg.respondPartner(ngo, req.validated.params.id, status);
    ok(res, row, `Partnership ${row.status.toLowerCase()}`);
  })
);

// -------------------------------------------------------------- analytics ---

/**
 * Campaign analytics across this NGO's camps: registrations, attendance,
 * donors and units against target.
 */
router.get(
  '/analytics',
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);

    const camps = await query(
      `SELECT c.camp_id, c.title, c.camp_date, c.status, c.district_id,
              t.target_donors, t.target_units,
              (SELECT COUNT(*)::int FROM camp_registrations r WHERE r.camp_id = c.camp_id) AS registrations,
              (SELECT COUNT(*)::int FROM camp_attendance a WHERE a.camp_id = c.camp_id) AS attendance
       FROM donation_camps c
       LEFT JOIN camp_targets t ON t.camp_id = c.camp_id
       WHERE c.organizer_type = 'NGO' AND (
         c.organizer_id = $1
         OR c.organizer_id IN (SELECT u.user_id FROM users u WHERE u.org_id = (SELECT org_id FROM ngos WHERE id = $2))
       )
       ORDER BY c.camp_date DESC
       LIMIT 100`,
      [ngo.userId, ngo.id]
    ).catch(() => ({ rows: [] }));

    const totals = camps.rows.reduce((acc, row) => {
      acc.registrations += Number(row.registrations || 0);
      acc.attendance += Number(row.attendance || 0);
      acc.targetDonors += Number(row.target_donors || 0);
      acc.targetUnits += Number(row.target_units || 0);
      return acc;
    }, { registrations: 0, attendance: 0, targetDonors: 0, targetUnits: 0 });

    ok(res, { camps: camps.rows, totals }, 'Campaign analytics retrieved');
  })
);

router.get(
  '/report',
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const camps = await NgoOrg.listCamps(ngo, { limit: 500, offset: 0 });
    const csv = toCsv(camps.rows);
    return sendCsv(res, `ngo-camps-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  })
);

/**
 * Financial transparency. eBlood does not process donations, so unless the NGO
 * has fundraising enabled in platform settings this reports that plainly rather
 * than inventing numbers.
 */
router.get(
  '/finances',
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const platformOps = require('../Models/platformOps');
    const enabled = await platformOps.getSetting('ngo_fundraising_enabled', false);

    if (!enabled) {
      return ok(res, {
        fundraisingEnabled: false,
        message: 'Fundraising is not enabled for this platform. eBlood does not collect or hold donations.',
      }, 'No financial data to report');
    }

    const summary = await NgoOrg.financeSummary(ngo.id);
    ok(res, {
      fundraisingEnabled: true,
      ...summary,
    }, 'Financial transparency report retrieved');
  })
);

router.post(
  '/finances',
  validateBody(V.ngoFinanceBody),
  handle(async (req, res) => {
    const ngo = await resolveNgo(req);
    const platformOps = require('../Models/platformOps');
    const enabled = await platformOps.getSetting('ngo_fundraising_enabled', false);
    if (!enabled) {
      return res.status(403).json({
        status: 'error',
        code: 403,
        message: 'Fundraising is disabled by platform settings.',
      });
    }

    const row = await NgoOrg.addFinanceEntry(ngo.id, req.user.id, req.body);
    ok(res, row, 'Financial entry recorded', 201);
  })
);

module.exports = router;
