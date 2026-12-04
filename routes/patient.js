const express = require('express');
const router = express.Router();

const { auth, checkRole } = require('../Middleware/auth');
const { validateQuery, validateBody, validateParams } = require('../Middleware/validate');
const V = require('../Validators/dashboards');
const Patient = require('../Models/patient');
const { ok, paged, parsePaging, handle } = require('../Utils/responses');

/**
 * Patient and donor dashboard routes.
 *
 * Mounted at /api. Everything here is scoped to the caller's own user id taken
 * from the JWT; appointment reads and writes additionally verify ownership in
 * Models/patient.js.
 */

const anyRole = ['ADMIN', 'CUSTOMER', 'HOSPITAL', 'NGO', 'BLOOD_BANK', 'ORGANIZATION', 'BUSINESS'];

// ----------------------------------------------------------- favourites ---

router.get(
  '/customer/favorites',
  auth,
  handle(async (req, res) => {
    const rows = await Patient.listFavorites(req.user.id);
    ok(res, rows.map((row) => ({
      hospitalId: row.hospital_id,
      name: row.name,
      phone: row.phone,
      address: row.address,
      latitude: row.latitude,
      longitude: row.longitude,
      notifyOnShortage: row.notify_on_shortage,
      availableUnits: row.available_units,
      savedAt: row.created_at,
    })), 'Saved hospitals retrieved');
  })
);

router.post(
  '/customer/favorites',
  auth,
  validateBody(V.favoriteBody),
  handle(async (req, res) => {
    const row = await Patient.addFavorite(req.user.id, req.body);
    ok(res, row, 'Hospital saved', 201);
  })
);

router.delete(
  '/customer/favorites/:id',
  auth,
  validateParams(V.idParam),
  handle(async (req, res) => {
    const result = await Patient.removeFavorite(req.user.id, req.validated.params.id);
    ok(res, result, 'Hospital removed from saved list');
  })
);

// --------------------------------------------------- emergency contacts ---

router.get(
  '/customer/emergency-contacts',
  auth,
  handle(async (req, res) => {
    const rows = await Patient.listEmergencyContacts(req.user.id);
    ok(res, rows.map((row) => ({
      id: row.id,
      fullName: row.full_name,
      relation: row.relation,
      phone: row.phone,
      isPrimary: row.is_primary,
      createdAt: row.created_at,
    })), 'Emergency contacts retrieved');
  })
);

router.post(
  '/customer/emergency-contacts',
  auth,
  validateBody(V.emergencyContactBody),
  handle(async (req, res) => {
    const row = await Patient.createEmergencyContact(req.user.id, req.body);
    ok(res, row, 'Emergency contact added', 201);
  })
);

router.put(
  '/customer/emergency-contacts/:id',
  auth,
  validateParams(V.idParam),
  validateBody(V.emergencyContactUpdate),
  handle(async (req, res) => {
    const row = await Patient.updateEmergencyContact(req.user.id, req.validated.params.id, req.body);
    ok(res, row, 'Emergency contact updated');
  })
);

router.delete(
  '/customer/emergency-contacts/:id',
  auth,
  validateParams(V.idParam),
  handle(async (req, res) => {
    const result = await Patient.deleteEmergencyContact(req.user.id, req.validated.params.id);
    ok(res, result, 'Emergency contact removed');
  })
);

// ---------------------------------------------------------- appointments ---

router.get(
  '/customer/appointments',
  auth,
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const page = parsePaging(req);
    const result = await Patient.listAppointments(req.user.id, {
      ...page,
      status: (req.validated.query || {}).status,
    });

    paged(res, result.rows.map((row) => ({
      id: row.id,
      venueType: row.venue_type,
      venueName: row.venue_name,
      hospitalId: row.hospital_id,
      bloodBankId: row.blood_bank_id,
      campId: row.camp_id,
      scheduledAt: row.scheduled_at,
      slotLabel: row.slot_label,
      status: row.status,
      notes: row.notes,
      cancelReason: row.cancel_reason,
      donationRecordId: row.donation_record_id,
      createdAt: row.created_at,
    })), { ...page, total: result.total }, 'Appointments retrieved');
  })
);

router.post(
  '/customer/appointments',
  auth,
  validateBody(V.appointmentBody),
  handle(async (req, res) => {
    const row = await Patient.createAppointment(req.user.id, req.body);
    ok(res, row, 'Appointment booked', 201);
  })
);

router.get(
  '/customer/appointments/:id',
  auth,
  validateParams(V.idParam),
  handle(async (req, res) => {
    const row = await Patient.getAppointment(req.user.id, req.validated.params.id);
    ok(res, row, 'Appointment retrieved');
  })
);

/**
 * Reschedule (send scheduledAt) or cancel (send cancelReason).
 */
router.patch(
  '/customer/appointments/:id',
  auth,
  validateParams(V.idParam),
  validateBody(V.appointmentUpdate),
  handle(async (req, res) => {
    const row = await Patient.updateAppointment(req.user.id, req.validated.params.id, req.body);
    ok(res, row, req.body.cancelReason && !req.body.scheduledAt ? 'Appointment cancelled' : 'Appointment updated');
  })
);

// --------------------------------------------------------------- privacy ---

router.get(
  '/customer/privacy',
  auth,
  handle(async (req, res) => {
    const row = await Patient.getPrivacy(req.user.id);
    ok(res, {
      shareLocation: row.share_location,
      searchableByHospitals: row.searchable_by_hospitals,
      allowEmergencyBroadcast: row.allow_emergency_broadcast,
      showInLeaderboard: row.show_in_leaderboard,
      updatedAt: row.updated_at,
    }, 'Privacy settings retrieved');
  })
);

router.put(
  '/customer/privacy',
  auth,
  validateBody(V.privacyBody),
  handle(async (req, res) => {
    const row = await Patient.updatePrivacy(req.user.id, req.body);
    ok(res, {
      shareLocation: row.share_location,
      searchableByHospitals: row.searchable_by_hospitals,
      allowEmergencyBroadcast: row.allow_emergency_broadcast,
      showInLeaderboard: row.show_in_leaderboard,
      updatedAt: row.updated_at,
    }, 'Privacy settings updated');
  })
);

// -------------------------------------------------------------- activity ---

router.get(
  '/customer/activity',
  auth,
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const page = parsePaging(req, 30);
    const result = await Patient.listActivity(req.user.id, page);
    paged(res, result.rows.map((row) => ({
      id: row.audit_id,
      entityType: row.entity_type,
      entityId: row.entity_id,
      action: row.action,
      at: row.created_at || row.change_date,
      details: row.new_values,
    })), { ...page, total: result.total }, 'Activity retrieved');
  })
);

// ------------------------------------------------------------ invitations ---

router.get(
  '/customer/invitations',
  auth,
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const page = parsePaging(req, 30);
    const result = await Patient.listInvitations(req.user.id, page);
    paged(res, result.rows.map((row) => ({
      matchId: row.match_id,
      requestId: row.request_id,
      bloodGroup: row.blood_group,
      unitsRequested: row.units_requested,
      priority: row.priority,
      status: row.status,
      responded: Boolean(row.responded),
      declined: Boolean(row.declined),
      invitedAt: row.created_at,
      donor: {
        userId: row.donor_id,
        fullName: row.donor_name,
        bloodGroup: row.donor_blood_group,
        mobile: row.donor_mobile,
        district: row.donor_district,
      },
    })), { ...page, total: result.total }, 'Donor responses retrieved');
  })
);

// ---------------------------------------------------------------- nearby ---

router.get(
  '/customer/nearby',
  auth,
  validateQuery(V.nearbyQuery),
  handle(async (req, res) => {
    const query = req.validated.query;
    const centres = await Patient.nearbyCentres({
      latitude: query.latitude,
      longitude: query.longitude,
      radiusKm: query.radiusKm,
      limit: query.limit,
    });

    ok(res, centres, 'Nearby hospitals and blood banks retrieved');
  })
);

// ------------------------------------------------------------ eligibility ---

/**
 * Donor eligibility in one call: last donation, next eligible date, waiting
 * days left, and whether the caller can book today.
 */
router.get(
  '/customer/eligibility',
  auth,
  checkRole(anyRole),
  handle(async (req, res) => {
    const pool = require('../Database/pg.js').getPool();
    const result = await pool.query(
      `SELECT u.last_donation_date, dp.next_eligible_date,
              (SELECT MAX(collection_date) FROM donation_records
               WHERE donor_user_id = u.user_id AND status = 'COMPLETED') AS last_collection,
              (SELECT COUNT(*)::int FROM donation_records
               WHERE donor_user_id = u.user_id AND status = 'COMPLETED') AS total_donations
       FROM users u
       LEFT JOIN donor_profiles dp ON dp.user_id = u.user_id
       WHERE u.user_id = $1`,
      [req.user.id]
    );

    const intervalDays = Patient.DONATION_INTERVAL_DAYS;
    const row = result.rows[0] || {};
    const last = row.last_collection || row.last_donation_date;

    const byInterval = last ? new Date(new Date(last).getTime() + intervalDays * 864e5) : null;
    const byProfile = row.next_eligible_date ? new Date(row.next_eligible_date) : null;
    const nextEligible = [byInterval, byProfile].filter(Boolean).sort((a, b) => b - a)[0] || null;

    const daysLeft = nextEligible
      ? Math.max(0, Math.ceil((nextEligible.getTime() - Date.now()) / 864e5))
      : 0;

    ok(res, {
      lastDonationDate: last || null,
      nextEligibleDate: nextEligible ? nextEligible.toISOString() : null,
      daysRemaining: daysLeft,
      canDonateToday: daysLeft === 0,
      totalDonations: row.total_donations || 0,
      intervalDays,
    }, 'Eligibility calculated');
  })
);

module.exports = router;
