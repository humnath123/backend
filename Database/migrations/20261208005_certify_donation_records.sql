-- Allow certificates to refer to the donation_records used by the current
-- hospital and blood-bank workflows while preserving legacy donations links.
ALTER TABLE certificates
  ALTER COLUMN donation_id DROP NOT NULL;

ALTER TABLE certificates
  ADD COLUMN IF NOT EXISTS donation_record_id INTEGER
  REFERENCES donation_records(donation_id) ON DELETE CASCADE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_certificates_donation_record
  ON certificates (donation_record_id)
  WHERE donation_record_id IS NOT NULL;
