/**
 * Safe migration: blood availability alerts.
 * Idempotent. Run: node scripts/migrate-availability.js
 */
require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false } });

const S = [
  `CREATE TABLE IF NOT EXISTS stock_alerts (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    blood_group VARCHAR(5),
    component VARCHAR(30),
    district_id INTEGER,
    notified INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_stock_alerts_open ON stock_alerts(notified, blood_group, component)`,
];

(async () => {
  let ok = 0;
  for (const sql of S) { try { await pool.query(sql); ok++; } catch (e) { console.error('FAIL', sql.slice(0, 50), '-', e.message); } }
  console.log(`Availability migration: ${ok}/${S.length} applied.`);
  await pool.end();
})();