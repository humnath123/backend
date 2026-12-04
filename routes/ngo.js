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

    const camps = await NgoOrg.listCamps(ngo, { limit: 200, offset: 0 });

    ok(res, {
      fundraisingEnabled: true,
      camps: camps.rows.map((camp) => ({
        campId: camp.camp_id,
        title: camp.title,
        date: camp.camp_date,
      })),
      note: 'Donation amounts are recorded outside eBlood; this report lists the camps they relate to.',
    }, 'Financial summary retrieved');
  })
);

module.exports = router;
