/**
 * Safe migration: password resets, token versioning, ORGANIZATION role + org_accounts.
 * Idempotent. Run: node scripts/migrate-auth-org.js
 */
require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false } });

const S = [
  `CREATE TABLE IF NOT EXISTS password_resets (
    id SERIAL PRIMARY KEY,
    email VARCHAR(200) NOT NULL,
    code_hash VARCHAR(128) NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at TIMESTAMP NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    resend_after TIMESTAMP NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS reset_tokens (
    id SERIAL PRIMARY KEY,
    email VARCHAR(200) NOT NULL,
    token_hash VARCHAR(128) NOT NULL,
    expires_at TIMESTAMP NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0`,
  `INSERT INTO roles (role_id, role_name, description) VALUES (6,'ORGANIZATION','Organization / group') ON CONFLICT (role_id) DO NOTHING`,
  `CREATE TABLE IF NOT EXISTS org_accounts (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    name VARCHAR(300) NOT NULL,
    type VARCHAR(30) NOT NULL,
    registration_number VARCHAR(80),
    issuing_office VARCHAR(200),
    pan VARCHAR(9),
    description TEXT,
    official_email VARCHAR(200) NOT NULL,
    phone VARCHAR(20),
    website VARCHAR(300),
    contact_person_name VARCHAR(200),
    contact_person_position VARCHAR(100),
    contact_person_mobile VARCHAR(20),
    province_id INTEGER REFERENCES provinces(id),
    district_id INTEGER REFERENCES districts(id),
    municipality_id INTEGER REFERENCES municipalities(id),
    ward INTEGER,
    street VARCHAR(300),
    status VARCHAR(20) NOT NULL DEFAULT 'UNVERIFIED',
    rejection_reason TEXT,
    reviewed_by INTEGER,
    reviewed_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (official_email)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_org_accounts_status ON org_accounts(status)`,
  `CREATE INDEX IF NOT EXISTS idx_password_resets_email ON password_resets(email)`,
];

(async () => {
  let ok = 0;
  for (const sql of S) { try { await pool.query(sql); ok++; } catch (e) { console.error('FAIL', sql.slice(0, 50), '-', e.message); } }
  console.log(`Auth/Org migration: ${ok}/${S.length} applied.`);
  await pool.end();
})();