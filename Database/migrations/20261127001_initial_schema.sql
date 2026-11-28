-- PostgreSQL Initial Schema Migration for e-Blood
-- Converted from Oracle Database schema
-- Target: PostgreSQL 19, database 'eblood'

-- ============================================
-- Migration tracking table (prevent re-application)
-- ============================================

CREATE TABLE IF NOT EXISTS migration_tracking (
  migration_name VARCHAR(100) PRIMARY KEY,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Mark this migration as started
INSERT INTO migration_tracking (migration_name) VALUES ('20261127001_initial_schema')
  ON CONFLICT (migration_name) DO NOTHING;
COMMIT;

-- ============================================
-- Enum and lookup tables
-- ============================================

-- User roles
INSERT INTO roles (role_id, role_name, description) VALUES
  (1, 'ADMIN', 'System administrator'),
  (2, 'CUSTOMER', 'Customer / donor user'),
  (3, 'HOSPITAL', 'Hospital account'),
  (4, 'NGO', 'Non-Government Organization'),
  (5, 'BLOOD_BANK', 'Blood bank account')
ON CONFLICT (role_id) DO NOTHING;

-- Organizations (parent table for hospitals, NGOs, blood banks)
INSERT INTO organizations (org_id, org_type, registration_number, name, email, phone, password_hash, verification_status, created_at, updated_at)
SELECT 1, 'HOSPITAL', 'ADMIN-001', 'e-Blood Administrator', 'admin@eblood.example', '0000000000', 'hashed_password', 'APPROVED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM organizations WHERE org_type = 'HOSPITAL')
LIMIT 1;

INSERT INTO organizations (org_id, org_type, registration_number, name, email, phone, password_hash, verification_status, created_at, updated_at)
SELECT 2, 'NGO', 'ADMIN-002', 'e-Blood NGO', 'ngo@eblood.example', '0000000000', 'hashed_password', 'APPROVED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM organizations WHERE org_type = 'NGO')
LIMIT 1;

INSERT INTO organizations (org_id, org_type, registration_number, name, email, phone, password_hash, verification_status, created_at, updated_at)
SELECT 3, 'BLOOD_BANK', 'ADMIN-003', 'e-Blood Blood Bank', 'bank@eblood.example', '0000000000', 'hashed_password', 'APPROVED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM organizations WHERE org_type = 'BLOOD_BANK')
LIMIT 1;

-- ============================================
-- Core tables
-- ============================================

-- Blood components (lookup table)
CREATE TABLE IF NOT EXISTS blood_components (
  component_id SERIAL PRIMARY KEY,
  group_name VARCHAR(20) NOT NULL,
  component_type VARCHAR(20) NOT NULL,
  description VARCHAR(200)
);

-- Insert default blood components if not present
INSERT INTO blood_components (group_name, component_type, description) VALUES
  ('A+', 'Whole Blood', 'Positive blood type'),
  ('A-', 'Whole Blood', 'Negative blood type'),
  ('B+', 'Whole Blood', 'Positive blood type'),
  ('B-', 'Whole Blood', 'Negative blood type'),
  ('AB+', 'Whole Blood', 'Positive blood type'),
  ('AB-', 'Whole Blood', 'Negative blood type'),
  ('O+', 'Whole Blood', 'Positive blood type'),
  ('O-', 'Whole Blood', 'Negative blood type'),
  ('A+', 'PRBC', 'A Positive Packed Red Blood Cells'),
  ('O-', 'PRBC', 'O Negative Packed Red Blood Cells'),
  ('A+', 'Platelets', 'A Positive Platelets'),
  ('AB+', 'Platelets', 'AB Positive Platelets'),
  ('A+', 'FFP', 'A Positive Fresh Frozen Plasma'),
  ('AB', 'FFP', 'AB Fresh Frozen Plasma')
ON CONFLICT (component_id) DO NOTHING;

-- ============================================
-- Audit Log
-- ============================================

CREATE TABLE IF NOT EXISTS audit_logs (
  log_id SERIAL PRIMARY KEY,
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(50) NOT NULL,
  entity_id INTEGER,
  changed_by INTEGER,
  change_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  old_values TEXT,
  new_values TEXT,
  ip_address VARCHAR(50)
);

-- ============================================
-- Indexes
-- ============================================

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_blood_group ON users(blood_group);
CREATE INDEX IF NOT EXISTS idx_organizations_email ON organizations(email);
CREATE INDEX IF NOT EXISTS idx_organizations_type ON organizations(org_type);
CREATE INDEX IF NOT EXISTS idx_blood_requests_status ON blood_requests(status);
CREATE INDEX IF NOT EXISTS idx_blood_requests_hospital ON blood_requests(hospital_id);
CREATE INDEX IF NOT EXISTS idx_donor_invitations_request ON donor_invitations(request_id);
CREATE INDEX IF NOT EXISTS idx_donor_invitations_user ON donor_invitations(user_id);
CREATE INDEX IF NOT EXISTS idx_donation_records_request ON donation_records(request_id);
CREATE INDEX IF NOT EXISTS idx_donation_records_donor ON donation_records(donor_user_id);
CREATE INDEX IF NOT EXISTS idx_medical_reports_user ON medical_reports(user_id);
CREATE INDEX IF NOT EXISTS idx_medical_reports_hospital ON medical_reports(hospital_org_id);
CREATE INDEX IF NOT EXISTS idx_consent_user_type ON consent_records(user_id, consent_type);
CREATE INDEX IF NOT EXISTS idx_events_organizer ON events(organizer);
CREATE INDEX IF NOT EXISTS idx_events_date ON events(date);

COMMIT;