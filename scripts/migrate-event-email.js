/**
 * Safe migration: event email dedupe + reminders.
 * Idempotent. Run: node scripts/migrate-event-email.js
 */
require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false } });

const S = [
  `ALTER TABLE email_queue ADD COLUMN IF NOT EXISTS dedupe_key VARCHAR(200)`,
  `ALTER TABLE email_log ADD COLUMN IF NOT EXISTS dedupe_key VARCHAR(200)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_email_queue_dedupe ON email_queue (dedupe_key) WHERE dedupe_key IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_email_log_dedupe ON email_log (dedupe_key) WHERE dedupe_key IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS event_reminders (
    id SERIAL PRIMARY KEY,
    event_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    email VARCHAR(200) NOT NULL,
    remind_at TIMESTAMP NOT NULL,
    kind VARCHAR(20) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'SCHEDULED',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (event_id, user_id, kind)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_event_reminders_due ON event_reminders(status, remind_at)`,
];

(async () => {
  let ok = 0;
  for (const sql of S) { try { await pool.query(sql); ok++; } catch (e) { console.error('FAIL', sql.slice(0, 50), '-', e.message); } }
  console.log(`Event-email migration: ${ok}/${S.length} applied.`);
  await pool.end();
})();