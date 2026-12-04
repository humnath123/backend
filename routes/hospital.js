const express = require('express');
const router = express.Router();

const { query } = require('../Database/pg.js');
const { auth, checkRole } = require('../Middleware/auth');
const { validateQuery, validateBody, validateParams } = require('../Middleware/validate');
const V = require('../Validators/dashboards');
const HospitalOps = require('../Models/hospitalOps');
const Patient = require('../Models/patient');
const { resolveHospital, requirePermission } = require('../Utils/tenant');
const { ok, paged, parsePaging, handle } = require('../Utils/responses');
const { toCsv, sendCsv } = require('../Utils/csv');
const { shortageForStock } = require('../services/forecasting');

/**
 * Hospital dashboard: profile, analytics, branches, staff and permissions,
 * donation appointments, inter-facility transfers, stock alerts, par levels,
 * downloadable reports and scoped audit logs.
 *
 * The hospital is resolved from the JWT on every request (Utils/tenant.js); an
 * admin may target any hospital with ?hospitalId=.
 */

router.use(auth, checkRole(['HOSPITAL', 'ADMIN']));

// ---------------------------------------------------------------- profile ---

router.get(
  '/profile',
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    const row = await query(
      `SELECT h.id, h.name, h.type, h.phone, h.address, h.street, h.gps, h.operating_hours,
              h.latitude, h.longitude, h.official_email, h.org_id,
              o.verification_status
       FROM hospitals h
       LEFT JOIN organizations o ON o.org_id = h.org_id
       WHERE h.id = $1`,
      [hospital.id]
    );

    if (!row.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Hospital not found.' });

    ok(res, row.rows[0], 'Hospital profile retrieved');
  })
);

router.put(
  '/profile',
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    await requirePermission(req, hospital.id, 'profile.manage');

    const allowed = {
      name: 'name',
      type: 'type',
      phone: 'phone',
      address: 'address',
      operatingHours: 'operating_hours',
      latitude: 'latitude',
      longitude: 'longitude',
      street: 'street',
    };

    const fields = [];
    const params = [];
    Object.entries(allowed).forEach(([key, column]) => {
      if (req.body[key] !== undefined) {
        params.push(req.body[key]);
        fields.push(`${column} = $${params.length}`);
      }
    });

    if (!fields.length) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Nothing to update.' });
    }

    params.push(hospital.id);
    const row = await query(
      `UPDATE hospitals SET ${fields.join(', ')} WHERE id = $${params.length}
       RETURNING id, name, type, phone, address, street, operating_hours, latitude, longitude`,
      params
    );

    ok(res, row.rows[0], 'Hospital profile updated');
  })
);

// -------------------------------------------------------------- analytics ---

router.get(
  '/analytics',
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 365);
    const data = await HospitalOps.analytics(hospital.id, days);
    ok(res, data, 'Hospital analytics retrieved');
  })
);

// --------------------------------------------------------------- branches ---

router.get(
  '/branches',
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    ok(res, await HospitalOps.listBranches(hospital.id), 'Branches retrieved');
  })
);

router.post(
  '/branches',
  validateBody(V.branchBody),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    await requirePermission(req, hospital.id, 'branches.manage');

    const row = await HospitalOps.createBranch(hospital.id, req.body);
    ok(res, row, 'Branch created', 201);
  })
);

router.put(
  '/branches/:id',
  validateParams(V.idParam),
  validateBody(V.branchUpdate),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    await requirePermission(req, hospital.id, 'branches.manage');

    const row = await HospitalOps.updateBranch(hospital.id, req.validated.params.id, req.body);
    ok(res, row, 'Branch updated');
  })
);

router.delete(
  '/branches/:id',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    await requirePermission(req, hospital.id, 'branches.manage');

    const result = await HospitalOps.deleteBranch(hospital.id, req.validated.params.id);
    ok(res, result, 'Branch deleted');
  })
);

// ------------------------------------------------------------------ staff ---

router.get(
  '/staff',
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    ok(res, await HospitalOps.listStaff(hospital.id), 'Staff retrieved');
  })
);

router.post(
  '/staff',
  validateBody(V.staffBody),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    await requirePermission(req, hospital.id, 'staff.manage');

    const row = await HospitalOps.addStaff(hospital.id, req.user.id, req.body);
    ok(res, row, 'Staff member added', 201);
  })
);

router.patch(
  '/staff/:id',
  validateParams(V.idParam),
  validateBody(V.staffUpdate),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    await requirePermission(req, hospital.id, 'staff.manage');

    const row = await HospitalOps.updateStaff(hospital.id, req.validated.params.id, req.body);
    ok(res, row, 'Staff member updated');
  })
);

router.delete(
  '/staff/:id',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    await requirePermission(req, hospital.id, 'staff.manage');

    const result = await HospitalOps.removeStaff(hospital.id, req.validated.params.id);
    ok(res, result, 'Staff member removed');
  })
);

router.post(
  '/staff/invite',
  validateBody(V.staffInviteBody),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    await requirePermission(req, hospital.id, 'staff.manage');

    const invite = await HospitalOps.createInvite(hospital.id, req.user.id, req.body);

    // The token is returned so it can be delivered by whatever channel the
    // hospital already uses; it is not e-mailed from here.
    ok(res, invite, 'Invitation created', 201);
  })
);

router.post(
  '/staff/accept-invite',
  handle(async (req, res) => {
    const token = String(req.body.token || '');
    if (!token) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Provide the invitation token.' });
    }

    const me = await query('SELECT email FROM users WHERE user_id = $1', [req.user.id]);
    const result = await HospitalOps.acceptInvite(token, {
      userId: req.user.id,
      email: me.rows[0] && me.rows[0].email,
    });

    ok(res, result, 'Invitation accepted');
  })
);

// ----------------------------------------------------------- appointments ---

router.get(
  '/appointments',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    const page = parsePaging(req, 50);

    const result = await Patient.listHospitalAppointments(hospital.id, {
      ...page,
      status: (req.validated.query || {}).status,
      date: (req.validated.query || {}).from ? undefined : req.query.date,
    });

    paged(res, result.rows, { ...page, total: result.total }, 'Appointments retrieved');
  })
);

router.post(
  '/appointments/:id/status',
  validateParams(V.idParam),
  validateBody(V.hospitalAppointmentStatus),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    await requirePermission(req, hospital.id, 'appointments.manage');

    const row = await Patient.setAppointmentStatus(
      hospital.id,
      req.validated.params.id,
      req.body.action,
      { note: req.body.note, actorId: req.user.id }
    );

    ok(res, row, `Appointment ${row.status.toLowerCase()}`);
  })
);

// -------------------------------------------------------------- transfers ---

router.get(
  '/transfers',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    const page = parsePaging(req);

    const result = await HospitalOps.listTransfers({
      type: 'HOSPITAL',
      id: hospital.id,
      status: (req.validated.query || {}).status,
      ...page,
    });

    paged(res, result.rows, { ...page, total: result.total }, 'Transfers retrieved');
  })
);

router.post(
  '/transfers',
  validateBody(V.transferBody),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    await requirePermission(req, hospital.id, 'transfers.manage');

    const row = await HospitalOps.createTransfer('HOSPITAL', hospital.id, req.user.id, req.body);
    ok(res, row, 'Transfer requested', 201);
  })
);

router.patch(
  '/transfers/:id',
  validateParams(V.idParam),
  validateBody(V.transferDecision),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);

    const row = await HospitalOps.decideTransfer(req.validated.params.id, {
      type: 'HOSPITAL',
      id: hospital.id,
      userId: req.user.id,
    }, req.body);

    ok(res, row, `Transfer ${row.status.toLowerCase()}`);
  })
);

// -------------------------------------------------------------- inventory ---

router.get(
  '/inventory',
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    const rows = await query(
      `SELECT blood_group, component, quantity, available_quantity, reserved_quantity,
              quarantined_quantity, nearest_expiry_date, status, updated_at
       FROM hospital_inventory
       WHERE hospital_id = $1
       ORDER BY blood_group, component`,
      [hospital.id]
    );

    ok(res, rows.rows, 'Hospital stock retrieved');
  })
);

/**
 * Add stock, or record a physical count with mode=SET.
 */
router.post(
  '/inventory',
  validateBody(V.inventoryIntakeBody),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    await requirePermission(req, hospital.id, 'inventory.manage');

    const row = await HospitalOps.intakeStock(hospital.id, req.body);
    await HospitalOps.refreshAlerts(hospital.id);

    ok(res, row, req.body.mode === 'SET' ? 'Stock count recorded' : 'Stock added', 201);
  })
);

router.get(
  '/inventory/alerts',
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);

    // Refresh first so the dashboard never shows a stale shelf.
    await HospitalOps.refreshAlerts(hospital.id);

    const alerts = await HospitalOps.listAlerts(hospital.id, {
      limit: 50,
      unreadOnly: req.query.unread === 'true',
    });

    ok(res, alerts, 'Alerts retrieved');
  })
);

router.post(
  '/inventory/alerts/:id/read',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    const row = await HospitalOps.markAlertRead(hospital.id, req.validated.params.id);
    ok(res, row, 'Alert marked read');
  })
);

router.get(
  '/inventory/par',
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    ok(res, await HospitalOps.listPar(hospital.id), 'Par levels retrieved');
  })
);

router.put(
  '/inventory/par',
  validateBody(V.parBody),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    await requirePermission(req, hospital.id, 'inventory.manage');

    const row = await HospitalOps.setPar(hospital.id, req.body);
    ok(res, row, 'Par level saved');
  })
);

// ---------------------------------------------------------------- reports ---

/**
 * kind = requests | donations | inventory | transfers
 * format = csv (default) or json
 */
router.get(
  '/reports/:kind',
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    const { kind } = req.params;
    const format = req.query.format === 'json' ? 'json' : 'csv';

    const queries = {
      requests: () => query(
        `SELECT br.request_id, br.blood_group, br.component, br.units_requested, br.priority,
                br.status, br.created_at, u.full_name AS requester
         FROM blood_requests br
         LEFT JOIN users u ON u.user_id = br.created_by
         WHERE br.hospital_id = $1
         ORDER BY br.created_at DESC
         LIMIT 5000`,
        [hospital.id]
      ),
      donations: () => query(
        `SELECT dr.donation_id, dr.donor_user_id, u.full_name AS donor_name, dr.blood_group,
                dr.component, dr.units, dr.donation_date, dr.status
         FROM donation_records dr
         LEFT JOIN users u ON u.user_id = dr.donor_user_id
         WHERE dr.hospital_org_id = (SELECT org_id FROM hospitals WHERE id = $1)
         ORDER BY dr.donation_date DESC
         LIMIT 5000`,
        [hospital.id]
      ),
      inventory: () => query(
        `SELECT blood_group, component, quantity, available_quantity, reserved_quantity,
                quarantined_quantity, nearest_expiry_date, status
         FROM hospital_inventory WHERE hospital_id = $1
         ORDER BY blood_group, component`,
        [hospital.id]
      ),
      transfers: () => query(
        `SELECT transfer_code, from_type, from_id, to_type, to_id, blood_group, component,
                units, status, created_at, dispatched_at, received_at
         FROM blood_transfers
         WHERE (from_type = 'HOSPITAL' AND from_id = $1) OR (to_type = 'HOSPITAL' AND to_id = $1)
         ORDER BY created_at DESC
         LIMIT 5000`,
        [hospital.id]
      ),
      issues: () => query(
        `SELECT id, request_id, blood_group, component, units, patient_name, ward, issued_to, crossmatch_ref, issued_at
         FROM hospital_blood_issues
         WHERE hospital_id = $1
         ORDER BY issued_at DESC
         LIMIT 5000`,
        [hospital.id]
      ),
    };

    const run = queries[kind];
    if (!run) return res.status(404).json({ status: 'error', code: 404, message: 'Unknown report kind.' });

    const rows = (await run()).rows;

    if (format === 'json') return ok(res, rows, 'Report generated');

    const csv = toCsv(rows);
    return sendCsv(res, `hospital-${kind}-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  })
);

// ------------------------------------------------------------ audit logs ---

router.get(
  '/audit-logs',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    const page = parsePaging(req, 50);

    const staffIds = await query('SELECT user_id FROM hospital_staff WHERE hospital_id = $1', [hospital.id]);
    const ids = [req.user.id, ...staffIds.rows.map((r) => r.user_id)];

    const total = await query(
      'SELECT COUNT(*)::int AS total FROM audit_logs WHERE actor_id = ANY($1::int[])',
      [ids]
    );

    const rows = await query(
      `SELECT a.log_id, a.entity_type, a.entity_id, a.action, a.created_at,
              u.full_name AS actor_name
       FROM audit_logs a
       LEFT JOIN users u ON u.user_id = a.actor_id
       WHERE a.actor_id = ANY($1::int[])
       ORDER BY a.created_at DESC
       LIMIT $2 OFFSET $3`,
      [ids, page.limit, page.offset]
    );

    paged(res, rows.rows.map((row) => ({ ...row, id: row.log_id })), { ...page, total: total.rows[0].total }, 'Audit logs retrieved');
  })
);

// -------------------------------------------------------------- requests ----

router.get(
  '/requests',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    const page = parsePaging(req, 50);
    const result = await HospitalOps.listRequests(hospital.id, {
      ...page,
      status: (req.validated.query || {}).status,
      priority: req.query.priority,
    });
    paged(res, result.rows, { ...page, total: result.total }, 'Hospital blood requests retrieved');
  })
);

router.patch(
  '/requests/:id',
  validateParams(V.idParam),
  validateBody(V.hospitalRequestUpdate),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    await requirePermission(req, hospital.id, 'requests.manage');
    const row = await HospitalOps.updateRequestStatus(
      hospital.id,
      req.validated.params.id,
      req.user.id,
      req.user.role,
      req.body
    );
    ok(res, row, `Request moved to ${row.status}`);
  })
);

// --------------------------------------------------- donations & collections -

router.get(
  '/donations',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    const page = parsePaging(req, 50);
    const result = await HospitalOps.listDonations(hospital.id, {
      ...page,
      status: (req.validated.query || {}).status,
    });
    paged(res, result.rows, { ...page, total: result.total }, 'Hospital donations retrieved');
  })
);

router.post(
  '/collections',
  validateBody(V.hospitalCollectionBody),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    await requirePermission(req, hospital.id, 'inventory.manage');
    const row = await HospitalOps.recordCollection(hospital.id, req.user.id, req.body);
    await HospitalOps.refreshAlerts(hospital.id);
    ok(res, row, 'Blood collection recorded', 201);
  })
);

// --------------------------------------------------------- blood issues ----

router.get(
  '/issues',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    const page = parsePaging(req, 50);
    const result = await HospitalOps.listIssues(hospital.id, page);
    paged(res, result.rows, { ...page, total: result.total }, 'Blood issue records retrieved');
  })
);

router.post(
  '/issues',
  validateBody(V.hospitalIssueBody),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    await requirePermission(req, hospital.id, 'inventory.manage');
    const row = await HospitalOps.issueBlood(hospital.id, req.user.id, req.body);
    await HospitalOps.refreshAlerts(hospital.id);
    ok(res, row, 'Blood issued and inventory updated', 201);
  })
);

// ------------------------------------------------------------------ camps ---

router.get(
  '/camps',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    const page = parsePaging(req, 50);
    const result = await HospitalOps.listCamps(hospital.id, page);
    paged(res, result.rows, { ...page, total: result.total }, 'Hospital camps retrieved');
  })
);

// --------------------------------------------------------------- forecast ---

router.get(
  '/forecast',
  validateQuery(V.forecastQuery),
  handle(async (req, res) => {
    const hospital = await resolveHospital(req);
    const horizon = (req.validated.query || {}).horizonDays || 7;

    const inv = await query(
      `SELECT blood_group, SUM(available_quantity)::int AS available
       FROM hospital_inventory
       WHERE hospital_id = $1 AND status = 'AVAILABLE'
       GROUP BY blood_group`,
      [hospital.id]
    );
    const available = inv.rows.reduce((acc, row) => {
      acc[row.blood_group] = Number(row.available || 0);
      return acc;
    }, {});

    const shortages = await shortageForStock({ available, horizonDays: horizon });
    ok(res, { horizonDays: horizon, availableByGroup: available, shortages }, 'Hospital demand forecast generated');
  })
);

module.exports = router;
