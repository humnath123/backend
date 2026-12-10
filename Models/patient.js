const { query } = require('../Database/pg.js');
const { withTransaction } = require('../Utils/transaction');
const { httpError } = require('../Utils/httpError');
const { getNextEligibleDateFromDb, DEFAULT_DONATION_INTERVAL_DAYS, validateDonorEligibility } = require('../Utils/donorEligibility');

/**
 * Data access for the patient and donor dashboard: saved hospitals, emergency
 * contacts, donation appointments, privacy settings, the caller's own activity
 * trail, the donor responses to their requests, and nearby centres.
 *
 * Every function takes the user id from the verified JWT and filters by it, so
 * a wrong id can only ever return nothing rather than someone else's data.
 */

const runner = (client) => client || { query };

// ------------------------------------------------------------- favourites ---

async function listFavorites(userId) {
  const r = await query(
    `SELECT f.id, f.hospital_id, f.notify_on_shortage, f.created_at,
            h.name, h.phone, h.address, h.latitude, h.longitude,
            COALESCE(stock.available_units, 0)::int AS available_units
     FROM favorite_hospitals f
     JOIN hospitals h ON h.id = f.hospital_id
     LEFT JOIN LATERAL (
       SELECT COALESCE(SUM(available_quantity), 0) AS available_units
       FROM hospital_inventory
       WHERE hospital_id = f.hospital_id AND status = 'AVAILABLE'
     ) stock ON TRUE
     WHERE f.user_id = $1
     ORDER BY h.name`,
    [userId]
  );
  return r.rows;
}

async function addFavorite(userId, { hospitalId, notifyOnShortage = true }) {
  const hospital = await query('SELECT id, name FROM hospitals WHERE id = $1', [hospitalId]);
  if (!hospital.rows.length) throw httpError(404, 'Hospital not found.');

  const r = await query(
    `INSERT INTO favorite_hospitals (user_id, hospital_id, notify_on_shortage)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, hospital_id)
     DO UPDATE SET notify_on_shortage = EXCLUDED.notify_on_shortage
     RETURNING id, hospital_id, notify_on_shortage, created_at`,
    [userId, hospitalId, notifyOnShortage]
  );
  return { ...r.rows[0], name: hospital.rows[0].name };
}

async function removeFavorite(userId, hospitalId) {
  const r = await query(
    'DELETE FROM favorite_hospitals WHERE user_id = $1 AND hospital_id = $2',
    [userId, hospitalId]
  );
  if (!r.rowCount) throw httpError(404, 'That hospital is not in your saved list.');
  return { hospitalId, removed: true };
}

// ------------------------------------------------------ emergency contacts ---

async function listEmergencyContacts(userId) {
  const r = await query(
    `SELECT id, full_name, relation, phone, is_primary, created_at
     FROM emergency_contacts WHERE user_id = $1
     ORDER BY is_primary DESC, created_at`,
    [userId]
  );
  return r.rows;
}

/**
 * Create a contact. Only one contact can be primary, so promoting one demotes
 * the others inside the same transaction.
 */
async function createEmergencyContact(userId, data) {
  return withTransaction(async (client) => {
    if (data.isPrimary) {
      await client.query(
        'UPDATE emergency_contacts SET is_primary = FALSE WHERE user_id = $1 AND is_primary = TRUE',
        [userId]
      );
    } else {
      // The first contact a user adds becomes primary by default.
      const count = await client.query(
        'SELECT COUNT(*)::int AS total FROM emergency_contacts WHERE user_id = $1',
        [userId]
      );
      if (count.rows[0].total === 0) data.isPrimary = true;
    }

    const r = await client.query(
      `INSERT INTO emergency_contacts (user_id, full_name, relation, phone, is_primary)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, full_name, relation, phone, is_primary, created_at`,
      [userId, data.fullName, data.relation || null, data.phone, Boolean(data.isPrimary)]
    );
    return r.rows[0];
  });
}

async function updateEmergencyContact(userId, contactId, patch) {
  return withTransaction(async (client) => {
    const owned = await client.query(
      'SELECT id FROM emergency_contacts WHERE id = $1 AND user_id = $2',
      [contactId, userId]
    );
    if (!owned.rows.length) throw httpError(404, 'Emergency contact not found.');

    if (patch.isPrimary) {
      await client.query(
        'UPDATE emergency_contacts SET is_primary = FALSE WHERE user_id = $1 AND is_primary = TRUE AND id <> $2',
        [userId, contactId]
      );
    }

    const fields = [];
    const params = [];
    const map = { fullName: 'full_name', relation: 'relation', phone: 'phone', isPrimary: 'is_primary' };
    Object.entries(map).forEach(([key, column]) => {
      if (patch[key] !== undefined) {
        params.push(patch[key]);
        fields.push(`${column} = $${params.length}`);
      }
    });
    fields.push('updated_at = CURRENT_TIMESTAMP');

    params.push(contactId, userId);
    const r = await client.query(
      `UPDATE emergency_contacts SET ${fields.join(', ')}
       WHERE id = $${params.length - 1} AND user_id = $${params.length}
       RETURNING id, full_name, relation, phone, is_primary, created_at`,
      params
    );
    return r.rows[0];
  });
}

async function deleteEmergencyContact(userId, contactId) {
  const r = await query(
    'DELETE FROM emergency_contacts WHERE id = $1 AND user_id = $2',
    [contactId, userId]
  );
  if (!r.rowCount) throw httpError(404, 'Emergency contact not found.');
  return { contactId, removed: true };
}

// --------------------------------------------------------------- privacy ---

/**
 * Privacy settings with platform defaults filled in for users who never opened
 * the screen. The defaults match the app's previous behaviour.
 */
async function getPrivacy(userId) {
  const r = await query(
    `SELECT share_location, searchable_by_hospitals, allow_emergency_broadcast, show_in_leaderboard, updated_at
     FROM user_privacy_settings WHERE user_id = $1`,
    [userId]
  );
  if (r.rows.length) return r.rows[0];

  return {
    share_location: true,
    searchable_by_hospitals: true,
    allow_emergency_broadcast: true,
    show_in_leaderboard: true,
    updated_at: null,
  };
}

async function updatePrivacy(userId, patch) {
  const map = {
    shareLocation: 'share_location',
    searchableByHospitals: 'searchable_by_hospitals',
    allowEmergencyBroadcast: 'allow_emergency_broadcast',
    showInLeaderboard: 'show_in_leaderboard',
  };

  const columns = [];
  const params = [userId];
  Object.entries(map).forEach(([key, column]) => {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      columns.push(`${column} = $${params.length}`);
    }
  });

  if (!columns.length) return getPrivacy(userId);

  // Create the row first so the UPDATE below always has a target, then apply
  // only the fields the client actually sent.
  await query('INSERT INTO user_privacy_settings (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [userId]);
  const r = await query(
    `UPDATE user_privacy_settings SET ${columns.join(', ')}, updated_at = CURRENT_TIMESTAMP
     WHERE user_id = $1
     RETURNING share_location, searchable_by_hospitals, allow_emergency_broadcast, show_in_leaderboard, updated_at`,
    params
  );
  return r.rows[0];
}

// ---------------------------------------------------------- appointments ---

const APPOINTMENT_SELECT = `
  SELECT a.id, a.donor_user_id, a.hospital_id, a.blood_bank_id, a.camp_id,
         a.scheduled_at, a.slot_label, a.status, a.notes, a.cancel_reason,
         a.donation_record_id, a.created_at, a.updated_at,
         COALESCE(h.name, b.name, dc.title) AS venue_name,
         CASE WHEN a.hospital_id IS NOT NULL THEN 'HOSPITAL'
              WHEN a.blood_bank_id IS NOT NULL THEN 'BLOOD_BANK'
              ELSE 'CAMP' END AS venue_type
  FROM donation_appointments a
  LEFT JOIN hospitals h ON h.id = a.hospital_id
  LEFT JOIN blood_banks b ON b.id = a.blood_bank_id
  LEFT JOIN donation_camps dc ON dc.camp_id = a.camp_id
`;

/**
 * Donor eligibility: the later of the legacy last_donation_date + interval and
 * donor_profiles.next_eligible_date.
 * @param {import('pg').PoolClient} client
 * @param {number} userId
 * @returns {Promise<Date|null>}
 */
async function nextEligibleDate(client, userId) {
  const r = await client.query(
    `SELECT GREATEST(
              u.last_donation_date + ($2 || ' days')::interval,
              dp.next_eligible_date::timestamp
            ) AS next_eligible
     FROM users u
     LEFT JOIN donor_profiles dp ON dp.user_id = u.user_id
     WHERE u.user_id = $1`,
    [userId, DONATION_INTERVAL_DAYS]
  );
  return r.rows.length ? r.rows[0].next_eligible : null;
}

async function createAppointment(userId, data) {
  return withTransaction(async (client) => {
    const eligible = await nextEligibleDate(client, userId);
    if (eligible && new Date(eligible) > new Date(data.scheduledAt)) {
      throw httpError(409, `You can donate again from ${new Date(eligible).toISOString().slice(0, 10)}.`, {
        nextEligibleDate: new Date(eligible).toISOString(),
      });
    }

    try {
      const r = await client.query(
        `INSERT INTO donation_appointments
           (donor_user_id, hospital_id, blood_bank_id, camp_id, scheduled_at, slot_label, notes, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING')
         RETURNING id`,
        [
          userId,
          data.hospitalId || null,
          data.bloodBankId || null,
          data.campId || null,
          data.scheduledAt,
          data.slotLabel || null,
          data.notes || null,
        ]
      );
      const row = await client.query(`${APPOINTMENT_SELECT} WHERE a.id = $1`, [r.rows[0].id]);
      return row.rows[0];
    } catch (err) {
      // Partial unique index uq_appointments_slot
      if (err.code === '23505') throw httpError(409, 'That slot has just been taken. Please pick another time.');
      throw err;
    }
  });
}

async function listAppointments(userId, { limit, offset, status }) {
  const params = [userId];
  let where = 'WHERE a.donor_user_id = $1';
  if (status) {
    params.push(status);
    where += ` AND a.status = $${params.length}`;
  }

  const total = await query(`SELECT COUNT(*)::int AS total FROM donation_appointments a ${where}`, params);
  params.push(limit, offset);
  const rows = await query(
    `${APPOINTMENT_SELECT} ${where} ORDER BY a.scheduled_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

async function getAppointment(userId, appointmentId) {
  const r = await query(`${APPOINTMENT_SELECT} WHERE a.id = $1 AND a.donor_user_id = $2`, [appointmentId, userId]);
  if (!r.rows.length) throw httpError(404, 'Appointment not found.');
  return r.rows[0];
}

/**
 * Reschedule or cancel. Completed and cancelled appointments are final.
 */
async function updateAppointment(userId, appointmentId, patch) {
  return withTransaction(async (client) => {
    const current = await client.query(
      'SELECT id, status FROM donation_appointments WHERE id = $1 AND donor_user_id = $2 FOR UPDATE',
      [appointmentId, userId]
    );
    if (!current.rows.length) throw httpError(404, 'Appointment not found.');

    const status = current.rows[0].status;
    if (['COMPLETED', 'CANCELLED', 'NO_SHOW'].includes(status)) {
      throw httpError(409, `This appointment is already ${status.toLowerCase()}.`);
    }

    if (patch.cancelReason && !patch.scheduledAt) {
      await client.query(
        `UPDATE donation_appointments
         SET status = 'CANCELLED', cancel_reason = $3, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND donor_user_id = $2`,
        [appointmentId, userId, patch.cancelReason]
      );
    } else {
      if (patch.scheduledAt) {
        const eligible = await nextEligibleDate(client, userId);
        if (eligible && new Date(eligible) > new Date(patch.scheduledAt)) {
          throw httpError(409, 'That date is before your next eligible donation date.');
        }
      }

      const fields = [];
      const params = [];
      const map = { scheduledAt: 'scheduled_at', slotLabel: 'slot_label', notes: 'notes' };
      Object.entries(map).forEach(([key, column]) => {
        if (patch[key] !== undefined) {
          params.push(patch[key]);
          fields.push(`${column} = $${params.length}`);
        }
      });
      if (!fields.length) throw httpError(400, 'Nothing to update.');
      if (patch.scheduledAt) fields.push(`status = 'RESCHEDULED'`);
      fields.push('updated_at = CURRENT_TIMESTAMP');

      params.push(appointmentId, userId);
      try {
        await client.query(
          `UPDATE donation_appointments SET ${fields.join(', ')}
           WHERE id = $${params.length - 1} AND donor_user_id = $${params.length}`,
          params
        );
      } catch (err) {
        if (err.code === '23505') throw httpError(409, 'That slot has just been taken. Please pick another time.');
        throw err;
      }
    }

    const row = await client.query(`${APPOINTMENT_SELECT} WHERE a.id = $1`, [appointmentId]);
    return row.rows[0];
  });
}

// -------------------------------------------------------------- activity ---

async function listActivity(userId, { limit, offset }) {
  const total = await query('SELECT COUNT(*)::int AS total FROM audit_logs WHERE actor_id = $1', [userId]);
  const rows = await query(
    `SELECT log_id, entity_type, entity_id, action, change_date, created_at, new_values
     FROM audit_logs
     WHERE actor_id = $1
     ORDER BY COALESCE(created_at, change_date) DESC
     LIMIT $2 OFFSET $3`,
    [userId, limit, offset]
  );
  return { rows: rows.rows, total: total.rows[0].total };
}

// ----------------------------------------------------------- invitations ---

/**
 * Donor responses to the requests this user created, plus who was invited.
 */
async function listInvitations(userId, { limit, offset }) {
  const where = `
    FROM donor_matches dm
    JOIN blood_requests br ON br.request_id = dm.request_id
    JOIN users d ON d.user_id = dm.user_id
    WHERE br.created_by = $1
  `;

  const total = await query(`SELECT COUNT(*)::int AS total ${where}`, [userId]);
  const rows = await query(
    `SELECT dm.match_id, dm.request_id, dm.status, dm.responded, dm.declined,
            dm.created_at, br.blood_group, br.units_requested, br.priority,
            d.user_id AS donor_id, d.full_name AS donor_name, d.blood_group AS donor_blood_group,
            d.mobile AS donor_mobile, d.district AS donor_district
     ${where}
     ORDER BY dm.created_at DESC
     LIMIT $2 OFFSET $3`,
    [userId, limit, offset]
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

// ---------------------------------------------------------------- nearby ---

/**
 * Hospitals and blood banks around a point, with the units each currently has.
 * @param {{ latitude: number, longitude: number, radiusKm: number, limit: number }} params
 */
async function nearbyCentres({ latitude, longitude, radiusKm = 25, limit = 20 }) {
  const hospitals = await query(
    `SELECT * FROM (
       SELECT h.id, h.name, 'HOSPITAL' AS kind, h.phone, h.address, h.latitude, h.longitude,
              (6371 * acos(
                cos(radians($1)) * cos(radians(h.latitude)) * cos(radians(h.longitude) - radians($2)) +
                sin(radians($1)) * sin(radians(h.latitude))
              )) AS distance_km
       FROM hospitals h
       WHERE h.latitude IS NOT NULL AND h.longitude IS NOT NULL
     ) c
     WHERE distance_km <= $3
     ORDER BY distance_km
     LIMIT $4`,
    [latitude, longitude, radiusKm, limit]
  );

  const banks = await query(
    `SELECT * FROM (
       SELECT b.id, b.name, 'BLOOD_BANK' AS kind, b.phone, b.street AS address, b.latitude, b.longitude,
              (6371 * acos(
                cos(radians($1)) * cos(radians(b.latitude)) * cos(radians(b.longitude) - radians($2)) +
                sin(radians($1)) * sin(radians(b.latitude))
              )) AS distance_km
       FROM blood_banks b
       WHERE b.latitude IS NOT NULL AND b.longitude IS NOT NULL
     ) c
     WHERE distance_km <= $3
     ORDER BY distance_km
     LIMIT $4`,
    [latitude, longitude, radiusKm, limit]
  );

  const centres = [...hospitals.rows, ...banks.rows]
    .sort((a, b) => Number(a.distance_km) - Number(b.distance_km))
    .slice(0, limit);

  if (!centres.length) return [];

  const hospitalIds = centres.filter((c) => c.kind === 'HOSPITAL').map((c) => c.id);
  const bankIds = centres.filter((c) => c.kind === 'BLOOD_BANK').map((c) => c.id);

  const stock = await query(
    `SELECT 'HOSPITAL' AS kind, hospital_id AS ref_id, blood_group, component,
            available_quantity::int AS units
     FROM hospital_inventory
     WHERE status = 'AVAILABLE' AND hospital_id = ANY($1::int[])`,
    [hospitalIds.length ? hospitalIds : [-1]]
  ).catch(() => ({ rows: [] }));

  const bankStock = await query(
    `SELECT blood_bank_id AS ref_id, blood_group, component, COUNT(*)::int AS units
     FROM blood_units
     WHERE status = 'AVAILABLE' AND blood_bank_id = ANY($1::int[])
     GROUP BY blood_bank_id, blood_group, component`,
    [bankIds.length ? bankIds : [-1]]
  ).catch(() => ({ rows: [] }));

  const byRef = new Map();
  [...stock.rows.map((r) => ({ ...r, kind: 'HOSPITAL' })), ...bankStock.rows.map((r) => ({ ...r, kind: 'BLOOD_BANK' }))].forEach((row) => {
    const key = `${row.kind}:${row.ref_id}`;
    if (!byRef.has(key)) byRef.set(key, []);
    byRef.get(key).push({ bloodGroup: row.blood_group, component: row.component, units: row.units });
  });

  return centres.map((c) => ({
    ...c,
    distanceKm: Number(c.distance_km),
    stock: byRef.get(`${c.kind}:${c.id}`) || [],
  }));
}

// ------------------------------------------------- hospital-side queue -----

/**
 * Appointments booked at this hospital, for the clinic desk.
 */
async function listHospitalAppointments(hospitalId, { limit, offset, status, date }) {
  const params = [hospitalId];
  const conditions = ['a.hospital_id = $1'];

  if (status) {
    params.push(status);
    conditions.push(`a.status = $${params.length}`);
  }
  if (date) {
    params.push(date);
    conditions.push(`a.scheduled_at::date = $${params.length}`);
  }

  const where = `WHERE ${conditions.join(' AND ')}`;
  const total = await query(
    `SELECT COUNT(*)::int AS total FROM donation_appointments a ${where}`,
    params
  );

  params.push(limit, offset);
  const rows = await query(
    `SELECT a.id, a.donor_user_id, a.scheduled_at, a.slot_label, a.status, a.notes,
            a.donation_record_id, u.full_name AS donor_name, u.blood_group, u.mobile,
            u.last_donation_date
     FROM donation_appointments a
     JOIN users u ON u.user_id = a.donor_user_id
     ${where}
     ORDER BY a.scheduled_at
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

/**
 * Move an appointment through the clinic's side of the flow.
 *
 * COMPLETE writes the donation record and links it, so the donor's history,
 * certificate eligibility and next-eligible date all follow from one action.
 *
 * @param {number} hospitalId
 * @param {number} appointmentId
 * @param {'CONFIRM'|'COMPLETE'|'NO_SHOW'|'CANCEL'} action
 * @param {{ note?: string, actorId: number }} options
 */
async function setAppointmentStatus(hospitalId, appointmentId, action, { note, actorId }) {
  return withTransaction(async (client) => {
    const current = await client.query(
      `SELECT a.*, u.last_donation_date
       FROM donation_appointments a
       JOIN users u ON u.user_id = a.donor_user_id
       WHERE a.id = $1 AND a.hospital_id = $2
       FOR UPDATE`,
      [appointmentId, hospitalId]
    );
    if (!current.rows.length) throw httpError(404, 'Appointment not found.');

    const appointment = current.rows[0];

    if (['COMPLETED', 'CANCELLED', 'NO_SHOW'].includes(appointment.status)) {
      throw httpError(409, `This appointment is already ${appointment.status.toLowerCase()}.`);
    }

    const map = {
      CONFIRM: 'CONFIRMED',
      COMPLETE: 'COMPLETED',
      NO_SHOW: 'NO_SHOW',
      CANCEL: 'CANCELLED',
    };
    const nextStatus = map[action];

    let donationRecordId = appointment.donation_record_id;

    if (action === 'COMPLETE' && !donationRecordId) {
      const donor = await client.query(
        'SELECT blood_group FROM users WHERE user_id = $1',
        [appointment.donor_user_id]
      );

      const record = await client.query(
        `INSERT INTO donation_records
           (request_id, donor_user_id, blood_group, component, units,
            donation_date, status, verified_by, verified_at)
         VALUES (NULL, $1, $2, 'WHOLE_BLOOD', 1, CURRENT_TIMESTAMP, 'COMPLETED', $3, CURRENT_TIMESTAMP)
         RETURNING donation_id`,
        [appointment.donor_user_id, donor.rows[0].blood_group, actorId]
      );
      donationRecordId = record.rows[0].donation_id;

      await client.query(
        `UPDATE users
         SET last_donation_date = CURRENT_DATE, available_to_donate = 0
         WHERE user_id = $1`,
        [appointment.donor_user_id]
      );
    }

    const updated = await client.query(
      `UPDATE donation_appointments
       SET status = $1, notes = COALESCE($2, notes),
           donation_record_id = COALESCE($3, donation_record_id),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4 AND hospital_id = $5
       RETURNING id, status, donation_record_id, updated_at`,
      [nextStatus, note || null, donationRecordId, appointmentId, hospitalId]
    );

    return updated.rows[0];
  });
}

module.exports = {
  DONATION_INTERVAL_DAYS,
  listFavorites,
  addFavorite,
  removeFavorite,
  listEmergencyContacts,
  createEmergencyContact,
  updateEmergencyContact,
  deleteEmergencyContact,
  getPrivacy,
  updatePrivacy,
  createAppointment,
  listAppointments,
  getAppointment,
  updateAppointment,
  listActivity,
  listInvitations,
  nearbyCentres,
  nextEligibleDate,
  listHospitalAppointments,
  setAppointmentStatus,
};
