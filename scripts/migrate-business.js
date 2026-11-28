/**
 * Safe migration: businesses, offers, promo codes.
 * Idempotent. Run: node scripts/migrate-business.js
 */
require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false } });

const S = [
  `INSERT INTO roles (role_id, role_name, description) VALUES (7,'BUSINESS','Business / advertiser') ON CONFLICT (role_id) DO NOTHING`,
  `CREATE TABLE IF NOT EXISTS businesses (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    name VARCHAR(300) NOT NULL,
    official_email VARCHAR(200) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    rejection_reason TEXT,
    reviewed_by INTEGER,
    reviewed_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (official_email)
  )`,
  `CREATE TABLE IF NOT EXISTS offers (
    id SERIAL PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    title VARCHAR(300) NOT NULL,
    discount VARCHAR(100),
    expiry DATE,
    total_limit INTEGER,
    terms TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    rejection_reason TEXT,
    reviewed_by INTEGER,
    reviewed_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS promo_codes (
    id SERIAL PRIMARY KEY,
    offer_id INTEGER NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
    donor_user_id INTEGER NOT NULL,
    code VARCHAR(40) NOT NULL UNIQUE,
    status VARCHAR(20) NOT NULL DEFAULT 'ISSUED',
    redeemed_at TIMESTAMP,
    issued_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_promo_codes_donor ON promo_codes(donor_user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_offers_status ON offers(status)`,
];

(async () => {
  let ok = 0;
  for (const sql of S) { try { await pool.query(sql); ok++; } catch (e) { console.error('FAIL', sql.slice(0, 50), '-', e.message); } }
  console.log(`Business migration: ${ok}/${S.length} applied.`);
  await pool.end();
})();