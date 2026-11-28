/**
 * Safe migration for Nepal location tables + customers.
 * Idempotent; does not drop or delete data.
 * Run: node scripts/migrate-locations.js
 */
require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false } });

const S = [
  `CREATE TABLE IF NOT EXISTS provinces (
    id INTEGER PRIMARY KEY,
    name VARCHAR(120) NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS districts (
    id INTEGER PRIMARY KEY,
    province_id INTEGER NOT NULL REFERENCES provinces(id),
    name VARCHAR(120) NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS municipalities (
    id INTEGER PRIMARY KEY,
    district_id INTEGER NOT NULL REFERENCES districts(id),
    name VARCHAR(160) NOT NULL,
    type VARCHAR(40),
    ward_count INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS customers (
    user_id INTEGER PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    province_id INTEGER REFERENCES provinces(id),
    district_id INTEGER REFERENCES districts(id),
    municipality_id INTEGER REFERENCES municipalities(id),
    ward INTEGER,
    street VARCHAR(300),
    consent INTEGER DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_districts_province ON districts(province_id)`,
  `CREATE INDEX IF NOT EXISTS idx_municipalities_district ON municipalities(district_id)`,
];

(async () => {
  let ok = 0;
  for (const sql of S) {
    try { await pool.query(sql); ok++; } catch (e) { console.error('FAIL', sql.slice(0, 50), '-', e.message); }
  }
  console.log(`Locations migration: ${ok}/${S.length} applied.`);
  await pool.end();
})();