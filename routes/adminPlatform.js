const express = require('express');
const router = express.Router();

const { auth, checkRole } = require('../Middleware/auth');
const { validateBody, validateParams, validateQuery } = require('../Middleware/validate');
const V = require('../Validators/dashboards');
const Platform = require('../Models/platformOps');
const Support = require('../Models/support');
const { computeForecasts } = require('../services/forecasting');
const { ok, paged, parsePaging, handle } = require('../Utils/responses');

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

module.exports = router;
