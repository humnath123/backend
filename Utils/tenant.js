/**
 * Resolve which hospital / blood bank / NGO / organization the caller acts for.
 *
 * The JWT carries a role and sometimes an org id, but the authoritative link is
 * in the database: users.org_id -> organizations.org_id, and each profile table
 * (hospitals, blood_banks, ngos) points back with its own org_id or user_id.
 *
 * Admins may act on any tenant by passing ?hospitalId= / ?bloodBankId= /
 * ?ngoId= / ?organizationId=. Everyone else is restricted to their own, and a
 * user with no link gets 403 rather than an empty result set, because an empty
 * dashboard looks like a bug while a 403 says what is actually wrong.
 */

const { query } = require('../Database/pg.js');
const { httpError } = require('./httpError');

/**
 * @param {import('express').Request} req
 * @returns {boolean}
 */
function isAdmin(req) {
  return Boolean(req.user) && req.user.roleId === 1;
}

/**
 * @param {import('express').Request} req
 * @param {string} key query/param name holding the admin override
 * @returns {number|null}
 */
function adminOverride(req, key) {
  if (!isAdmin(req)) return null;
  const raw = (req.validated && req.validated.query && req.validated.query[key]) ||
    (req.params && req.params[key]) ||
    req.query[key];
  const id = parseInt(raw, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function findHospital(userId) {
  const r = await query(
    `SELECT h.id, h.name, h.org_id, h.phone, h.address, h.operating_hours
     FROM hospitals h
     WHERE h.user_id = $1
        OR h.org_id = (SELECT org_id FROM users WHERE user_id = $1)
     ORDER BY (h.user_id = $1) DESC NULLS LAST
     LIMIT 1`,
    [userId]
  );
  return r.rows[0] || null;
}

async function findBloodBank(userId) {
  const r = await query(
    `SELECT b.id, b.name, b.org_id, b.phone, b.emergency_phone, b.street
     FROM blood_banks b
     WHERE b.user_id = $1
        OR b.org_id = (SELECT org_id FROM users WHERE user_id = $1)
     ORDER BY (b.user_id = $1) DESC NULLS LAST
     LIMIT 1`,
    [userId]
  );
  return r.rows[0] || null;
}

async function findNgo(userId) {
  const r = await query(
    `SELECT n.id, n.name, n.org_id, n.phone, n.official_email, n.description
     FROM ngos n
     WHERE n.user_id = $1
        OR n.org_id = (SELECT org_id FROM users WHERE user_id = $1)
     ORDER BY (n.user_id = $1) DESC NULLS LAST
     LIMIT 1`,
    [userId]
  );
  return r.rows[0] || null;
}

/**
 * Organization accounts registered through /api/organizations/register live in
 * org_accounts, not organizations. Both shapes are supported: whichever row the
 * user owns is the one that scopes their dashboard.
 */
async function findOrganization(userId) {
  const account = await query(
    `SELECT a.id, a.name, a.type AS org_type, a.official_email AS email, a.phone
     FROM org_accounts a
     WHERE a.user_id = $1
     ORDER BY a.id
     LIMIT 1`,
    [userId]
  );
  if (account.rows.length) return { ...account.rows[0], source: 'ORG_ACCOUNT' };

  const r = await query(
    `SELECT o.org_id AS id, o.name, o.org_type, o.email, o.phone
     FROM organizations o
     WHERE o.org_id = (SELECT org_id FROM users WHERE user_id = $1)
     LIMIT 1`,
    [userId]
  );
  return r.rows.length ? { ...r.rows[0], source: 'ORGANIZATION' } : null;
}

/**
 * @param {import('express').Request} req
 * @returns {Promise<{ id: number, name: string, orgId: number|null }>}
 */
async function resolveHospital(req) {
  const override = adminOverride(req, 'hospitalId');
  if (override) return { id: override, name: null, orgId: null };

  const row = await findHospital(req.user.id);
  if (!row) throw httpError(403, 'This account is not linked to a hospital.');
  return { id: row.id, name: row.name, orgId: row.org_id };
}

async function resolveBloodBank(req) {
  const override = adminOverride(req, 'bloodBankId');
  if (override) return { id: override, name: null, orgId: null };

  const row = await findBloodBank(req.user.id);
  if (!row) throw httpError(403, 'This account is not linked to a blood bank.');
  return { id: row.id, name: row.name, orgId: row.org_id };
}

async function resolveNgo(req) {
  const override = adminOverride(req, 'ngoId');
  if (override) return { id: override, name: null, orgId: null };

  const row = await findNgo(req.user.id);
  if (!row) throw httpError(403, 'This account is not linked to an NGO.');
  return { id: row.id, name: row.name, orgId: row.org_id };
}

async function resolveOrganization(req) {
  const override = adminOverride(req, 'organizationId');
  if (override) return { orgId: override, name: null };

  const row = await findOrganization(req.user.id);
  if (!row) throw httpError(403, 'This account is not linked to an organization.');
  return { orgId: row.id, name: row.name, source: row.source };
}

/**
 * Effective staff permissions for the caller inside a hospital.
 * The hospital owner (users.user_id on the hospitals row) always has every
 * permission; otherwise the hospital_staff row decides.
 *
 * @param {number} hospitalId
 * @param {number} userId
 * @returns {Promise<{ role: string, permissions: string[] } | null>}
 */
async function staffContext(hospitalId, userId) {
  const owner = await query(
    `SELECT 1 FROM hospitals h
     WHERE h.id = $1 AND (h.user_id = $2 OR h.org_id = (SELECT org_id FROM users WHERE user_id = $2))`,
    [hospitalId, userId]
  );
  if (owner.rows.length) return { role: 'ADMIN', permissions: ['*'] };

  const r = await query(
    `SELECT staff_role, permissions FROM hospital_staff
     WHERE hospital_id = $1 AND user_id = $2 AND is_active = TRUE`,
    [hospitalId, userId]
  );
  if (!r.rows.length) return null;

  const permissions = Array.isArray(r.rows[0].permissions) ? r.rows[0].permissions : [];
  return { role: r.rows[0].staff_role, permissions };
}

/**
 * Assert the caller may use one capability inside a hospital.
 * @param {import('express').Request} req
 * @param {number} hospitalId
 * @param {string} permission e.g. 'staff.manage'
 */
async function requirePermission(req, hospitalId, permission) {
  if (isAdmin(req)) return { role: 'ADMIN', permissions: ['*'] };

  const ctx = await staffContext(hospitalId, req.user.id);
  if (!ctx) throw httpError(403, 'You are not an active staff member of this hospital.');
  if (ctx.permissions.includes('*') || ctx.permissions.includes(permission)) return ctx;
  if (ctx.role === 'ADMIN') return ctx;

  throw httpError(403, `Your role does not allow "${permission}".`);
}

module.exports = {
  isAdmin,
  resolveHospital,
  resolveBloodBank,
  resolveNgo,
  resolveOrganization,
  staffContext,
  requirePermission,
};
