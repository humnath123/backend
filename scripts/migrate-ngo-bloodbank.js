/**
 * Safe migration for NGO + Blood Bank registration and stock.
 * Idempotent. Run: node scripts/migrate-ngo-bloodbank.js
 */
require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false } });

const S = [
  `CREATE TABLE IF NOT EXISTS ngos (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    name VARCHAR(300) NOT NULL,
    dao_registration_number VARCHAR(80) NOT NULL,
    registration_district_id INTEGER REFERENCES districts(id),
    registration_date VARCHAR(40),
    registration_calendar VARCHAR(10) DEFAULT 'AD',
    last_renewal_date VARCHAR(40),
    pan VARCHAR(9),
    swc_affiliation_number VARCHAR(80),
    official_email VARCHAR(200) NOT NULL,
    phone VARCHAR(20),
    website VARCHAR(300),
    description TEXT,
    contact_person_name VARCHAR(200),
    contact_person_position VARCHAR(100),
    contact_person_mobile VARCHAR(20),
    province_id INTEGER REFERENCES provinces(id),
    district_id INTEGER REFERENCES districts(id),
    municipality_id INTEGER REFERENCES municipalities(id),
    ward INTEGER,
    street VARCHAR(300),
    organizes_camps INTEGER DEFAULT 0,
    provides_transport INTEGER DEFAULT 0,
    volunteers INTEGER,
    vehicles INTEGER,
    working_districts VARCHAR(300),
    status VARCHAR(20) NOT NULL DEFAULT 'UNVERIFIED',
    rejection_reason TEXT,
    reviewed_by INTEGER,
    reviewed_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (official_email)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_ngo_dao_district ON ngos (dao_registration_number, registration_district_id)`,
  `CREATE TABLE IF NOT EXISTS blood_banks (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    name VARCHAR(300) NOT NULL,
    operator_type VARCHAR(30) NOT NULL,
    parent_organization VARCHAR(300),
    licence_number VARCHAR(60) NOT NULL,
    issuing_authority VARCHAR(200),
    licence_expiry DATE,
    pan VARCHAR(9),
    official_email VARCHAR(200) NOT NULL,
    phone VARCHAR(20),
    emergency_phone VARCHAR(20),
    password_hash VARCHAR(200),
    incharge_name VARCHAR(200),
    incharge_position VARCHAR(100),
    incharge_qualification VARCHAR(200),
    incharge_registration_number VARCHAR(80),
    incharge_mobile VARCHAR(20),
    province_id INTEGER REFERENCES provinces(id),
    district_id INTEGER REFERENCES districts(id),
    municipality_id INTEGER REFERENCES municipalities(id),
    ward INTEGER,
    street VARCHAR(300),
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    open_24_hours INTEGER DEFAULT 0,
    opening_hours VARCHAR(100),
    components VARCHAR(300),
    storage_capacity INTEGER,
    delivery_available INTEGER DEFAULT 0,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    rejection_reason TEXT,
    reviewed_by INTEGER,
    reviewed_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (official_email),
    UNIQUE (licence_number)
  )`,
  `CREATE TABLE IF NOT EXISTS org_documents (
    id SERIAL PRIMARY KEY,
    org_type VARCHAR(20) NOT NULL,
    org_id INTEGER NOT NULL,
    doc_type VARCHAR(40) NOT NULL,
    file_name VARCHAR(300),
    mime VARCHAR(100),
    size INTEGER,
    content_base64 TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS blood_bank_stock (
    id SERIAL PRIMARY KEY,
    blood_bank_id INTEGER NOT NULL REFERENCES blood_banks(id) ON DELETE CASCADE,
    blood_group VARCHAR(5) NOT NULL,
    component VARCHAR(30) NOT NULL,
    units INTEGER NOT NULL CHECK (units >= 0),
    reserved INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
    collection_date DATE,
    expiry_date DATE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ngos_status ON ngos(status)`,
  `CREATE INDEX IF NOT EXISTS idx_blood_banks_status ON blood_banks(status)`,
  `CREATE INDEX IF NOT EXISTS idx_stock_bank ON blood_bank_stock(blood_bank_id)`,
];

(async () => {
  let ok = 0;
  for (const sql of S) {
    try { await pool.query(sql); ok++; } catch (e) { console.error('FAIL', sql.slice(0, 50), '-', e.message); }
  }
  console.log(`NGO/BloodBank migration: ${ok}/${S.length} applied.`);
  await pool.end();
})();