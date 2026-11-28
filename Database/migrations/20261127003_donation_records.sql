-- PostgreSQL Migration: Donation Records
-- Converted from Oracle Database schema
-- Target: PostgreSQL 19, database 'eblood'

-- ============================================
-- Donation Records table
-- ============================================

CREATE TABLE IF NOT EXISTS donation_records (
  donation_id SERIAL PRIMARY KEY,
  request_id INTEGER NOT NULL,
  donor_user_id INTEGER NOT NULL,
  blood_group VARCHAR(5) NOT NULL,
  component VARCHAR(20) NOT NULL,
  units_donated INTEGER NOT NULL,
  collection_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
  blood_bank_org_id INTEGER,
  status VARCHAR(20) DEFAULT 'COMPLETED' CHECK (status IN ('SCHEDULED', 'COMPLETED', 'CANCELLED')),
  certificate_issued INTEGER DEFAULT 0,
  certificate_id INTEGER,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_donation_request FOREIGN KEY (request_id) REFERENCES blood_requests (request_id) ON DELETE CASCADE,
  CONSTRAINT fk_donation_user FOREIGN KEY (donor_user_id) REFERENCES users (user_id) ON DELETE CASCADE,
  CONSTRAINT fk_donation_blood_bank FOREIGN KEY (blood_bank_org_id) REFERENCES organizations (org_id) ON DELETE SET NULL
);

-- Create indexes for faster lookup
CREATE INDEX IF NOT EXISTS idx_donation_records_request ON donation_records (request_id);
CREATE INDEX IF NOT EXISTS idx_donation_records_donor ON donation_records (donor_user_id);

COMMIT;