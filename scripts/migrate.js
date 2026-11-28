/**
 * Safe, idempotent migration for eBlood.
 * Creates any missing tables/columns without dropping or deleting data.
 * Run: node scripts/migrate.js
 */
require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false },
});

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS blood_components (
    component_id SERIAL PRIMARY KEY,
    group_name VARCHAR(20) NOT NULL,
    component_type VARCHAR(20) NOT NULL,
    description VARCHAR(200)
  )`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    log_id SERIAL PRIMARY KEY,
    action VARCHAR(100) NOT NULL,
    entity_type VARCHAR(50) NOT NULL,
    entity_id INTEGER,
    changed_by INTEGER,
    change_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    old_values TEXT,
    new_values TEXT,
    ip_address VARCHAR(50)
  )`,
  `CREATE TABLE IF NOT EXISTS blood_requests (
    request_id SERIAL PRIMARY KEY,
    patient_name VARCHAR(200),
    blood_group VARCHAR(5) NOT NULL,
    component VARCHAR(20) DEFAULT 'Whole Blood',
    units_requested INTEGER DEFAULT 1,
    hospital_id INTEGER,
    requested_by_role INTEGER,
    location_latitude DOUBLE PRECISION,
    location_longitude DOUBLE PRECISION,
    required_date TIMESTAMP,
    priority VARCHAR(20) DEFAULT 'NORMAL',
    contact VARCHAR(50),
    notes TEXT,
    status VARCHAR(30) DEFAULT 'PENDING',
    created_by INTEGER,
    accepted_by INTEGER,
    accepted_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS accepted_by INTEGER`,
  `ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMP`,
  `CREATE TABLE IF NOT EXISTS blood_request_history (
    history_id SERIAL PRIMARY KEY,
    request_id INTEGER NOT NULL,
    from_status VARCHAR(30),
    to_status VARCHAR(30),
    actor INTEGER,
    change_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    note TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS donor_invitations (
    invitation_id SERIAL PRIMARY KEY,
    request_id INTEGER,
    donor_user_id INTEGER,
    status VARCHAR(20) DEFAULT 'PENDING',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS donation_records (
    donation_id SERIAL PRIMARY KEY,
    donor_user_id INTEGER NOT NULL,
    request_id INTEGER,
    hospital_org_id INTEGER,
    blood_group VARCHAR(5),
    component VARCHAR(20) DEFAULT 'Whole Blood',
    units INTEGER DEFAULT 1,
    donation_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    status VARCHAR(30) DEFAULT 'SCHEDULED',
    verified_by INTEGER,
    verified_at TIMESTAMP,
    notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS medical_reports (
    report_id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    hospital_org_id INTEGER,
    report_type VARCHAR(50),
    summary TEXT,
    report_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS consent_records (
    consent_id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    consent_type VARCHAR(50),
    granted INTEGER DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS events (
    event_id SERIAL PRIMARY KEY,
    title VARCHAR(300) NOT NULL,
    description TEXT,
    banner TEXT,
    category VARCHAR(50),
    date TIMESTAMP,
    start_time VARCHAR(20),
    end_time VARCHAR(20),
    venue VARCHAR(300),
    address TEXT,
    province VARCHAR(100),
    district VARCHAR(100),
    municipality VARCHAR(100),
    ward INTEGER DEFAULT 0,
    GPS VARCHAR(100),
    contact_person VARCHAR(200),
    contact_phone VARCHAR(50),
    participating_hospital VARCHAR(300),
    target_groups VARCHAR(200),
    capacity INTEGER,
    registration_deadline TIMESTAMP,
    eligibility_info TEXT,
    instructions TEXT,
    organizer VARCHAR(300),
    status VARCHAR(30) DEFAULT 'PUBLISHED',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS camp_registrations (
    registration_id SERIAL PRIMARY KEY,
    event_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    status VARCHAR(20) DEFAULT 'JOINED',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (event_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS certificates (
    certificate_id VARCHAR(100) PRIMARY KEY,
    donation_id INTEGER,
    donor_id INTEGER NOT NULL,
    donor_name VARCHAR(200),
    blood_group VARCHAR(5),
    donation_date TIMESTAMP,
    organization_id INTEGER,
    component VARCHAR(20),
    units INTEGER,
    issued_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    verification_code VARCHAR(100),
    is_active INTEGER DEFAULT 1
  )`,
  `CREATE TABLE IF NOT EXISTS notifications (
    notification_id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    type VARCHAR(50),
    title VARCHAR(300),
    body TEXT,
    is_read INTEGER DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS rewards (
    reward_id SERIAL PRIMARY KEY,
    name VARCHAR(200) NOT NULL,
    description TEXT,
    kind VARCHAR(50) DEFAULT 'COUPON',
    value VARCHAR(100),
    donations_required INTEGER DEFAULT 1,
    active INTEGER DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS reward_claims (
    claim_id SERIAL PRIMARY KEY,
    reward_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    claimed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (reward_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_blood_requests_status ON blood_requests(status)`,
  `CREATE INDEX IF NOT EXISTS idx_blood_requests_created_by ON blood_requests(created_by)`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_donation_records_donor ON donation_records(donor_user_id)`,
];

(async () => {
  let ok = 0;
  for (const sql of STATEMENTS) {
    try {
      await pool.query(sql);
      ok++;
    } catch (e) {
      console.error('FAIL:', sql.slice(0, 60), '-', e.message);
    }
  }
  console.log(`Migration done: ${ok}/${STATEMENTS.length} statements applied.`);
  await pool.end();
})();