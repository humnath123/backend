-- Migration: Add hospital_name, blood_bank_name, and total_donations_at_issue to certificates
-- Applied after: 20261129001_complete_schema.sql

ALTER TABLE certificates 
ADD COLUMN IF NOT EXISTS hospital_name VARCHAR(255),
ADD COLUMN IF NOT EXISTS blood_bank_name VARCHAR(255),
ADD COLUMN IF NOT EXISTS total_donations_at_issue INTEGER DEFAULT 0;

-- Update existing certificates with hospital/blood bank names from donation_records
UPDATE certificates c
SET 
  hospital_name = h.name,
  blood_bank_name = bb.name,
  total_donations_at_issue = (
    SELECT COUNT(*)::int
    FROM donation_records dr
    WHERE dr.donor_user_id = c.donor_id 
    AND dr.status = 'COMPLETED' 
    AND dr.verified_at IS NOT NULL
  )
FROM donation_records dr
LEFT JOIN hospitals h ON h.id = dr.hospital_org_id
LEFT JOIN blood_banks bb ON bb.id = dr.hospital_org_id
WHERE c.donation_id = dr.donation_id;