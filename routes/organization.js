const express = require('express');
const router = express.Router();

const { query } = require('../Database/pg.js');
const { auth, checkRole } = require('../Middleware/auth');
const { validateBody, validateParams, validateQuery } = require('../Middleware/validate');
const V = require('../Validators/dashboards');
const NgoOrg = require('../Models/ngoOrg');
const { resolveOrganization } = require('../Utils/tenant');
const { ok, paged, parsePaging, handle } = require('../Utils/responses');
const { toCsv, sendCsv } = require('../Utils/csv');

/**
 * Organization / business dashboard: members, campaigns, participation, impact
 * and CSR reports, bulk invitations and announcements.
 *
 * "Organization" here is the registered institution that runs donation
 * campaigns (colleges, companies, clubs) — distinct from the BUSINESS role,
 * which manages offers and promo codes.
 */

router.use(auth, checkRole(['ORGANIZATION', 'ADMIN']));

router.get(
  '/profile',
  handle(async (req, res) => {
    const org = await resolveOrganization(req);

    // Organization accounts registered through /api/organizations/register are
    // rows in org_accounts; NGO/blood bank/hospital style organizations are rows
    // in organizations. Read whichever one this account actually owns.
    const row = org.source === 'ORG_ACCOUNT'
      ? await query(
        `SELECT a.id AS org_id, a.name, a.type AS org_type, a.official_email AS email,
                a.phone, a.street AS address, a.status AS verification_status
         FROM org_accounts a WHERE a.id = $1`,
        [org.orgId]
      )
      : await query(
        `SELECT o.org_id, o.name, o.org_type, o.email, o.phone, o.address, o.verification_status
         FROM organizations o WHERE o.org_id = $1`,
        [org.orgId]
      );

    if (!row.rows.length) return res.status(404).json({ status: 'error', code: 404, message: 'Organization not found.' });
    ok(res, row.rows[0], 'Organization profile retrieved');
  })
);

router.put(
  '/profile',
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    if (org.source === 'ORG_ACCOUNT') {
      const allowed = { name: 'name', phone: 'phone', street: 'street', description: 'description', website: 'website' };
      const fields = [];
      const params = [];
      Object.entries(allowed).forEach(([k, col]) => {
        if (req.body[k] !== undefined) {
          params.push(req.body[k]);
          fields.push(`${col} = $${params.length}`);
        }
      });
      if (!fields.length) return res.status(400).json({ status: 'error', code: 400, message: 'Nothing to update.' });
      params.push(org.orgId);
      const r = await query(
        `UPDATE org_accounts SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = $${params.length}
         RETURNING id AS org_id, name, type AS org_type, official_email AS email, phone, street AS address, website, description, status AS verification_status`,
        params
      );
      return ok(res, r.rows[0], 'Organization profile updated');
    }

    const allowed = { name: 'name', phone: 'phone', address: 'address' };
    const fields = [];
    const params = [];
    Object.entries(allowed).forEach(([k, col]) => {
      if (req.body[k] !== undefined) {
        params.push(req.body[k]);
        fields.push(`${col} = $${params.length}`);
      }
    });
    if (!fields.length) return res.status(400).json({ status: 'error', code: 400, message: 'Nothing to update.' });
    params.push(org.orgId);
    const r = await query(
      `UPDATE organizations SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE org_id = $${params.length}
       RETURNING org_id, name, org_type, email, phone, address, verification_status`,
      params
    );
    ok(res, r.rows[0], 'Organization profile updated');
  })
);

// ---------------------------------------------------------------- members ---

router.get(
  '/members',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    const page = parsePaging(req, 50);
    const result = await NgoOrg.listMembers(org.orgId, {
      ...page,
      status: (req.validated.query || {}).status,
    });

    paged(res, result.rows, { ...page, total: result.total }, 'Members retrieved');
  })
);

router.post(
  '/members',
  validateBody(V.memberBody),
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    const row = await NgoOrg.addMember(org.orgId, req.body);
    ok(res, row, 'Member added', 201);
  })
);

/**
 * Bulk add members. Accepts user ids, e-mail addresses (matched to existing
 * accounts) or bare employee codes; anything that cannot be matched is reported
 * back instead of failing the whole batch.
 */
router.post(
  '/members/import',
  validateBody(V.membersBulkBody),
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    const result = await NgoOrg.importMembers(org.orgId, req.body.members);
    ok(res, result, `Imported ${result.created.length} member(s)`, 201);
  })
);

router.patch(
  '/members/:id',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    const status = req.body.status;
    if (!['ACTIVE', 'INACTIVE', 'INVITED'].includes(status)) {
      return res.status(400).json({
        status: 'error',
        code: 400,
        message: 'status must be ACTIVE, INACTIVE or INVITED.',
      });
    }

    const row = await NgoOrg.setMemberStatus(org.orgId, req.validated.params.id, status);
    ok(res, row, 'Member updated');
  })
);

// -------------------------------------------------------------- campaigns ---

router.get(
  '/campaigns',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    const page = parsePaging(req);
    const result = await NgoOrg.listCampaigns(org.orgId, {
      ...page,
      status: (req.validated.query || {}).status,
    });
    paged(res, result.rows, { ...page, total: result.total }, 'Campaigns retrieved');
  })
);

router.post(
  '/campaigns',
  validateBody(V.campaignBody),
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    const row = await NgoOrg.createCampaign(org.orgId, req.body);
    ok(res, row, 'Campaign created', 201);
  })
);

router.patch(
  '/campaigns/:id',
  validateParams(V.idParam),
  validateBody(V.campaignUpdate),
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    const row = await NgoOrg.updateCampaign(org.orgId, req.validated.params.id, req.body);
    ok(res, row, 'Campaign updated');
  })
);

router.post(
  '/campaigns/:id/participation',
  validateParams(V.idParam),
  validateBody(V.participationBody),
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    const result = await NgoOrg.addParticipation(org.orgId, req.validated.params.id, req.body);
    ok(res, result, 'Participation updated', 201);
  })
);

router.get(
  '/campaigns/:id/participants',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    const rows = await NgoOrg.listCampaignParticipants(org.orgId, req.validated.params.id);
    ok(res, rows, 'Campaign participants retrieved');
  })
);

router.get(
  '/campaigns/:id/performance',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    const data = await NgoOrg.campaignPerformance(org.orgId, req.validated.params.id);
    ok(res, data, 'Campaign performance retrieved');
  })
);

/**
 * Bulk invitation: notifies every member of a campaign who has an account.
 */
router.post(
  '/campaigns/:id/invite',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const org = await resolveOrganization(req);

    const campaign = await query(
      'SELECT id, title FROM org_campaigns WHERE id = $1 AND organization_id = $2',
      [req.validated.params.id, org.orgId]
    );
    if (!campaign.rows.length) {
      return res.status(404).json({ status: 'error', code: 404, message: 'Campaign not found.' });
    }

    const members = await query(
      `SELECT m.user_id, u.full_name
       FROM org_members m
       JOIN users u ON u.user_id = m.user_id
       WHERE m.organization_id = $1 AND m.status = 'ACTIVE' AND m.user_id IS NOT NULL`,
      [org.orgId]
    );

    let invited = 0;
    for (const member of members.rows) {
      const inserted = await query(
        `INSERT INTO notifications (user_id, type, title, body, priority, data)
         VALUES ($1, 'CAMP_UPDATE', $2, $3, 'NORMAL', $4::jsonb)
         RETURNING notification_id`,
        [
          member.user_id,
          `Blood donation campaign: ${campaign.rows[0].title}`,
          `Your organization has invited you to take part in "${campaign.rows[0].title}".`,
          JSON.stringify({ campaignId: campaign.rows[0].id }),
        ]
      ).catch(() => ({ rowCount: 0 }));

      if (inserted.rowCount) invited += 1;
    }

    ok(res, { campaignId: campaign.rows[0].id, invited, membersWithAccounts: members.rows.length }, 'Invitations sent');
  })
);

// ------------------------------------------------------------- reporting ---

router.get(
  '/report',
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    const report = await NgoOrg.impactReport(org.orgId, { from: req.query.from, to: req.query.to });

    if (req.query.format === 'csv') {
      const rows = report.campaigns.map((c) => ({
        campaign: c.title,
        status: c.status,
        participants: c.participants,
        donated: c.donated,
      }));
      return sendCsv(res, `csr-report-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows));
    }

    ok(res, report, 'Impact report generated');
  })
);

// ---------------------------------------------------------- announcements ---

router.get(
  '/announcements',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    const page = parsePaging(req);
    const result = await NgoOrg.listAnnouncements(org.orgId, page);
    paged(res, result.rows, { ...page, total: result.total }, 'Announcements retrieved');
  })
);

router.post(
  '/announcements',
  validateBody(V.announcementBody),
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    const row = await NgoOrg.publishAnnouncement(org.orgId, req.user.id, req.body);
    ok(res, row, 'Announcement published', 201);
  })
);

// ------------------------------------------------------------ partners -----

router.get(
  '/partners',
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    ok(res, await NgoOrg.listFacilityPartners('ORGANIZATION', org.orgId), 'Partnerships retrieved');
  })
);

router.post(
  '/partners',
  validateBody(V.partnerBody),
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    const row = await NgoOrg.requestFacilityPartner('ORGANIZATION', org.orgId, req.user.id, req.body);
    ok(res, row, 'Partnership requested', 201);
  })
);

router.patch(
  '/partners/:id',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    const status = req.body.status;
    if (!['ACTIVE', 'DECLINED', 'ENDED'].includes(status)) {
      return res.status(400).json({ status: 'error', code: 400, message: 'status must be ACTIVE, DECLINED or ENDED.' });
    }
    const row = await NgoOrg.respondFacilityPartner('ORGANIZATION', org.orgId, req.validated.params.id, status);
    ok(res, row, `Partnership ${row.status.toLowerCase()}`);
  })
);

// ------------------------------------------------------------ certificates -

router.post(
  '/campaigns/:id/certificates',
  validateParams(V.idParam),
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    const memberIds = Array.isArray(req.body.memberIds) ? req.body.memberIds : null;
    const issued = await NgoOrg.issueOrgCertificates(org.orgId, org.name, req.validated.params.id, req.user.id, memberIds);
    ok(res, { issuedCount: issued.length, certificates: issued }, `${issued.length} certificate(s) issued`, 201);
  })
);

router.get(
  '/certificates',
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const org = await resolveOrganization(req);
    const page = parsePaging(req, 50);
    const result = await NgoOrg.listOrgCertificates(org.orgId, page);
    paged(res, result.rows, { ...page, total: result.total }, 'Organization certificates retrieved');
  })
);

module.exports = router;
