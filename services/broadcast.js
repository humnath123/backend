const { query } = require('../Database/pg.js');
const { httpError } = require('../Utils/httpError');
const differentiators = require('../Models/differentiators');
const platformOps = require('../Models/platformOps');

/**
 * Emergency blood broadcast.
 *
 * Selects compatible, available, opted-in donors around the hospital and invites
 * them in a persisted wave, so the app can show "who was contacted and who
 * answered" instead of a fire-and-forget push.
 *
 * Each recipient also gets an in-app notification row, which is what the app
 * already polls; a failed notification never fails the broadcast.
 */

const CLOSED_REQUEST_STATUSES = ['FULFILLED', 'CANCELLED', 'EXPIRED', 'COMPLETED'];

/**
 * @param {Object} params
 * @param {number} params.requestId
 * @param {number} params.userId Caller (recorded as the broadcast creator)
 * @param {number} [params.radiusKm]
 * @returns {Promise<Object>}
 */
async function broadcastRequest({ requestId, userId, radiusKm }) {
  const requestRes = await query(
    `SELECT br.request_id, br.blood_group, br.component, br.units_requested, br.priority, br.status,
            br.hospital_id, h.name AS hospital_name, h.latitude, h.longitude
     FROM blood_requests br
     LEFT JOIN hospitals h ON h.id = br.hospital_id
     WHERE br.request_id = $1`,
    [requestId]
  );

  if (!requestRes.rows.length) throw httpError(404, 'Blood request not found.');

  const request = requestRes.rows[0];
  if (CLOSED_REQUEST_STATUSES.includes(request.status)) {
    throw httpError(409, `This request is already ${request.status.toLowerCase()}.`);
  }
  if (request.latitude == null || request.longitude == null) {
    throw httpError(409, 'The hospital has no coordinates, so nearby donors cannot be selected.', {
      hospitalId: request.hospital_id,
    });
  }

  const configuredRadius = await platformOps.getSetting('broadcast_radius_km', 20);
  const radius = radiusKm || Number(configuredRadius) || 20;

  const groups = differentiators.donorGroupsFor(request.blood_group);
  const donors = await differentiators.eligibleDonors({
    bloodGroup: groups,
    latitude: request.latitude,
    longitude: request.longitude,
    radiusKm: radius,
  });

  const broadcast = await differentiators.createBroadcast({
    requestId,
    bloodGroup: request.blood_group,
    radiusKm: radius,
    createdBy: userId,
  });

  const invited = await differentiators.addRecipients(broadcast.id, donors);

  // Best effort in-app notifications.
  for (const donor of donors) {
    await query(
      `INSERT INTO notifications (user_id, type, title, body, priority, data)
       VALUES ($1, 'BLOOD_REQUEST', $2, $3, 'URGENT', $4::jsonb)`,
      [
        donor.user_id,
        `Urgent: ${request.blood_group} needed`,
        `${request.blood_group} blood is needed at ${request.hospital_name || 'a hospital'}, ` +
          `${Number(donor.distance_km).toFixed(1)} km from you.`,
        JSON.stringify({
          requestId,
          broadcastId: broadcast.id,
          bloodGroup: request.blood_group,
          component: request.component,
          distanceKm: Number(donor.distance_km),
        }),
      ]
    ).catch(() => {});
  }

  return {
    broadcastId: broadcast.id,
    requestId,
    bloodGroup: request.blood_group,
    radiusKm: radius,
    compatibleGroups: groups,
    candidatesFound: donors.length,
    invited,
  };
}

module.exports = { broadcastRequest, CLOSED_REQUEST_STATUSES };
