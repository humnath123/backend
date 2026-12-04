const { query } = require('../Database/pg.js');
const { withTransaction } = require('../Utils/transaction');
const { httpError } = require('../Utils/httpError');

/**
 * NGO and organization dashboard data access.
 *
 * Camps are owned through donation_camps.organizer_id (a users row) plus
 * organizer_type, so an NGO's camps are the ones organised by its own users.
 * That predicate is built once in NGO_CAMP_OWNER and reused everywhere.
 */

/**
 * SQL fragment: camps organised by the users of this NGO.
 * Expects the NGO owner user id as $n.
 */
const NGO_CAMP_OWNER = `(
  c.organizer_type = 'NGO' AND (
    c.organizer_id = $1
    OR c.organizer_id IN (SELECT u.user_id FROM users u WHERE u.org_id = (SELECT ng.org_id FROM ngos ng WHERE ng.id = $2))
  )
)`;

// ------------------------------------------------------------- volunteer ---

async function listVolunteers(ngo, campId) {
  const params = [campId];
  const r = await query(
    `SELECT v.id, v.camp_id, v.user_id, v.role, v.status, v.hours_logged, v.created_at,
            u.full_name, u.email, u.mobile, c.title AS camp_title
     FROM camp_volunteers v
     JOIN users u ON u.user_id = v.user_id
     LEFT JOIN donation_camps c ON c.camp_id = v.camp_id
     WHERE v.camp_id = $1
     ORDER BY v.created_at`,
    params
  );
  return r.rows;
}

async function assertCampOwned(ngo, campId) {
  // NGO_CAMP_OWNER binds $1 (organiser user id) and $2 (ngo id), so the camp id
  // has to be $3.
  const r = await query(
    `SELECT c.camp_id, c.title FROM donation_camps c
     WHERE c.camp_id = $3 AND ${NGO_CAMP_OWNER}`,
    [ngo.userId, ngo.id, campId]
  );
  if (!r.rows.length) throw httpError(404, 'Camp not found for this NGO.');
  return r.rows[0];
}

async function addVolunteer(ngo, campId, { userId, role }) {
  await assertCampOwned(ngo, campId);

  const user = await query('SELECT user_id, full_name FROM users WHERE user_id = $1', [userId]);
  if (!user.rows.length) throw httpError(404, 'User not found.');

  const r = await query(
    `INSERT INTO camp_volunteers (camp_id, ngo_id, user_id, role, status)
     VALUES ($1, $2, $3, $4, 'ACTIVE')
     ON CONFLICT (camp_id, user_id) DO UPDATE
       SET role = EXCLUDED.role, status = 'ACTIVE'
     RETURNING id, camp_id, user_id, role, status, hours_logged, created_at`,
    [campId, ngo.id, userId, role]
  );
  return { ...r.rows[0], full_name: user.rows[0].full_name };
}

async function removeVolunteer(ngo, campId, volunteerId) {
  await assertCampOwned(ngo, campId);
  const r = await query(
    `UPDATE camp_volunteers SET status = 'REMOVED'
     WHERE id = $1 AND camp_id = $2 RETURNING id, status`,
    [volunteerId, campId]
  );
  if (!r.rowCount) throw httpError(404, 'Volunteer not found.');
  return r.rows[0];
}

// ------------------------------------------------------------ attendance ---

async function checkIn(ngo, campId, attenderId, { userId, method, registrationId }) {
  await assertCampOwned(ngo, campId);

  const r = await query(
    `INSERT INTO camp_attendance (camp_id, registration_id, user_id, method, checked_in_by)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (camp_id, user_id) DO UPDATE SET method = EXCLUDED.method
     RETURNING id, camp_id, user_id, method, checked_in_at`,
    [campId, registrationId || null, userId, method, attenderId]
  );
  return r.rows[0];
}

async function listAttendance(ngo, campId) {
  await assertCampOwned(ngo, campId);
  const r = await query(
    `SELECT a.id, a.user_id, a.method, a.checked_in_at, u.full_name, u.mobile, u.blood_group,
            staff.full_name AS checked_in_by_name
     FROM camp_attendance a
     JOIN users u ON u.user_id = a.user_id
     LEFT JOIN users staff ON staff.user_id = a.checked_in_by
     WHERE a.camp_id = $1
     ORDER BY a.checked_in_at`,
    [campId]
  );
  return r.rows;
}

// ---------------------------------------------------------------- targets ---

async function setTargets(ngo, campId, { targetDonors, targetUnits }) {
  await assertCampOwned(ngo, campId);
  const r = await query(
    `INSERT INTO camp_targets (camp_id, target_donors, target_units)
     VALUES ($1, $2, $3)
     ON CONFLICT (camp_id) DO UPDATE
       SET target_donors = EXCLUDED.target_donors,
           target_units = EXCLUDED.target_units,
           updated_at = CURRENT_TIMESTAMP
     RETURNING *`,
    [campId, targetDonors, targetUnits]
  );
  return r.rows[0];
}

/**
 * Progress against the camp's target: registrations, attendance and the
 * donations actually recorded for that camp's day and venue district.
 */
async function campProgress(ngo, campId) {
  const camp = await assertCampOwned(ngo, campId);

  const [target, registrations, attendance, donations] = await Promise.all([
    query('SELECT target_donors, target_units FROM camp_targets WHERE camp_id = $1', [campId]),
    query('SELECT COUNT(*)::int AS total FROM camp_registrations WHERE camp_id = $1', [campId]).catch(() => ({ rows: [{ total: 0 }] })),
    query('SELECT COUNT(*)::int AS total FROM camp_attendance WHERE camp_id = $1', [campId]),
    query(
      `SELECT COUNT(*)::int AS donors, COALESCE(SUM(units_donated), 0)::int AS units
       FROM donation_records
       WHERE collection_date::date = (SELECT camp_date FROM donation_camps WHERE camp_id = $1)`,
      [campId]
    ).catch(() => ({ rows: [{ donors: 0, units: 0 }] })),
  ]);

  const targetRow = target.rows[0] || { target_donors: 0, target_units: 0 };
  const achievedUnits = donations.rows[0].units;

  return {
    campId,
    title: camp.title,
    target: { donors: targetRow.target_donors, units: targetRow.target_units },
    achieved: {
      registrations: registrations.rows[0].total,
      attendance: attendance.rows[0].total,
      donors: donations.rows[0].donors,
      units: achievedUnits,
    },
    progress: {
      donorsPercent: targetRow.target_donors
        ? Number(((donations.rows[0].donors / targetRow.target_donors) * 100).toFixed(1))
        : 0,
      unitsPercent: targetRow.target_units
        ? Number(((achievedUnits / targetRow.target_units) * 100).toFixed(1))
        : 0,
    },
  };
}

// ----------------------------------------------------------- partnerships ---

async function listPartners(ngo) {
  const r = await query(
    `SELECT p.*,
            COALESCE(h.name, b.name, n2.name, o.name) AS partner_name
     FROM partner_links p
     LEFT JOIN hospitals h ON p.partner_type = 'HOSPITAL' AND h.id = p.partner_id
     LEFT JOIN blood_banks b ON p.partner_type = 'BLOOD_BANK' AND b.id = p.partner_id
     LEFT JOIN ngos n2 ON p.partner_type = 'NGO' AND n2.id = p.partner_id
     LEFT JOIN organizations o ON p.partner_type = 'ORGANIZATION' AND o.org_id = p.partner_id
     WHERE p.owner_type = 'NGO' AND p.owner_id = $1
     ORDER BY p.created_at DESC`,
    [ngo.id]
  );
  return r.rows;
}

async function requestPartner(ngo, userId, { partnerType, partnerId, note }) {
  const table = { HOSPITAL: 'hospitals', BLOOD_BANK: 'blood_banks', NGO: 'ngos', ORGANIZATION: 'organizations' }[partnerType];
  const idColumn = partnerType === 'ORGANIZATION' ? 'org_id' : 'id';

  const exists = await query(`SELECT ${idColumn} AS id FROM ${table} WHERE ${idColumn} = $1`, [partnerId]);
  if (!exists.rows.length) throw httpError(404, 'Partner not found.');

  const r = await query(
    `INSERT INTO partner_links (owner_type, owner_id, partner_type, partner_id, status, note, requested_by)
     VALUES ('NGO', $1, $2, $3, 'REQUESTED', $4, $5)
     ON CONFLICT (owner_type, owner_id, partner_type, partner_id) DO NOTHING
     RETURNING *`,
    [ngo.id, partnerType, partnerId, note || null, userId]
  );

  if (!r.rows.length) throw httpError(409, 'A partnership with that organisation already exists.');
  return r.rows[0];
}

async function respondPartner(ngo, linkId, status) {
  const r = await query(
    `UPDATE partner_links SET status = $1, updated_at = CURRENT_TIMESTAMP
     WHERE id = $2 AND owner_type = 'NGO' AND owner_id = $3
     RETURNING id, status`,
    [status, linkId, ngo.id]
  );
  if (!r.rowCount) throw httpError(404, 'Partnership not found.');
  return r.rows[0];
}

// ------------------------------------------------------------ NGO camps ---

async function listCamps(ngo, { limit, offset }) {
  const params = [ngo.userId, ngo.id];
  const total = await query(
    `SELECT COUNT(*)::int AS total FROM donation_camps c WHERE ${NGO_CAMP_OWNER}`,
    params
  );
  params.push(limit, offset);
  const rows = await query(
    `SELECT c.camp_id, c.title, c.camp_date, c.venue, c.district, c.status, c.approval_status,
            c.capacity, c.organizer_type,
            t.target_donors, t.target_units,
            (SELECT COUNT(*)::int FROM camp_registrations r WHERE r.camp_id = c.camp_id) AS registrations,
            (SELECT COUNT(*)::int FROM camp_attendance a WHERE a.camp_id = c.camp_id) AS attendance
     FROM donation_camps c
     LEFT JOIN camp_targets t ON t.camp_id = c.camp_id
     WHERE ${NGO_CAMP_OWNER}
     ORDER BY c.camp_date DESC
     LIMIT $3 OFFSET $4`,
    params
  ).catch(() => ({ rows: [] }));

  return { rows: rows.rows, total: total.rows[0].total };
}

// ------------------------------------------------------- ORGANIZATION ------

async function listMembers(orgId, { limit, offset, status }) {
  const params = [orgId];
  let where = 'WHERE m.organization_id = $1';
  if (status) {
    params.push(status);
    where += ` AND m.status = $${params.length}`;
  }

  const total = await query(`SELECT COUNT(*)::int AS total FROM org_members m ${where}`, params);
  params.push(limit, offset);
  const rows = await query(
    `SELECT m.*, u.full_name, u.email, u.blood_group
     FROM org_members m
     LEFT JOIN users u ON u.user_id = m.user_id
     ${where}
     ORDER BY m.joined_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

async function addMember(orgId, { userId, employeeCode, department }) {
  const r = await query(
    `INSERT INTO org_members (organization_id, user_id, employee_code, department, status)
     VALUES ($1, $2, $3, $4, 'ACTIVE')
     RETURNING *`,
    [orgId, userId || null, employeeCode || null, department || null]
  );
  return r.rows[0];
}

/**
 * Bulk add. Each entry may identify a member by user id or by employee code,
 * and an email will be attached to an existing user when one matches.
 */
async function importMembers(orgId, members) {
  return withTransaction(async (client) => {
    const created = [];
    const skipped = [];

    for (const member of members) {
      let userId = member.userId || null;

      if (!userId && member.email) {
        const found = await client.query('SELECT user_id FROM users WHERE lower(email) = lower($1)', [member.email]);
        if (found.rows.length) userId = found.rows[0].user_id;
      }

      if (!userId && !member.employeeCode) {
        skipped.push({ member, reason: 'No user id, e-mail match or employee code.' });
        continue;
      }

      try {
        const r = await client.query(
          `INSERT INTO org_members (organization_id, user_id, employee_code, department, status)
           VALUES ($1, $2, $3, $4, 'ACTIVE')
           RETURNING id, user_id, employee_code, department, status`,
          [orgId, userId, member.employeeCode || null, member.department || null]
        );
        created.push(r.rows[0]);
      } catch (err) {
        if (err.code === '23505') skipped.push({ member, reason: 'Duplicate employee code.' });
        else throw err;
      }
    }

    return { created, skipped };
  });
}

async function setMemberStatus(orgId, memberId, status) {
  const r = await query(
    `UPDATE org_members SET status = $1 WHERE id = $2 AND organization_id = $3
     RETURNING id, user_id, employee_code, status`,
    [status, memberId, orgId]
  );
  if (!r.rowCount) throw httpError(404, 'Member not found.');
  return r.rows[0];
}

const CAMPAIGN_SELECT = `
  SELECT c.*, dc.title AS camp_title, dc.camp_date,
         (SELECT COUNT(*)::int FROM org_participation p WHERE p.campaign_id = c.id) AS participants,
         (SELECT COUNT(*)::int FROM org_participation p WHERE p.campaign_id = c.id AND p.status = 'DONATED') AS donated
  FROM org_campaigns c
  LEFT JOIN donation_camps dc ON dc.camp_id = c.camp_id
`;

async function listCampaigns(orgId, { limit, offset, status }) {
  const params = [orgId];
  let where = 'WHERE c.organization_id = $1';
  if (status) {
    params.push(status);
    where += ` AND c.status = $${params.length}`;
  }

  const total = await query(`SELECT COUNT(*)::int AS total FROM org_campaigns c ${where}`, params);
  params.push(limit, offset);
  const rows = await query(
    `${CAMPAIGN_SELECT} ${where} ORDER BY c.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

async function createCampaign(orgId, data) {
  const r = await query(
    `INSERT INTO org_campaigns
       (organization_id, camp_id, title, description, starts_at, ends_at, target_participants)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      orgId,
      data.campId || null,
      data.title,
      data.description || null,
      data.startsAt || null,
      data.endsAt || null,
      data.targetParticipants,
    ]
  );
  return r.rows[0];
}

async function updateCampaign(orgId, campaignId, patch) {
  const map = {
    title: 'title',
    description: 'description',
    startsAt: 'starts_at',
    endsAt: 'ends_at',
    targetParticipants: 'target_participants',
    status: 'status',
  };

  const fields = [];
  const params = [];
  Object.entries(map).forEach(([key, column]) => {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      fields.push(`${column} = $${params.length}`);
    }
  });
  if (!fields.length) throw httpError(400, 'Nothing to update.');
  fields.push('updated_at = CURRENT_TIMESTAMP');

  params.push(campaignId, orgId);
  const r = await query(
    `UPDATE org_campaigns SET ${fields.join(', ')}
     WHERE id = $${params.length - 1} AND organization_id = $${params.length}
     RETURNING *`,
    params
  );
  if (!r.rowCount) throw httpError(404, 'Campaign not found.');
  return r.rows[0];
}

/**
 * Put members into a campaign with a starting status.
 */
async function addParticipation(orgId, campaignId, { memberIds, status }) {
  return withTransaction(async (client) => {
    const campaign = await client.query(
      'SELECT id FROM org_campaigns WHERE id = $1 AND organization_id = $2',
      [campaignId, orgId]
    );
    if (!campaign.rows.length) throw httpError(404, 'Campaign not found.');

    const members = await client.query(
      'SELECT id FROM org_members WHERE organization_id = $1 AND id = ANY($2::int[])',
      [orgId, memberIds]
    );
    if (!members.rows.length) throw httpError(404, 'None of those members belong to this organization.');

    let added = 0;
    for (const member of members.rows) {
      const r = await client.query(
        `INSERT INTO org_participation (campaign_id, member_id, status)
         VALUES ($1, $2, $3)
         ON CONFLICT (campaign_id, member_id) DO UPDATE SET status = EXCLUDED.status, updated_at = CURRENT_TIMESTAMP
         RETURNING id`,
        [campaignId, member.id, status]
      );
      if (r.rowCount) added += 1;
    }

    return { campaignId, added, requested: memberIds.length };
  });
}

async function campaignPerformance(orgId, campaignId) {
  const campaign = await query(`${CAMPAIGN_SELECT} WHERE c.id = $1 AND c.organization_id = $2`, [campaignId, orgId]);
  if (!campaign.rows.length) throw httpError(404, 'Campaign not found.');

  const breakdown = await query(
    `SELECT status, COUNT(*)::int AS total
     FROM org_participation WHERE campaign_id = $1
     GROUP BY status`,
    [campaignId]
  );

  const departments = await query(
    `SELECT COALESCE(m.department, 'Unassigned') AS department,
            COUNT(*)::int AS participants,
            COUNT(*) FILTER (WHERE p.status = 'DONATED')::int AS donated
     FROM org_participation p
     JOIN org_members m ON m.id = p.member_id
     WHERE p.campaign_id = $1
     GROUP BY COALESCE(m.department, 'Unassigned')
     ORDER BY participants DESC`,
    [campaignId]
  );

  return { campaign: campaign.rows[0], statusBreakdown: breakdown.rows, departments: departments.rows };
}

/**
 * CSR / impact report for one organization over a window.
 */
async function impactReport(orgId, { from, to }) {
  const params = [orgId];
  const window = [];

  // Participation rows without an update time are always included; the window
  // filters the ones that carry one.
  if (from) {
    params.push(from);
    window.push(`p.updated_at >= $${params.length}`);
  }
  if (to) {
    params.push(to);
    window.push(`p.updated_at <= $${params.length}`);
  }

  const totals = await query(
    `SELECT COUNT(DISTINCT c.id)::int AS campaigns,
            COUNT(DISTINCT p.member_id)::int AS participants,
            COUNT(p.id) FILTER (WHERE p.status = 'DONATED')::int AS donations
     FROM org_campaigns c
     LEFT JOIN org_participation p ON p.campaign_id = c.id
     WHERE c.organization_id = $1${window.length ? ` AND (p.updated_at IS NULL OR ${window.join(' AND ')})` : ''}`,
    params
  );

  const byCampaign = await query(
    `SELECT c.id, c.title, c.status,
            COUNT(p.id)::int AS participants,
            COUNT(p.id) FILTER (WHERE p.status = 'DONATED')::int AS donated
     FROM org_campaigns c
     LEFT JOIN org_participation p ON p.campaign_id = c.id
     WHERE c.organization_id = $1
     GROUP BY c.id, c.title, c.status
     ORDER BY c.created_at DESC`,
    [orgId]
  );

  const units = await query(
    `SELECT COALESCE(SUM(dr.units_donated), 0)::int AS units
     FROM org_participation p
     JOIN org_members m ON m.id = p.member_id
     LEFT JOIN donation_records dr ON dr.donation_id = p.donation_record_id
     WHERE m.organization_id = $1 AND p.status = 'DONATED'`,
    [orgId]
  );

  return {
    organizationId: orgId,
    window: { from: from || null, to: to || null },
    totals: { ...totals.rows[0], unitsDonated: units.rows[0].units },
    campaigns: byCampaign.rows,
  };
}

async function publishAnnouncement(orgId, userId, data) {
  const r = await query(
    `INSERT INTO org_announcements (organization_id, title, body, audience, created_by)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [orgId, data.title, data.body, data.audience, userId]
  );
  return r.rows[0];
}

async function listAnnouncements(orgId, { limit, offset }) {
  const total = await query('SELECT COUNT(*)::int AS total FROM org_announcements WHERE organization_id = $1', [orgId]);
  const rows = await query(
    `SELECT a.*, u.full_name AS created_by_name
     FROM org_announcements a
     LEFT JOIN users u ON u.user_id = a.created_by
     WHERE a.organization_id = $1
     ORDER BY a.published_at DESC
     LIMIT $2 OFFSET $3`,
    [orgId, limit, offset]
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

module.exports = {
  NGO_CAMP_OWNER,
  listVolunteers,
  assertCampOwned,
  addVolunteer,
  removeVolunteer,
  checkIn,
  listAttendance,
  setTargets,
  campProgress,
  listPartners,
  requestPartner,
  respondPartner,
  listCamps,
  listMembers,
  addMember,
  importMembers,
  setMemberStatus,
  listCampaigns,
  createCampaign,
  updateCampaign,
  addParticipation,
  campaignPerformance,
  impactReport,
  publishAnnouncement,
  listAnnouncements,
};
