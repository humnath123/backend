-- Allow certificates to refer to the donation_records used by the current
-- hospital and blood-bank workflows while preserving legacy donations links.
ALTER TABLE donation_records
  ADD COLUMN IF NOT EXISTS hospital_org_id INTEGER
  REFERENCES hospitals(id) ON DELETE SET NULL;

ALTER TABLE donation_records
  ADD COLUMN IF NOT EXISTS result_summary TEXT,
  ADD COLUMN IF NOT EXISTS result_abnormal INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS report_base64 TEXT,
  ADD COLUMN IF NOT EXISTS verified_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMP;

ALTER TABLE certificates
  ADD COLUMN IF NOT EXISTS hospital_name VARCHAR(255),
  ADD COLUMN IF NOT EXISTS blood_bank_name VARCHAR(255),
  ADD COLUMN IF NOT EXISTS total_donations_at_issue INTEGER NOT NULL DEFAULT 0;

ALTER TABLE certificates
  ALTER COLUMN donation_id DROP NOT NULL;

ALTER TABLE certificates
  ADD COLUMN IF NOT EXISTS donation_record_id INTEGER
  REFERENCES donation_records(donation_id) ON DELETE CASCADE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_certificates_donation_record
  ON certificates (donation_record_id)
  WHERE donation_record_id IS NOT NULL;
