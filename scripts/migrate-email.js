/**
 * Safe migration: email queue, delivery log, unsubscribe.
 * Idempotent. Run: node scripts/migrate-email.js
 */
require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false } });

const S = [
  `CREATE TABLE IF NOT EXISTS email_queue (
    id SERIAL PRIMARY KEY,
    to_email VARCHAR(200) NOT NULL,
    subject VARCHAR(300),
    template VARCHAR(80),
    data JSONB,
    essential INTEGER NOT NULL DEFAULT 0,
    status VARCHAR(20) NOT NULL DEFAULT 'QUEUED',
    attempts INTEGER NOT NULL DEFAULT 0,
    available_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    last_error TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS email_log (
    id SERIAL PRIMARY KEY,
    to_email VARCHAR(200),
    subject VARCHAR(300),
    template VARCHAR(80),
    status VARCHAR(20),
    provider VARCHAR(40),
    error TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS email_unsubscribe (
    email VARCHAR(200) PRIMARY KEY,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_email_queue_status ON email_queue(status, available_at)`,
  `CREATE INDEX IF NOT EXISTS idx_email_log_created ON email_log(created_at)`,
];

(async () => {
  let ok = 0;
  for (const sql of S) { try { await pool.query(sql); ok++; } catch (e) { console.error('FAIL', sql.slice(0, 50), '-', e.message); } }
  console.log(`Email migration: ${ok}/${S.length} applied.`);
  await pool.end();
})();