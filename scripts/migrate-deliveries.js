/**
 * Safe migration: deliveries, live location, temperature log.
 * Idempotent. Run: node scripts/migrate-deliveries.js
 */
require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false } });

const S = [
  `CREATE TABLE IF NOT EXISTS deliveries (
    id SERIAL PRIMARY KEY,
    request_id INTEGER,
    blood_bank_id INTEGER,
    driver_user_id INTEGER,
    driver_name VARCHAR(200),
    driver_phone VARCHAR(20),
    pickup_lat DOUBLE PRECISION,
    pickup_lng DOUBLE PRECISION,
    drop_lat DOUBLE PRECISION,
    drop_lng DOUBLE PRECISION,
    status VARCHAR(20) NOT NULL DEFAULT 'ASSIGNED',
    eta TIMESTAMP,
    delivery_code VARCHAR(40),
    temperature_log JSONB DEFAULT '[]',
    delay_alerted INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS delivery_locations (
    id SERIAL PRIMARY KEY,
    delivery_id INTEGER NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_delivery_locations ON delivery_locations(delivery_id, recorded_at)`,
];

(async () => {
  let ok = 0;
  for (const sql of S) { try { await pool.query(sql); ok++; } catch (e) { console.error('FAIL', sql.slice(0, 50), '-', e.message); } }
  console.log(`Deliveries migration: ${ok}/${S.length} applied.`);
  await pool.end();
})();