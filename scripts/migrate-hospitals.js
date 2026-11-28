/**
 * Safe migration for hospital registration + documents.
 * Idempotent. Run: node scripts/migrate-hospitals.js
 */
require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false } });

const S = [
  `CREATE TABLE IF NOT EXISTS hospitals (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    name VARCHAR(300) NOT NULL,
    type VARCHAR(30) NOT NULL,
    licence_number VARCHAR(60) NOT NULL,
    issuing_authority VARCHAR(200),
    licence_expiry DATE,
    pan VARCHAR(9),
    official_email VARCHAR(200) NOT NULL,
    phone VARCHAR(20),
    emergency_phone VARCHAR(20),
    website VARCHAR(300),
    contact_person_name VARCHAR(200),
    contact_person_position VARCHAR(100),
    contact_person_mobile VARCHAR(20),
    province_id INTEGER REFERENCES provinces(id),
    district_id INTEGER REFERENCES districts(id),
    municipality_id INTEGER REFERENCES municipalities(id),
    ward INTEGER,
    street VARCHAR(300),
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    has_blood_bank INTEGER DEFAULT 0,
    open_24_hours INTEGER DEFAULT 0,
    ambulance_available INTEGER DEFAULT 0,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    rejection_reason TEXT,
    reviewed_by INTEGER,
    reviewed_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (official_email),
    UNIQUE (licence_number)
  )`,
  `CREATE TABLE IF NOT EXISTS hospital_documents (
    id SERIAL PRIMARY KEY,
    hospital_id INTEGER NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    doc_type VARCHAR(30) NOT NULL,
    file_name VARCHAR(300),
    mime VARCHAR(100),
    size INTEGER,
    content_base64 TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_hospitals_status ON hospitals(status)`,
];

(async () => {
  let ok = 0;
  for (const sql of S) {
    try { await pool.query(sql); ok++; } catch (e) { console.error('FAIL', sql.slice(0, 50), '-', e.message); }
  }
  console.log(`Hospital migration: ${ok}/${S.length} applied.`);
  await pool.end();
})();