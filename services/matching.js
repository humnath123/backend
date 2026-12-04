const { query } = require('../Database/pg.js');
const { httpError } = require('../Utils/httpError');
const differentiators = require('../Models/differentiators');

/**
 * Scored donor matching.
 *
 * The existing smart-match endpoint returns donors ordered only by distance.
 * This produces an explicit score with reasons, so a coordinator can see why one
 * donor ranks above another: proximity, eligibility, how often they have
 * responded to invitations, and whether they donated recently.
 */

const SCORE_WEIGHTS = {
  distance: 40,
  eligible: 20,
  responseRate: 20,
  availability: 10,
  sameDistrict: 10,
};

/**
 * @param {number} requestId
 * @param {{ radiusKm?: number, limit?: number }} [options]
 */
async function scoreRequest(requestId, { radiusKm = 200, limit = 50 } = {}) {
  const requestRes = await query(
    `SELECT br.request_id, br.blood_group, br.component, br.units_requested, br.priority,
            br.hospital_id, br.status, h.name AS hospital_name, h.latitude, h.longitude
     FROM blood_requests br
     LEFT JOIN hospitals h ON h.id = br.hospital_id
     WHERE br.request_id = $1`,
    [requestId]
  );

  if (!requestRes.rows.length) throw httpError(404, 'Blood request not found.');

  const request = requestRes.rows[0];
  const compatibleGroups = differentiators.donorGroupsFor(request.blood_group);

  let candidates = [];

  if (request.latitude != null && request.longitude != null) {
    candidates = await differentiators.eligibleDonors({
      bloodGroup: compatibleGroups,
      latitude: request.latitude,
      longitude: request.longitude,
      radiusKm,
      limit: 400,
    });
  } else {
    // No hospital coordinates: fall back to available donors by group only.
    const fallback = await query(
      `SELECT u.user_id, u.full_name, u.blood_group, u.mobile, u.district,
              u.last_donation_date, dp.next_eligible_date, NULL::float AS distance_km
       FROM users u
       LEFT JOIN donor_profiles dp ON dp.user_id = u.user_id
       WHERE u.role_id = 2 AND u.is_active = TRUE AND u.available_to_donate = 1
         AND u.blood_group = ANY($1::varchar[])
       LIMIT 400`,
      [compatibleGroups]
    );
    candidates = fallback.rows;
  }

  if (!candidates.length) {
    await differentiators.saveMatchScores(requestId, []);
    return { requestId, bloodGroup: request.blood_group, compatibleGroups, matches: [] };
  }

  const ids = candidates.map((c) => c.user_id);
  const history = await query(
    `SELECT user_id,
            COUNT(*)::int AS invited,
            COUNT(*) FILTER (WHERE responded = 1)::int AS responded,
            COUNT(*) FILTER (WHERE declined = 1)::int AS declined
     FROM donor_matches
     WHERE user_id = ANY($1::int[])
     GROUP BY user_id`,
    [ids]
  );

  const historyByUser = new Map(history.rows.map((r) => [r.user_id, r]));

  const scored = candidates.map((donor) => {
    const reasons = [];
    let score = 0;

    const distance = donor.distance_km === null ? null : Number(donor.distance_km);
    if (distance !== null) {
      const proximity = Math.max(0, SCORE_WEIGHTS.distance - distance * 1.6);
      score += proximity;
      reasons.push({ factor: 'distance', points: Number(proximity.toFixed(1)), detail: `${distance.toFixed(1)} km away` });
    }

    const nextEligible = donor.next_eligible_date ? new Date(donor.next_eligible_date) : null;
    const isEligible = !nextEligible || nextEligible <= new Date();
    if (isEligible) {
      score += SCORE_WEIGHTS.eligible;
      reasons.push({ factor: 'eligibility', points: SCORE_WEIGHTS.eligible, detail: 'Past the donation waiting period' });
    }

    const past = historyByUser.get(donor.user_id);
    if (past && past.invited > 0) {
      const rate = past.responded / past.invited;
      const points = Number((rate * SCORE_WEIGHTS.responseRate).toFixed(1));
      score += points;
      reasons.push({
        factor: 'responseHistory',
        points,
        detail: `Responded to ${past.responded} of ${past.invited} invitations`,
      });
      if (past.declined > 0) {
        const penalty = Math.min(past.declined * 3, 10);
        score -= penalty;
        reasons.push({ factor: 'declinedBefore', points: -penalty, detail: `Declined ${past.declined} time(s)` });
      }
    }

    if (donor.blood_group === request.blood_group) {
      score += SCORE_WEIGHTS.availability;
      reasons.push({ factor: 'exactGroup', points: SCORE_WEIGHTS.availability, detail: `Same group ${donor.blood_group}` });
    }

    return {
      donorUserId: donor.user_id,
      fullName: donor.full_name,
      bloodGroup: donor.blood_group,
      mobile: donor.mobile,
      district: donor.district,
      distanceKm: distance === null ? null : Number(distance.toFixed(2)),
      score: Number(Math.max(0, Math.min(100, score)).toFixed(1)),
      reasons,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, limit);

  await differentiators.saveMatchScores(requestId, top.map((s) => ({
    donorUserId: s.donorUserId,
    score: s.score,
    distanceKm: s.distanceKm,
    reasons: s.reasons,
  })));

  return {
    requestId,
    bloodGroup: request.blood_group,
    component: request.component,
    priority: request.priority,
    hospital: request.hospital_name,
    compatibleGroups,
    considered: scored.length,
    matches: top,
  };
}

module.exports = { scoreRequest, SCORE_WEIGHTS };
