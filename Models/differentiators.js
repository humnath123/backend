const { query } = require('../Database/pg.js');
const { httpError } = require('../Utils/httpError');
const { getEligibilitySqlFragment, DEFAULT_DONATION_INTERVAL_DAYS } = require('../Utils/donorEligibility');

/**
 * Data access for the features that distinguish eBlood: demand forecasting,
 * scored donor matching, the connected stock network and emergency broadcasts.
 */

// ------------------------------------------------------- forecasts --------

async function saveForecasts(rows) {
  if (!rows.length) return 0;

  let saved = 0;
  for (const row of rows) {
    await query(
      `INSERT INTO demand_forecasts
         (district, blood_group, horizon_days, predicted_units, confidence, basis, generated_day)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, CURRENT_DATE)
       ON CONFLICT (district, blood_group, horizon_days, generated_day)
       DO UPDATE SET predicted_units = EXCLUDED.predicted_units,
                     confidence = EXCLUDED.confidence,
                     basis = EXCLUDED.basis,
                     generated_at = CURRENT_TIMESTAMP`,
      [row.district, row.bloodGroup, row.horizonDays, row.predictedUnits, row.confidence, JSON.stringify(row.basis)]
    );
    saved += 1;
  }
  return saved;
}

async function listForecasts({ horizonDays = 7, district, bloodGroup }) {
  const params = [horizonDays];
  const where = ['horizon_days = $1', 'generated_day = CURRENT_DATE'];

  if (district) {
    params.push(district);
    where.push(`district = $${params.length}`);
  }
  if (bloodGroup) {
    params.push(bloodGroup);
    where.push(`blood_group = $${params.length}`);
  }

  const r = await query(
    `SELECT district, blood_group, horizon_days, predicted_units, confidence, basis, generated_at
     FROM demand_forecasts
     WHERE ${where.join(' AND ')}
     ORDER BY predicted_units DESC`,
    params
  );
  return r.rows;
}

// --------------------------------------------------------- matching --------

async function saveMatchScores(requestId, scores) {
  let saved = 0;
  for (const s of scores) {
    await query(
      `INSERT INTO donor_match_scores (request_id, donor_user_id, score, distance_km, reasons)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (request_id, donor_user_id)
       DO UPDATE SET score = EXCLUDED.score, distance_km = EXCLUDED.distance_km,
                     reasons = EXCLUDED.reasons, computed_at = CURRENT_TIMESTAMP`,
      [requestId, s.donorUserId, s.score, s.distanceKm, JSON.stringify(s.reasons)]
    );
    saved += 1;
  }
  return saved;
}

async function topMatches(requestId, limit = 20) {
  const r = await query(
    `SELECT m.donor_user_id, m.score, m.distance_km, m.reasons, m.computed_at,
            u.full_name, u.blood_group, u.district, u.mobile, u.available_to_donate
     FROM donor_match_scores m
     JOIN users u ON u.user_id = m.donor_user_id
     WHERE m.request_id = $1
     ORDER BY m.score DESC
     LIMIT $2`,
    [requestId, limit]
  );
  return r.rows;
}

// ----------------------------------------------------------- network --------

/**
 * Stock available across the network for one blood group, nearest first.
 * Blood banks are counted per unit, hospitals per aggregate row.
 */
async function networkStock({ bloodGroup, component, latitude, longitude, radiusKm = 100, surplusOnly = true }) {
  const banks = await query(
    `SELECT * FROM (
       SELECT b.id, b.name, 'BLOOD_BANK' AS kind, b.phone, b.street AS address, b.latitude, b.longitude,
              COUNT(u.id)::int AS available_units,
              MIN(u.expiry_date) AS nearest_expiry,
              (6371 * acos(
                cos(radians($3)) * cos(radians(b.latitude)) * cos(radians(b.longitude) - radians($4)) +
                sin(radians($3)) * sin(radians(b.latitude))
              )) AS distance_km
       FROM blood_banks b
       JOIN blood_units u ON u.blood_bank_id = b.id AND u.status = 'AVAILABLE'
       WHERE u.blood_group = $1 AND u.component = $2
         AND b.latitude IS NOT NULL AND b.longitude IS NOT NULL
       GROUP BY b.id, b.name, b.phone, b.street, b.latitude, b.longitude
     ) t
     WHERE distance_km <= $5
     ORDER BY distance_km`,
    [bloodGroup, component, latitude, longitude, radiusKm]
  );

  const hospitals = await query(
    `SELECT * FROM (
       SELECT h.id, h.name, 'HOSPITAL' AS kind, h.phone, h.address, h.latitude, h.longitude,
              i.available_quantity::int AS available_units,
              i.nearest_expiry_date AS nearest_expiry,
              (6371 * acos(
                cos(radians($3)) * cos(radians(h.latitude)) * cos(radians(h.longitude) - radians($4)) +
                sin(radians($3)) * sin(radians(h.latitude))
              )) AS distance_km
       FROM hospitals h
       JOIN hospital_inventory i
         ON i.hospital_id = h.id AND i.blood_group = $1 AND i.component = $2 AND i.status = 'AVAILABLE'
       WHERE h.latitude IS NOT NULL AND h.longitude IS NOT NULL
     ) t
     WHERE distance_km <= $5
     ORDER BY distance_km`,
    [bloodGroup, component, latitude, longitude, radiusKm]
  );

  const all = [...banks.rows, ...hospitals.rows]
    .filter((row) => (surplusOnly ? Number(row.available_units) > 0 : true))
    .sort((a, b) => {
      const distance = Number(a.distance_km) - Number(b.distance_km);
      return distance !== 0 ? distance : Number(b.available_units) - Number(a.available_units);
    });

  return all.map((row) => ({ ...row, distanceKm: Number(row.distance_km) }));
}

// --------------------------------------------------------- broadcasts ------

/**
 * Donors eligible for an emergency broadcast: compatible group, available,
 * within the radius, opted in to broadcasts, and not currently in the waiting
 * period.
 *
 * Compatibility uses the recipient table (who can receive which group).
 */
async function eligibleDonors({ bloodGroup, latitude, longitude, radiusKm, limit = 200 }) {
  const r = await query(
    `SELECT * FROM (
       SELECT u.user_id, u.full_name, u.blood_group, u.mobile, u.district,
              u.last_donation_date,
              dp.next_eligible_date,
              (6371 * acos(
                cos(radians($2)) * cos(radians(u.gps_lat)) * cos(radians(u.gps_lng) - radians($3)) +
                sin(radians($2)) * sin(radians(u.gps_lat))
              )) AS distance_km
       FROM users u
       LEFT JOIN donor_profiles dp ON dp.user_id = u.user_id
       LEFT JOIN user_privacy_settings ps ON ps.user_id = u.user_id
       WHERE u.role_id = 2
         AND u.is_active = 1
         AND u.available_to_donate = 1
         AND u.gps_lat IS NOT NULL AND u.gps_lng IS NOT NULL
         AND u.blood_group = ANY($1::varchar[])
         AND COALESCE(ps.allow_emergency_broadcast, TRUE) = TRUE
         AND COALESCE(ps.share_location, TRUE) = TRUE
         AND (${getEligibilitySqlFragment('u', DEFAULT_DONATION_INTERVAL_DAYS)})
     ) candidates
     WHERE distance_km <= $4
     ORDER BY distance_km
     LIMIT $5`,
    [bloodGroup, latitude, longitude, radiusKm, limit]
  );
  return r.rows;
}

/**
 * Which recipient groups a patient group can receive from. Kept here so the
 * matching rules live in one place.
 */
function donorGroupsFor(recipientGroup) {
  const map = {
    'A+': ['A+', 'A-', 'O+', 'O-'],
    'A-': ['A-', 'O-'],
    'B+': ['B+', 'B-', 'O+', 'O-'],
    'B-': ['B-', 'O-'],
    'AB+': ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'],
    'AB-': ['A-', 'B-', 'AB-', 'O-'],
    'O+': ['O+', 'O-'],
    'O-': ['O-'],
  };
  return map[recipientGroup] || [recipientGroup];
}

async function createBroadcast({ requestId, bloodGroup, radiusKm, createdBy }) {
  const r = await query(
    `INSERT INTO emergency_broadcasts (request_id, blood_group, radius_km, wave, created_by)
     VALUES ($1, $2, $3, 1, $4)
     ON CONFLICT (request_id) DO UPDATE
       SET radius_km = EXCLUDED.radius_km, status = 'ACTIVE', closed_at = NULL
     RETURNING *`,
    [requestId, bloodGroup, radiusKm, createdBy]
  );
  return r.rows[0];
}

async function addRecipients(broadcastId, donors) {
  let added = 0;
  for (const donor of donors) {
    const r = await query(
      `INSERT INTO emergency_broadcast_recipients (broadcast_id, donor_user_id, distance_km, status)
       VALUES ($1, $2, $3, 'SENT')
       ON CONFLICT (broadcast_id, donor_user_id) DO NOTHING
       RETURNING id`,
      [broadcastId, donor.user_id, donor.distance_km]
    );
    if (r.rowCount) added += 1;
  }
  return added;
}

async function getBroadcast(requestId) {
  const broadcast = await query('SELECT * FROM emergency_broadcasts WHERE request_id = $1', [requestId]);
  if (!broadcast.rows.length) throw httpError(404, 'No broadcast for this request.');

  const recipients = await query(
    `SELECT r.id, r.donor_user_id, r.distance_km, r.status, r.responded_at,
            u.full_name, u.blood_group, u.mobile
     FROM emergency_broadcast_recipients r
     JOIN users u ON u.user_id = r.donor_user_id
     WHERE r.broadcast_id = $1
     ORDER BY r.distance_km`,
    [broadcast.rows[0].id]
  );

  const counts = recipients.rows.reduce((acc, row) => {
    acc[row.status] = (acc[row.status] || 0) + 1;
    return acc;
  }, {});

  return { ...broadcast.rows[0], recipients: recipients.rows, counts };
}

async function respondToBroadcast(broadcastId, donorUserId, response) {
  const r = await query(
    `UPDATE emergency_broadcast_recipients
     SET status = $1, responded_at = CURRENT_TIMESTAMP
     WHERE broadcast_id = $2 AND donor_user_id = $3
     RETURNING id, status, responded_at`,
    [response, broadcastId, donorUserId]
  );
  if (!r.rowCount) throw httpError(404, 'You were not invited to this broadcast.');
  return r.rows[0];
}

async function broadcastsForDonor(donorUserId, { limit, offset }) {
  const total = await query(
    'SELECT COUNT(*)::int AS total FROM emergency_broadcast_recipients WHERE donor_user_id = $1',
    [donorUserId]
  );

  const rows = await query(
    `SELECT r.status, r.distance_km, r.created_at, b.id AS broadcast_id, b.request_id,
            b.blood_group, b.radius_km, br.priority, br.units_requested, h.name AS hospital_name
     FROM emergency_broadcast_recipients r
     JOIN emergency_broadcasts b ON b.id = r.broadcast_id
     JOIN blood_requests br ON br.request_id = b.request_id
     LEFT JOIN hospitals h ON h.id = br.hospital_id
     WHERE r.donor_user_id = $1
     ORDER BY r.created_at DESC
     LIMIT $2 OFFSET $3`,
    [donorUserId, limit, offset]
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

module.exports = {
  saveForecasts,
  listForecasts,
  saveMatchScores,
  topMatches,
  networkStock,
  eligibleDonors,
  donorGroupsFor,
  createBroadcast,
  addRecipients,
  getBroadcast,
  respondToBroadcast,
  broadcastsForDonor,
};
