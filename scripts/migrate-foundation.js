/**
 * Safe migration: reconciles the two schema sets so the dashboard endpoints can
 * work. Idempotent. Run: node scripts/migrate-foundation.js
 *
 * Background: the app was built against scripts/migrate*.js shapes while
 * Database/migrations/*.sql defines different shapes for some of the same
 * tables. Because both use CREATE TABLE IF NOT EXISTS, whichever ran first won.
 * This migration adds what is missing rather than recreating anything.
 *
 *  - donor_matches     (donor invitations / matching / escalation) — never created
 *  - stock_movements   (inventory audit trail)                     — never created
 *  - org_id on hospitals / blood_banks / ngos + backfill from users.org_id
 *  - audit_logs.created_at / actor_id (routes query these)
 *  - camp_registrations.camp_id / donation_id (code writes both shapes)
 *  - legacy notification_preferences columns used by Models/notification_preferences.js
 *  - donation_records result/verification columns (scripts/migrate6.js) if missing
 */
require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false } });

const S = [
  // ---------------------------------------------------------------- tables
  `CREATE TABLE IF NOT EXISTS donor_matches (
    match_id SERIAL PRIMARY KEY,
    request_id INTEGER REFERENCES blood_requests(request_id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    component VARCHAR(30),
    units INTEGER DEFAULT 1,
    hospital VARCHAR(200),
    location VARCHAR(300),
    urgency VARCHAR(20) DEFAULT 'NORMAL',
    status VARCHAR(30) DEFAULT 'SEARCHING_DONORS',
    invitation_sent INTEGER DEFAULT 0,
    responded INTEGER DEFAULT 0,
    declined INTEGER DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_donor_matches_request ON donor_matches(request_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_donor_matches_user ON donor_matches(user_id, status)`,

  `CREATE TABLE IF NOT EXISTS stock_movements (
    movement_id SERIAL PRIMARY KEY,
    inventory_id INTEGER REFERENCES blood_inventory(inventory_id) ON DELETE CASCADE,
    movement_type VARCHAR(30) NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 0,
    previous_quantity INTEGER,
    new_quantity INTEGER,
    moved_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    move_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    notes TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_stock_movements_inventory ON stock_movements(inventory_id, move_date DESC)`,

  // ------------------------------------------------- org_id on registrations
  // Middleware/auth.js looks these up by org_id; the registration paths never
  // wrote it, so those role checks could never match.
  `ALTER TABLE hospitals ADD COLUMN IF NOT EXISTS org_id INTEGER REFERENCES organizations(org_id) ON DELETE SET NULL`,
  `ALTER TABLE blood_banks ADD COLUMN IF NOT EXISTS org_id INTEGER REFERENCES organizations(org_id) ON DELETE SET NULL`,
  `ALTER TABLE ngos ADD COLUMN IF NOT EXISTS org_id INTEGER REFERENCES organizations(org_id) ON DELETE SET NULL`,
  `CREATE INDEX IF NOT EXISTS idx_hospitals_org ON hospitals(org_id)`,
  `CREATE INDEX IF NOT EXISTS idx_blood_banks_org ON blood_banks(org_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ngos_org ON ngos(org_id)`,
  // Backfill from the owning user's org (users.org_id is set at registration).
  `UPDATE hospitals h SET org_id = u.org_id
     FROM users u WHERE u.user_id = h.user_id AND h.org_id IS NULL AND u.org_id IS NOT NULL`,
  `UPDATE blood_banks b SET org_id = u.org_id
     FROM users u WHERE u.user_id = b.user_id AND b.org_id IS NULL AND u.org_id IS NOT NULL`,
  `UPDATE ngos n SET org_id = u.org_id
     FROM users u WHERE u.user_id = n.user_id AND n.org_id IS NULL AND u.org_id IS NOT NULL`,

  // ------------------------------------------------------------ audit logs
  `ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS actor_id INTEGER`,
  `UPDATE audit_logs SET created_at = change_date WHERE created_at IS NULL AND change_date IS NOT NULL`,
  `UPDATE audit_logs SET actor_id = changed_by WHERE actor_id IS NULL AND changed_by IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id)`,

  // ------------------------------------------------- camp registrations
  // Old code writes event_id, newer code writes camp_id/donation_id. Keep all.
  `ALTER TABLE camp_registrations ADD COLUMN IF NOT EXISTS camp_id INTEGER REFERENCES donation_camps(camp_id) ON DELETE CASCADE`,
  `ALTER TABLE camp_registrations ADD COLUMN IF NOT EXISTS donation_id INTEGER`,
  `CREATE INDEX IF NOT EXISTS idx_camp_registrations_camp ON camp_registrations(camp_id)`,

  // ------------------------------------------------- notification prefs
  // Models/notification_preferences.js (and the app API) still uses these names;
  // the SQL shape created a different, richer column set.
  `ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS ngos_only INTEGER DEFAULT 0`,
  `ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS hospital_only INTEGER DEFAULT 0`,
  `ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS blood_group_notifications INTEGER DEFAULT 1`,
  `ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS event_notifications INTEGER DEFAULT 1`,
  `ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS reminder_notifications INTEGER DEFAULT 1`,

  // ------------------------------------------------- donation_records
  // Added by scripts/migrate6.js in dev; make sure production has them.
  `ALTER TABLE donation_records ADD COLUMN IF NOT EXISTS result_summary TEXT`,
  `ALTER TABLE donation_records ADD COLUMN IF NOT EXISTS result_abnormal INTEGER DEFAULT 0`,
  `ALTER TABLE donation_records ADD COLUMN IF NOT EXISTS report_base64 TEXT`,
  `ALTER TABLE donation_records ADD COLUMN IF NOT EXISTS verified_by INTEGER`,
  `ALTER TABLE donation_records ADD COLUMN IF NOT EXISTS verified_at TIMESTAMP`,
];

(async () => {
  const client = await pool.connect();
  let ok = 0;
  try {
    // Read-only lookups (pg_tables / information_schema) are used by the ALTER
    // statements above; every statement here is additive and idempotent.
    for (const sql of S) {
      try {
        await client.query(sql);
        ok++;
      } catch (e) {
        console.error('FAIL', sql.slice(0, 70).replace(/\s+/g, ' '), '-', e.message);
      }
    }

    const counts = await client.query(`
      SELECT
        (SELECT COUNT(*)::int FROM donor_matches) AS donor_matches,
        (SELECT COUNT(*)::int FROM stock_movements) AS stock_movements,
        (SELECT COUNT(*)::int FROM hospitals WHERE org_id IS NOT NULL) AS hospitals_with_org,
        (SELECT COUNT(*)::int FROM blood_banks WHERE org_id IS NOT NULL) AS banks_with_org,
        (SELECT COUNT(*)::int FROM ngos WHERE org_id IS NOT NULL) AS ngos_with_org
    `).catch(() => ({ rows: [{}] }));

    console.log(`Foundation migration: ${ok}/${S.length} applied.`);
    console.log('after:', counts.rows[0]);
  } finally {
    client.release();
    await pool.end();
  }
})();
