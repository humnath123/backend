const express = require('express');
const router = express.Router();

const { auth, checkRole } = require('../Middleware/auth');
const { validateBody, validateParams, validateQuery } = require('../Middleware/validate');
const V = require('../Validators/dashboards');
const Platform = require('../Models/platformOps');
const Support = require('../Models/support');
const { computeForecasts } = require('../services/forecasting');
const { query } = require('../Database/pg.js');
const { ok, paged, parsePaging, handle } = require('../Utils/responses');
const { validateAdminEditUser, handleAdminEditUserProfile } = require('./admin');

/**
 * Super-admin platform operations: accounts, notification templates, runtime
 * settings, the complaints queue and system health.
 *
 * Mounted at /api/admin (next to the existing admin routers).
 */

router.use(auth, checkRole(['ADMIN']));

// ------------------------------------------------------------------ users ---

router.get(
  '/platform/users',
  validateQuery(V.userAdminQuery),
  handle(async (req, res) => {
    const page = parsePaging(req, 50);
    const filters = req.validated.query || {};
    const result = await Platform.listUsers({ ...page, ...filters });
    paged(res, result.rows, { ...page, total: result.total }, 'Users retrieved');
  })
);

router.patch(
  '/platform/users/:id/suspension',
  validateParams(V.idParam),
  validateBody(V.suspendBody),
  handle(async (req, res) => {
    const row = await Platform.setUserActive(
      req.validated.params.id,
      !req.body.suspend,
      req.body.reason,
      req.user.id
    );

    ok(res, row, row.is_active ? 'Account reactivated' : 'Account suspended');
  })
);

router.put('/platform/users/:id', validateAdminEditUser, handleAdminEditUserProfile);
router.patch('/platform/users/:id', validateAdminEditUser, handleAdminEditUserProfile);

// -------------------------------------------------------------- templates ---

router.get(
  '/platform/templates',
  handle(async (req, res) => {
    const rows = await Platform.listTemplates({
      channel: req.query.channel,
      locale: req.query.locale,
    });
    ok(res, rows, 'Notification templates retrieved');
  })
);

router.post(
  '/platform/templates',
  validateBody(V.templateBody),
  handle(async (req, res) => {
    const row = await Platform.createTemplate(req.body);
    ok(res, row, 'Template saved', 201);
  })
);

router.patch(
  '/platform/templates/:id',
  validateParams(V.idParam),
  validateBody(V.templateUpdate),
  handle(async (req, res) => {
    const row = await Platform.updateTemplate(req.validated.params.id, req.body);
    ok(res, row, 'Template updated');
  })
);

router.delete(
  '/platform/templates/:id',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const result = await Platform.deleteTemplate(req.validated.params.id);
    ok(res, result, 'Template deleted');
  })
);

// --------------------------------------------------------------- settings ---

router.get(
  '/platform/settings',
  handle(async (req, res) => {
    ok(res, await Platform.listSettings(), 'Platform settings retrieved');
  })
);

router.put(
  '/platform/settings',
  validateBody(V.settingBody),
  handle(async (req, res) => {
    const row = await Platform.upsertSetting(req.body.settingKey, req.body.value, req.user.id);
    ok(res, row, 'Setting saved');
  })
);

// ------------------------------------------------------------- complaints ---

router.get(
  '/platform/complaints',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const page = parsePaging(req, 50);
    const result = await Support.adminQueue({
      ...page,
      status: (req.validated.query || {}).status,
    });
    paged(res, result.rows, { ...page, total: result.total }, 'Complaints retrieved');
  })
);

router.patch(
  '/platform/complaints/:id',
  validateParams(V.idParam),
  validateBody(V.ticketStatusBody),
  handle(async (req, res) => {
    const pool = require('../Database/pg.js');
    const r = await pool.query(
      `UPDATE support_tickets SET status = $1, assigned_to = COALESCE($2, assigned_to),
              updated_at = CURRENT_TIMESTAMP
       WHERE id = $3
       RETURNING id, status, assigned_to, updated_at`,
      [req.body.status, req.body.assignedTo || null, req.validated.params.id]
    ).catch((e) => ({ rowCount: 0, error: e }));

    if (!r.rowCount) return res.status(404).json({ status: 'error', code: 404, message: 'Ticket not found.' });
    ok(res, r.rows[0], 'Complaint updated');
  })
);

router.post(
  '/platform/complaints/:id/escalate',
  validateParams(V.idParam),
  validateBody(V.escalateBody),
  handle(async (req, res) => {
    const row = await Support.escalate(req.validated.params.id, req.user.id, req.body.reason);
    ok(res, row, 'Complaint escalated', 201);
  })
);

router.get(
  '/platform/escalations',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const page = parsePaging(req, 50);
    const result = await Platform.listEscalations(page);
    paged(res, result.rows, { ...page, total: result.total }, 'Escalations retrieved');
  })
);

router.post(
  '/platform/escalations/:id/resolve',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const row = await Platform.resolveEscalation(req.validated.params.id);
    ok(res, row, 'Escalation resolved');
  })
);

// ----------------------------------------------------------------- health ---

router.get(
  '/platform/health',
  handle(async (req, res) => {
    ok(res, await Platform.health(), 'System health retrieved');
  })
);

router.get(
  '/platform/feedback-summary',
  handle(async (req, res) => {
    ok(res, await Support.feedbackSummary(), 'Feedback summary retrieved');
  })
);

// --------------------------------------------------------------- forecast ---

/**
 * Trigger a forecast run for every group (optionally one district).
 */
router.post(
  '/platform/forecast/run',
  validateBody(V.forecastRunBody),
  handle(async (req, res) => {
    const result = await computeForecasts({
      horizonDays: req.body.horizonDays,
      district: req.body.district || null,
    });
    ok(res, result, 'Forecast generated');
  })
);

// --------------------------------------------------- emergency monitor -----

router.get(
  '/platform/emergencies',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const page = parsePaging(req, 50);
    const [requests, broadcasts] = await Promise.all([
      query(
        `SELECT br.request_id, br.patient_name, br.blood_group, br.component, br.units_requested,
                br.status, br.required_date, br.created_at, h.name AS hospital_name
         FROM blood_requests br
         LEFT JOIN hospitals h ON h.id = br.hospital_id
         WHERE br.priority = 'EMERGENCY'
           AND br.status NOT IN ('COMPLETED', 'CANCELLED', 'REJECTED', 'EXPIRED')
         ORDER BY br.created_at DESC
         LIMIT $1 OFFSET $2`,
        [page.limit, page.offset]
      ),
      query(
        `SELECT eb.*,
                (SELECT COUNT(*)::int FROM emergency_broadcast_recipients r WHERE r.broadcast_id = eb.id) AS total_sent,
                (SELECT COUNT(*)::int FROM emergency_broadcast_recipients r WHERE r.broadcast_id = eb.id AND r.status = 'ACCEPTED') AS accepted_count
         FROM emergency_broadcasts eb
         WHERE eb.status = 'ACTIVE'
         ORDER BY eb.created_at DESC
         LIMIT 50`
      ),
    ]);

    ok(res, {
      emergencyRequests: requests.rows,
      activeBroadcasts: broadcasts.rows,
      activeSosCount: requests.rows.length,
      activeBroadcastCount: broadcasts.rows.length,
      activeBroadcastsCount: broadcasts.rows.length,
    }, 'Active emergencies retrieved');
  })
);

router.patch(
  '/platform/blood-requests/:id/status',
  validateParams(V.idParam),
  validateBody(V.hospitalRequestUpdate),
  handle(async (req, res) => {
    const requestId = req.validated.params.id;
    const cur = await query('SELECT request_id, status FROM blood_requests WHERE request_id = $1', [requestId]);
    if (!cur.rows.length) {
      return res.status(404).json({ status: 'error', code: 404, message: 'Blood request not found.' });
    }
    const prev = cur.rows[0].status;
    const updated = await query(
      `UPDATE blood_requests SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE request_id = $2 RETURNING *`,
      [req.body.status, requestId]
    );
    await query(
      `INSERT INTO blood_request_status_history (request_id, from_status, to_status, actor_id, actor_role, note)
       VALUES ($1, $2, $3, $4, 'ADMIN', $5)`,
      [requestId, prev, req.body.status, req.user.id, req.body.note || 'Updated by admin']
    ).catch(() => {});
    ok(res, updated.rows[0], `Request moved to ${req.body.status}`);
  })
);

// --------------------------------------------------- campaigns & events ----

router.get(
  '/platform/campaigns',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const page = parsePaging(req, 50);
    const [camps, orgCampaigns] = await Promise.all([
      query(
        `SELECT dc.camp_id, dc.title, dc.camp_date, dc.venue, dc.organizer_type,
                dc.status, dc.approval_status, dc.capacity, u.full_name AS organizer_name
         FROM donation_camps dc
         LEFT JOIN users u ON u.user_id = dc.organizer_id
         ORDER BY dc.created_at DESC
         LIMIT $1 OFFSET $2`,
        [page.limit, page.offset]
      ),
      query(
        `SELECT oc.id, oc.title, oc.status, oc.starts_at, oc.ends_at, oc.target_participants,
                COALESCE(oa.name, o.name) AS organization_name
         FROM org_campaigns oc
         LEFT JOIN org_accounts oa ON oa.id = oc.organization_id
         LEFT JOIN organizations o ON o.org_id = oc.organization_id
         ORDER BY oc.created_at DESC
         LIMIT $1 OFFSET $2`,
        [page.limit, page.offset]
      ),
    ]);

    ok(res, {
      donationCamps: camps.rows,
      organizationCampaigns: orgCampaigns.rows,
    }, 'Platform campaigns and events retrieved');
  })
);

// --------------------------------------------------- complaint reply -------

router.post(
  '/platform/complaints/:id/reply',
  validateParams(V.idParam),
  validateBody(V.ticketMessageBody),
  handle(async (req, res) => {
    const row = await Support.addStaffMessage(req.validated.params.id, req.user.id, req.body.body);
    ok(res, row, 'Staff reply added', 201);
  })
);

module.exports = router;
