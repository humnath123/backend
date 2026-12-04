const express = require('express');
const router = express.Router();

const { query } = require('../Database/pg.js');
const { auth, checkRole } = require('../Middleware/auth');
const { validateQuery, validateBody, validateParams } = require('../Middleware/validate');
const V = require('../Validators/dashboards');
const BloodBank = require('../Models/bloodBank');
const HospitalOps = require('../Models/hospitalOps');
const { resolveBloodBank } = require('../Utils/tenant');
const { ok, paged, parsePaging, handle } = require('../Utils/responses');
const { toCsv, sendCsv } = require('../Utils/csv');
const { shortageForStock } = require('../services/forecasting');

/**
 * Blood bank dashboard: unit level stock with barcode / QR, a guarded status
 * machine, cold-chain logs, crossmatch, reservations, hospital supply requests
 * and the network transfer flow (shared with hospitals).
 */

router.use(auth, checkRole(['BLOOD_BANK', 'ADMIN']));

// ---------------------------------------------------------------- profile ---

router.get(
  '/profile',
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const row = await query(
      `SELECT b.id, b.name, b.operator_type, b.licence_number, b.phone, b.emergency_phone,
              b.street, b.latitude, b.longitude, b.district_id, b.org_id,
              o.verification_status
       FROM blood_banks b
       LEFT JOIN organizations o ON o.org_id = b.org_id
       WHERE b.id = $1`,
      [bank.id]
    );

    if (!row.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Blood bank not found.' });
    ok(res, row.rows[0], 'Blood bank profile retrieved');
  })
);

// ------------------------------------------------------------------ units ---

router.get(
  '/units',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const page = parsePaging(req);
    const filters = req.validated.query || {};

    const result = await BloodBank.listUnits(bank.id, {
      ...page,
      status: filters.status,
      bloodGroup: req.query.bloodGroup,
      component: req.query.component,
      expiringDays: req.query.expiringInDays ? parseInt(req.query.expiringInDays, 10) : null,
    });

    paged(res, result.rows, { ...page, total: result.total }, 'Blood units retrieved');
  })
);

router.post(
  '/units',
  validateBody(V.unitBody),
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const row = await BloodBank.createUnit(bank.id, req.user.id, req.body);

    ok(res, {
      id: row.id,
      unitCode: row.unit_code,
      barcode: row.barcode_value,
      qrPayload: row.qr_payload,
      bloodGroup: row.blood_group,
      component: row.component,
      collectionDate: row.collection_date,
      expiryDate: row.expiry_date,
      status: row.status,
    }, 'Unit recorded', 201);
  })
);

router.get(
  '/units/scan/:barcode',
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const unit = await BloodBank.findUnitByBarcode(bank.id, req.params.barcode);
    ok(res, unit, 'Unit found');
  })
);

router.get(
  '/units/expiring',
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 7, 1), 90);
    const units = await BloodBank.expiringUnits(bank.id, days);
    ok(res, units, `Units expiring within ${days} day(s)`);
  })
);

router.patch(
  '/units/:id/status',
  validateParams(V.idParam),
  validateBody(V.unitStatusBody),
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const unit = await BloodBank.updateUnitStatus(bank.id, req.validated.params.id, req.user.id, req.body);
    ok(res, unit, `Unit is now ${unit.status.toLowerCase()}`);
  })
);

router.post(
  '/units/:id/discard',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const unit = await BloodBank.updateUnitStatus(bank.id, req.validated.params.id, req.user.id, {
      status: 'DISCARDED',
      reason: req.body.reason || 'Discarded',
    });
    ok(res, unit, 'Unit discarded');
  })
);

router.get(
  '/inventory/components',
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    ok(res, await BloodBank.componentSummary(bank.id), 'Component stock retrieved');
  })
);

// ------------------------------------------------------------- cold chain ---

router.post(
  '/temperature',
  validateBody(V.temperatureBody),
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const row = await BloodBank.logTemperature(bank.id, req.user.id, req.body);
    ok(res, row, row.within_range ? 'Temperature logged' : 'Temperature logged — outside the safe range', 201);
  })
);

router.get(
  '/temperature',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const page = parsePaging(req, 50);

    const result = await BloodBank.listTemperatures(bank.id, {
      ...page,
      breachesOnly: req.query.breaches === 'true',
    });

    paged(res, result.rows, { ...page, total: result.total }, 'Temperature logs retrieved');
  })
);

// ------------------------------------------------------------- crossmatch ---

router.post(
  '/crossmatch',
  validateBody(V.crossmatchBody),
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const row = await BloodBank.createCrossmatch(bank.id, req.user.id, req.body);
    ok(res, row, `Crossmatch recorded: ${row.compatibility.toLowerCase()}`, 201);
  })
);

router.get(
  '/crossmatch',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const page = parsePaging(req);
    const result = await BloodBank.listCrossmatches(bank.id, page);
    paged(res, result.rows, { ...page, total: result.total }, 'Crossmatch records retrieved');
  })
);

// ----------------------------------------------------------- reservations ---

router.post(
  '/reservations',
  validateBody(V.reservationBody),
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const row = await BloodBank.createReservation(bank.id, req.user.id, req.body);
    ok(res, row, 'Stock reserved', 201);
  })
);

router.get(
  '/reservations',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const page = parsePaging(req);
    const result = await BloodBank.listReservations(bank.id, {
      ...page,
      status: (req.validated.query || {}).status,
    });
    paged(res, result.rows, { ...page, total: result.total }, 'Reservations retrieved');
  })
);

router.patch(
  '/reservations/:id',
  validateParams(V.idParam),
  validateBody(V.reservationDecision),
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const row = await BloodBank.decideReservation(bank.id, req.validated.params.id, req.user.id, req.body);
    ok(res, row, `Reservation ${row.status.toLowerCase()}`);
  })
);

// ------------------------------------------------------- supply requests ---

router.get(
  '/supply-requests',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const page = parsePaging(req);
    const result = await BloodBank.listSupplyRequests(bank.id, page);
    paged(res, result.rows, { ...page, total: result.total }, 'Hospital supply requests retrieved');
  })
);

// -------------------------------------------------------------- transfers ---

router.get(
  '/transfers',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const page = parsePaging(req);
    const result = await HospitalOps.listTransfers({
      type: 'BLOOD_BANK',
      id: bank.id,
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
    const bank = await resolveBloodBank(req);
    const row = await HospitalOps.createTransfer('BLOOD_BANK', bank.id, req.user.id, req.body);
    ok(res, row, 'Transfer requested', 201);
  })
);

router.patch(
  '/transfers/:id',
  validateParams(V.idParam),
  validateBody(V.transferDecision),
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const row = await HospitalOps.decideTransfer(req.validated.params.id, {
      type: 'BLOOD_BANK',
      id: bank.id,
      userId: req.user.id,
    }, req.body);
    ok(res, row, `Transfer ${row.status.toLowerCase()}`);
  })
);

// ------------------------------------------------------------- audit trail ---

router.get(
  '/audit-trail',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const page = parsePaging(req, 50);
    const result = await BloodBank.auditTrail(bank.id, page);

    if (req.query.format === 'csv') {
      return sendCsv(res, `bloodbank-audit-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(result.rows));
    }

    paged(res, result.rows, { ...page, total: result.total }, 'Inventory audit trail retrieved');
  })
);

// --------------------------------------------------------------- forecast ---

/**
 * Shortage forecast for this bank: predicted need per group for the horizon,
 * compared with the units actually on the shelf.
 */
router.get(
  '/forecast',
  validateQuery(V.forecastQuery),
  handle(async (req, res) => {
    const bank = await resolveBloodBank(req);
    const horizon = (req.validated.query || {}).horizonDays || 7;

    const capacity = await BloodBank.componentSummary(bank.id);
    const available = capacity.reduce((acc, row) => {
      acc[row.blood_group] = (acc[row.blood_group] || 0) + Number(row.available || 0);
      return acc;
    }, {});

    const shortages = await shortageForStock({ available, horizonDays: horizon });
    ok(res, { horizonDays: horizon, availableByGroup: available, shortages }, 'Shortage forecast generated');
  })
);

module.exports = router;
