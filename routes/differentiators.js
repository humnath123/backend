const express = require('express');
const router = express.Router();

const { query } = require('../Database/pg.js');
const { auth, checkRole } = require('../Middleware/auth');
const { validateQuery, validateBody, validateParams } = require('../Middleware/validate');
const V = require('../Validators/dashboards');
const Differentiators = require('../Models/differentiators');
const { scoreRequest } = require('../services/matching');
const { broadcastRequest } = require('../services/broadcast');
const { computeForecasts } = require('../services/forecasting');
const { signDonorId, verifyDonorId } = require('../services/identity');
const { ok, paged, parsePaging, handle } = require('../Utils/responses');

/**
 * The differentiators: scored donor matching, the connected stock network,
 * signed donor identity and emergency broadcasts.
 *
 * Mounted at /api.
 */

const requestStaffRoles = ['ADMIN', 'HOSPITAL', 'BLOOD_BANK', 'NGO'];

/**
 * A request may be viewed by an admin, the hospital it belongs to, or the person
 * who created it.
 */
async function assertRequestAccess(req, requestId) {
  const r = await query(
    `SELECT br.request_id, br.created_by, br.hospital_id, br.blood_group, br.component,
            br.status, h.latitude, h.longitude, h.name AS hospital_name
     FROM blood_requests br
     LEFT JOIN hospitals h ON h.id = br.hospital_id
     WHERE br.request_id = $1`,
    [requestId]
  );

  if (!r.rows.length) {
    const err = new Error('Blood request not found.');
    err.status = 404;
    throw err;
  }

  const request = r.rows[0];
  if (req.user.roleId === 1) return request;
  if (Number(request.created_by) === Number(req.user.id)) return request;

  if (req.user.roleId === 3 && req.user.orgId) {
    const hospital = await query(
      `SELECT 1 FROM hospitals h
       WHERE h.id = $1 AND (h.org_id = $2 OR h.user_id = $3)`,
      [request.hospital_id, req.user.orgId, req.user.id]
    );
    if (hospital.rows.length) return request;
  }

  const err = new Error('You do not have access to this request.');
  err.status = 403;
  throw err;
}

// ----------------------------------------------------------- network --------

router.get(
  '/network/stock',
  auth,
  validateQuery(V.networkQuery),
  handle(async (req, res) => {
    const q = req.validated.query;
    const rows = await Differentiators.networkStock({
      bloodGroup: q.bloodGroup,
      component: q.component,
      latitude: q.latitude ?? 27.7172,
      longitude: q.longitude ?? 85.324,
      radiusKm: q.radiusKm,
      surplusOnly: q.surplusOnly,
    });

    const totalUnits = rows.reduce((sum, row) => sum + Number(row.available_units), 0);

    ok(res, {
      bloodGroup: q.bloodGroup,
      component: q.component,
      radiusKm: q.radiusKm,
      locations: rows,
      totalUnits,
    }, 'Network stock retrieved');
  })
);

// ------------------------------------------------------------ matching ------

router.get(
  '/requests/:id/matches',
  auth,
  validateParams(V.idParam),
  handle(async (req, res) => {
    const requestId = req.validated.params.id;
    await assertRequestAccess(req, requestId);

    const result = await scoreRequest(requestId, {
      radiusKm: Math.min(parseInt(req.query.radiusKm, 10) || 200, 500),
      limit: Math.min(parseInt(req.query.limit, 10) || 20, 100),
    });

    ok(res, result, 'Scored donor matches retrieved');
  })
);

// ----------------------------------------------------------- broadcast ------

router.post(
  '/requests/:id/broadcast',
  auth,
  checkRole(requestStaffRoles.concat('CUSTOMER')),
  validateParams(V.idParam),
  validateBody(V.broadcastBody),
  handle(async (req, res) => {
    const requestId = req.validated.params.id;
    await assertRequestAccess(req, requestId);

    const result = await broadcastRequest({
      requestId,
      userId: req.user.id,
      radiusKm: req.body.radiusKm,
    });

    ok(res, result, result.invited ? `Broadcast sent to ${result.invited} donor(s)` : 'No eligible donors in range', 201);
  })
);

router.get(
  '/requests/:id/broadcast',
  auth,
  validateParams(V.idParam),
  handle(async (req, res) => {
    const requestId = req.validated.params.id;
    await assertRequestAccess(req, requestId);
    ok(res, await Differentiators.getBroadcast(requestId), 'Broadcast retrieved');
  })
);

/**
 * Donor side: the broadcasts I was invited to.
 */
router.get(
  '/broadcasts/mine',
  auth,
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const page = parsePaging(req);
    const result = await Differentiators.broadcastsForDonor(req.user.id, page);
    paged(res, result.rows, { ...page, total: result.total }, 'Your emergency broadcasts retrieved');
  })
);

router.patch(
  '/broadcasts/:id/respond',
  auth,
  validateParams(V.idParam),
  validateBody(V.broadcastResponse),
  handle(async (req, res) => {
    const row = await Differentiators.respondToBroadcast(
      req.validated.params.id,
      req.user.id,
      req.body.response
    );
    ok(res, row, req.body.response === 'ACCEPTED' ? 'Thank you — the hospital has been notified' : 'Response recorded');
  })
);

// --------------------------------------------------------- donor identity ---

/**
 * Signed QR payload for a donor card. The donor may fetch their own; staff may
 * fetch it for a donor they are working with.
 */
router.get(
  '/donor/signature/:userId',
  auth,
  handle(async (req, res) => {
    const userId = parseInt(req.params.userId, 10);
    if (!Number.isInteger(userId) || userId < 1) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Invalid user id.' });
    }

    const staff = ['ADMIN', 'HOSPITAL', 'BLOOD_BANK'].includes(req.user.role);
    if (userId !== req.user.id && !staff) {
      return res.status(403).json({ status: 'error', code: 403, message: 'You can only fetch your own card.' });
    }

    const signed = signDonorId(userId);

    ok(res, {
      ...signed,
      qrContent: JSON.stringify({ payload: signed.payload, signature: signed.signature }),
      verifyEndpoint: `/api/donor/verify-signature?payload=${encodeURIComponent(signed.payload)}&signature=${signed.signature}`,
    }, 'Signed donor identity generated');
  })
);

/**
 * Public verification of a signed donor payload. Deliberately exposes only
 * whether the signature is valid and which donor it belongs to.
 */
router.get(
  '/donor/verify-signature',
  handle(async (req, res) => {
    const { payload, signature } = req.query;
    const result = verifyDonorId(payload, signature);

    if (!result.valid) {
      return res.status(400).json({ status: 'error', code: 400, message: result.reason, data: { valid: false } });
    }

    const donor = await query(
      `SELECT u.user_id, u.full_name, u.blood_group, u.district,
              (SELECT COUNT(*)::int FROM donation_records
               WHERE donor_user_id = u.user_id AND status = 'COMPLETED') AS donations
       FROM users u WHERE u.user_id = $1`,
      [result.donorId]
    );

    if (!donor.rows.length) {
      return res.status(404).json({ status: 'error', code: 404, message: 'Donor not found.' });
    }

    const d = donor.rows[0];
    ok(res, {
      valid: true,
      donorId: d.user_id,
      fullName: d.full_name,
      bloodGroup: d.blood_group,
      district: d.district,
      verifiedDonations: d.donations,
    }, 'Donor identity verified');
  })
);

// --------------------------------------------------------- demand forecast --

router.get(
  '/forecasts',
  auth,
  validateQuery(V.forecastQuery),
  handle(async (req, res) => {
    const q = req.validated.query || {};
    const horizonDays = q.horizonDays || 7;
    let rows = await Differentiators.listForecasts({
      horizonDays,
      district: q.district,
      bloodGroup: q.bloodGroup,
    });

    if (!rows.length && !q.bloodGroup) {
      const computed = await computeForecasts({ horizonDays, district: q.district || null });
      rows = computed.forecasts;
    }

    ok(res, { horizonDays, forecasts: rows }, 'Demand forecasts retrieved');
  })
);

module.exports = router;
