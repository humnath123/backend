const { query } = require('../Database/pg.js');
const { httpError } = require('../Utils/httpError');

/**
 * Platform operations for the super-admin dashboard: notification templates,
 * runtime settings, account suspension, the escalation queue and system health.
 *
 * Suspension is enforced through users.is_active, which Middleware/auth.js
 * already checks on every request — toggling anything else would look correct
 * in the admin screen and change nothing at runtime.
 */

// ------------------------------------------------------ templates ----------

async function listTemplates({ channel, locale }) {
  const params = [];
  const where = [];

  if (channel) {
    params.push(channel);
    where.push(`channel = $${params.length}`);
  }
  if (locale) {
    params.push(locale);
    where.push(`locale = $${params.length}`);
  }

  const r = await query(
    `SELECT id, template_key, channel, locale, subject, body, is_active, updated_at
     FROM notification_templates
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY template_key, channel, locale`,
    params
  );
  return r.rows;
}

async function createTemplate({ templateKey, channel, locale, subject, body, isActive }) {
  const r = await query(
    `INSERT INTO notification_templates (template_key, channel, locale, subject, body, is_active)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (template_key, channel, locale)
     DO UPDATE SET subject = EXCLUDED.subject, body = EXCLUDED.body,
                   is_active = EXCLUDED.is_active, updated_at = CURRENT_TIMESTAMP
     RETURNING *`,
    [templateKey, channel, locale, subject || null, body, isActive]
  );
  return r.rows[0];
}

async function updateTemplate(templateId, patch) {
  const fields = [];
  const params = [];

  if (patch.subject !== undefined) {
    params.push(patch.subject);
    fields.push(`subject = $${params.length}`);
  }
  if (patch.body !== undefined) {
    params.push(patch.body);
    fields.push(`body = $${params.length}`);
  }
  if (patch.isActive !== undefined) {
    params.push(patch.isActive);
    fields.push(`is_active = $${params.length}`);
  }
  if (!fields.length) throw httpError(400, 'Nothing to update.');
  fields.push('updated_at = CURRENT_TIMESTAMP');

  params.push(templateId);
  const r = await query(
    `UPDATE notification_templates SET ${fields.join(', ')}
     WHERE id = $${params.length} RETURNING *`,
    params
  );
  if (!r.rowCount) throw httpError(404, 'Template not found.');
  return r.rows[0];
}

async function deleteTemplate(templateId) {
  const r = await query('DELETE FROM notification_templates WHERE id = $1 RETURNING id', [templateId]);
  if (!r.rowCount) throw httpError(404, 'Template not found.');
  return { templateId, removed: true };
}

// -------------------------------------------------------- settings --------

async function listSettings() {
  const r = await query(
    `SELECT s.setting_key, s.setting_value, s.description, s.updated_at, u.full_name AS updated_by_name
     FROM platform_settings s
     LEFT JOIN users u ON u.user_id = s.updated_by
     ORDER BY s.setting_key`
  );
  return r.rows;
}

async function upsertSetting(key, value, adminId) {
  const r = await query(
    `INSERT INTO platform_settings (setting_key, setting_value, updated_by)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (setting_key)
     DO UPDATE SET setting_value = EXCLUDED.setting_value,
                   updated_by = EXCLUDED.updated_by,
                   updated_at = CURRENT_TIMESTAMP
     RETURNING setting_key, setting_value, updated_at`,
    [key, JSON.stringify(value), adminId]
  );
  return r.rows[0];
}

async function getSetting(key, fallback = null) {
  const r = await query('SELECT setting_value FROM platform_settings WHERE setting_key = $1', [key]);
  return r.rows.length ? r.rows[0].setting_value : fallback;
}

// ----------------------------------------------------------- users --------

const ROLE_IDS = {
  ADMIN: 1,
  CUSTOMER: 2,
  HOSPITAL: 3,
  NGO: 4,
  BLOOD_BANK: 5,
  ORGANIZATION: 6,
  BUSINESS: 7,
};

async function listUsers({ limit, offset, role, status, search }) {
  const params = [];
  const where = [];

  if (role) {
    params.push(ROLE_IDS[role]);
    where.push(`u.role_id = $${params.length}`);
  }
  if (status === 'ACTIVE') where.push('u.is_active = 1');
  if (status === 'SUSPENDED' || status === 'INACTIVE') where.push('u.is_active = 0');
  if (search) {
    params.push(`%${search.toLowerCase()}%`);
    where.push(`(lower(u.full_name) LIKE $${params.length} OR lower(u.email) LIKE $${params.length} OR u.mobile LIKE $${params.length})`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await query(`SELECT COUNT(*)::int AS total FROM users u ${whereSql}`, params);

  params.push(limit, offset);
  const rows = await query(
    `SELECT u.user_id, u.full_name, u.email, u.mobile, u.blood_group, u.role_id,
            u.is_active, u.created_at, u.district
     FROM users u
     ${whereSql}
     ORDER BY u.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

async function setUserActive(userId, active, reason, adminId) {
  const userIdInt = parseInt(userId, 10);
  const adminIdInt = Number.isInteger(parseInt(adminId, 10)) ? parseInt(adminId, 10) : null;
  if (!Number.isInteger(userIdInt) || userIdInt <= 0) {
    throw httpError(400, 'Valid user ID required.');
  }
  if (!active && adminIdInt && userIdInt === adminIdInt) {
    throw httpError(400, 'You cannot suspend your own account.');
  }

  const before = await query(
    'SELECT user_id, is_active, full_name, suspended_at, suspended_by, suspension_reason FROM users WHERE user_id = $1',
    [userIdInt]
  );
  if (!before.rows.length) throw httpError(404, 'User not found.');

  const activeInt = active ? 1 : 0;
  const r = await query(
    `UPDATE users
     SET is_active = $1,
         suspended_at = CASE WHEN $1 = 0 THEN CURRENT_TIMESTAMP ELSE NULL END,
         suspended_by = CASE WHEN $1 = 0 THEN $2 ELSE NULL END,
         suspension_reason = CASE WHEN $1 = 0 THEN $3 ELSE NULL END,
         token_version = CASE WHEN $1 = 0 THEN COALESCE(token_version, 0) + 1 ELSE COALESCE(token_version, 0) END,
         updated_at = CURRENT_TIMESTAMP
     WHERE user_id = $4
     RETURNING user_id, full_name, email, mobile, is_active, suspended_at, suspended_by, suspension_reason`,
    [activeInt, adminIdInt, active ? null : (reason || null), userIdInt]
  );

  if (!active) {
    await query(
      `UPDATE refresh_tokens SET revoked = 1, revoked_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND revoked = 0`,
      [userIdInt]
    );
  }

  try {
    await query(
      `INSERT INTO audit_logs (entity_type, entity_id, action, changed_by, change_date, old_values, new_values, severity)
       VALUES ('USER', $1, $2, $3, CURRENT_TIMESTAMP, $4, $5, 'INFO')`,
      [
        userIdInt,
        active ? 'USER_REACTIVATED' : 'USER_SUSPENDED',
        adminIdInt,
        JSON.stringify({
          is_active: before.rows[0].is_active,
          suspended_at: before.rows[0].suspended_at,
          suspension_reason: before.rows[0].suspension_reason,
        }),
        JSON.stringify({
          is_active: activeInt,
          reason: active ? null : (reason || null),
        }),
      ]
    );
  } catch (auditErr) {
    console.error('Audit log error in setUserActive:', auditErr.message);
  }

  return { ...r.rows[0], reason: active ? null : (reason || null) };
}

// ------------------------------------------------------- escalations ------

async function listEscalations({ limit, offset }) {
  const total = await query('SELECT COUNT(*)::int AS total FROM complaint_escalations');
  const rows = await query(
    `SELECT e.id, e.ticket_id, e.reason, e.resolved_at, e.created_at,
            t.subject, t.status AS ticket_status, t.priority,
            u.full_name AS escalated_by_name
     FROM complaint_escalations e
     JOIN support_tickets t ON t.id = e.ticket_id
     LEFT JOIN users u ON u.user_id = e.escalated_by
     ORDER BY e.resolved_at NULLS FIRST, e.created_at DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset]
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

async function resolveEscalation(escalationId) {
  const r = await query(
    `UPDATE complaint_escalations SET resolved_at = CURRENT_TIMESTAMP
     WHERE id = $1 RETURNING id, ticket_id, resolved_at`,
    [escalationId]
  );
  if (!r.rowCount) throw httpError(404, 'Escalation not found.');
  return r.rows[0];
}

// ------------------------------------------------------------- health -----

/**
 * System health for the admin dashboard. Every probe is best-effort: a failing
 * probe reports its own failure instead of failing the endpoint.
 */
async function health() {
  const startedAt = Date.now();
  let database = { status: 'down' };

  try {
    const ping = await query('SELECT 1 AS ok');
    database = {
      status: ping.rows.length ? 'up' : 'down',
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    database = { status: 'down', error: err.message };
  }

  const pool = require('../Database/pg.js').getPool();
  const poolStats = {
    total: pool.totalCount,
    idle: pool.idleCount,
    waiting: pool.waitingCount,
  };

  const migrations = await query(
    `SELECT COUNT(*)::int AS applied, MAX(applied_at) AS last_applied
     FROM migration_tracking`
  ).catch(() => ({ rows: [{ applied: null, last_applied: null }] }));

  const aiConfigured = Boolean(process.env.NVIDIA_API_KEY);

  const counts = await query(
    `SELECT
       (SELECT COUNT(*)::int FROM users WHERE is_active = 1) AS active_users,
       (SELECT COUNT(*)::int FROM blood_requests WHERE status NOT IN ('FULFILLED', 'CANCELLED', 'EXPIRED')) AS open_requests,
       (SELECT COUNT(*)::int FROM support_tickets WHERE status IN ('OPEN', 'IN_PROGRESS')) AS open_tickets,
       (SELECT COUNT(*)::int FROM emergency_broadcasts WHERE status = 'ACTIVE') AS active_broadcasts`
  ).catch(() => ({ rows: [{}] }));

  return {
    database,
    pool: poolStats,
    migrations: migrations.rows[0],
    ai: { configured: aiConfigured, model: process.env.NVIDIA_MODEL || 'default' },
    workload: counts.rows[0],
    uptimeSeconds: Math.round(process.uptime()),
    memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    checkedAt: new Date().toISOString(),
  };
}

module.exports = {
  listTemplates,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  listSettings,
  upsertSetting,
  getSetting,
  listUsers,
  setUserActive,
  listEscalations,
  resolveEscalation,
  health,
  ROLE_IDS,
};
