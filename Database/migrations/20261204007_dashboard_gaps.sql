-- 20261204007_dashboard_gaps.sql
-- Completes remaining dashboard tables and constraints:
--   - hospital_blood_issues      (hospital blood issue & distribution records)
--   - blood_bank_issues          (blood bank blood issue & dispatch records)
--   - volunteer_certificates     (NGO camp volunteer certificates + QR verify)
--   - ngo_financial_entries      (NGO financial transparency ledger)
--   - org_member_certificates    (Organization participant certificates + QR verify)
--   - user_preferences           (Shared appearance: dark/light mode & accessibility)
--   - support_tickets COMPLAINT category & camp_registrations.event_id compatibility
--
-- Idempotent: safe to re-run.

BEGIN;

-- ------------------------------------------ Hospital issue & distribution ---
CREATE TABLE IF NOT EXISTS hospital_blood_issues (
  id SERIAL PRIMARY KEY,
  hospital_id INTEGER NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
  request_id INTEGER REFERENCES blood_requests(request_id) ON DELETE SET NULL,
  blood_group VARCHAR(5) NOT NULL,
  component VARCHAR(20) NOT NULL DEFAULT 'WHOLE_BLOOD',
  units INTEGER NOT NULL CHECK (units > 0),
  patient_name VARCHAR(200) NOT NULL,
  ward VARCHAR(100),
  issued_to VARCHAR(200),
  crossmatch_ref VARCHAR(100),
  notes VARCHAR(500),
  issued_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  issued_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_hospital_issues_hosp ON hospital_blood_issues (hospital_id, issued_at DESC);
CREATE INDEX IF NOT EXISTS idx_hospital_issues_req ON hospital_blood_issues (request_id);

-- ---------------------------------------- Blood bank issue & dispatch -------
CREATE TABLE IF NOT EXISTS blood_bank_issues (
  id SERIAL PRIMARY KEY,
  blood_bank_id INTEGER NOT NULL REFERENCES blood_banks(id) ON DELETE CASCADE,
  unit_id INTEGER NOT NULL REFERENCES blood_units(id) ON DELETE RESTRICT,
  request_id INTEGER REFERENCES blood_requests(request_id) ON DELETE SET NULL,
  hospital_id INTEGER REFERENCES hospitals(id) ON DELETE SET NULL,
  recipient_name VARCHAR(200),
  blood_group VARCHAR(5) NOT NULL,
  component VARCHAR(20) NOT NULL,
  dispatch_method VARCHAR(30) NOT NULL DEFAULT 'COURIER'
    CHECK (dispatch_method IN ('PICKUP', 'COURIER', 'AMBULANCE', 'INTERNAL')),
  driver_name VARCHAR(200),
  driver_phone VARCHAR(30),
  vehicle_number VARCHAR(50),
  dispatched_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  issued_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  notes VARCHAR(500)
);
CREATE INDEX IF NOT EXISTS idx_bb_issues_bank ON blood_bank_issues (blood_bank_id, dispatched_at DESC);
CREATE INDEX IF NOT EXISTS idx_bb_issues_unit ON blood_bank_issues (unit_id);

-- ---------------------------------------- NGO volunteer certificates --------
CREATE TABLE IF NOT EXISTS volunteer_certificates (
  certificate_id VARCHAR(50) PRIMARY KEY,
  camp_id INTEGER NOT NULL REFERENCES donation_camps(camp_id) ON DELETE CASCADE,
  ngo_id INTEGER REFERENCES ngos(id) ON DELETE SET NULL,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  volunteer_name VARCHAR(200) NOT NULL,
  role VARCHAR(60) NOT NULL DEFAULT 'VOLUNTEER',
  hours_logged NUMERIC(6, 2) NOT NULL DEFAULT 0,
  camp_title VARCHAR(200) NOT NULL,
  camp_date DATE,
  ngo_name VARCHAR(200),
  verification_code VARCHAR(100) NOT NULL UNIQUE,
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  issued_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  issued_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (camp_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_vol_certs_user ON volunteer_certificates (user_id, issued_at DESC);

-- ---------------------------------------- NGO financial transparency --------
CREATE TABLE IF NOT EXISTS ngo_financial_entries (
  id SERIAL PRIMARY KEY,
  ngo_id INTEGER NOT NULL REFERENCES ngos(id) ON DELETE CASCADE,
  camp_id INTEGER REFERENCES donation_camps(camp_id) ON DELETE SET NULL,
  entry_type VARCHAR(10) NOT NULL CHECK (entry_type IN ('INCOME', 'EXPENSE')),
  category VARCHAR(80) NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  currency VARCHAR(10) NOT NULL DEFAULT 'NPR',
  source_or_payee VARCHAR(200),
  description VARCHAR(500),
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
  recorded_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_ngo_finances_ngo ON ngo_financial_entries (ngo_id, entry_date DESC);

-- ---------------------------------------- Org participant certificates ------
CREATE TABLE IF NOT EXISTS org_member_certificates (
  certificate_id VARCHAR(50) PRIMARY KEY,
  organization_id INTEGER NOT NULL,
  campaign_id INTEGER NOT NULL REFERENCES org_campaigns(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES org_members(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  member_name VARCHAR(200) NOT NULL,
  organization_name VARCHAR(200),
  campaign_title VARCHAR(200) NOT NULL,
  verification_code VARCHAR(100) NOT NULL UNIQUE,
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  issued_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  issued_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (campaign_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_org_certs_org ON org_member_certificates (organization_id, issued_at DESC);
CREATE INDEX IF NOT EXISTS idx_org_certs_user ON org_member_certificates (user_id);

-- ---------------------------------------- Shared appearance & accessibility -
CREATE TABLE IF NOT EXISTS user_preferences (
  user_id INTEGER PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  theme VARCHAR(10) NOT NULL DEFAULT 'system' CHECK (theme IN ('light', 'dark', 'system')),
  language VARCHAR(5) NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ne')),
  high_contrast BOOLEAN NOT NULL DEFAULT FALSE,
  large_text BOOLEAN NOT NULL DEFAULT FALSE,
  font_scale NUMERIC(3, 2) NOT NULL DEFAULT 1.00 CHECK (font_scale BETWEEN 0.80 AND 2.00),
  reduce_motion BOOLEAN NOT NULL DEFAULT FALSE,
  screen_reader_hints BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Allow COMPLAINT category on support_tickets.
DO $$
DECLARE
  c_name TEXT;
BEGIN
  SELECT conname INTO c_name
  FROM pg_constraint
  WHERE conrelid = 'support_tickets'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%category%';
  IF c_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE support_tickets DROP CONSTRAINT %I', c_name);
  END IF;
  ALTER TABLE support_tickets
    ADD CONSTRAINT support_tickets_category_check
    CHECK (category IN ('ACCOUNT', 'DONATION', 'REQUEST', 'APP', 'CERTIFICATE', 'COMPLAINT', 'OTHER'));
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

-- Ensure camp_registrations has event_id compatible with legacy queries if missing.
ALTER TABLE camp_registrations ADD COLUMN IF NOT EXISTS event_id INTEGER;
UPDATE camp_registrations SET event_id = camp_id WHERE event_id IS NULL AND camp_id IS NOT NULL;
UPDATE camp_registrations SET camp_id = event_id WHERE camp_id IS NULL AND event_id IS NOT NULL;

-- Ensure users.preferred_language exists (also added in localization migrations).
ALTER TABLE users ADD COLUMN IF NOT EXISTS preferred_language VARCHAR(5) DEFAULT 'en';

-- Seed ngo_fundraising_enabled default setting (false by default).
INSERT INTO platform_settings (setting_key, setting_value, description)
VALUES ('ngo_fundraising_enabled', 'false'::jsonb, 'Whether NGO financial transparency/fundraising ledger is active')
ON CONFLICT (setting_key) DO NOTHING;

COMMIT;
