-- PostgreSQL: Preserve organization rows while allowing the NGO statuses required by auth.
-- Converting from Oracle check constraint to PostgreSQL-compatible constraint.

-- ============================================
-- Add replacement check constraint before modifying existing ones
-- ============================================

DO $$
DECLARE
  old_constraint RECORD;
BEGIN
  -- Add the new combined check constraint (will validate existing data)
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'ck_org_verification_status' AND table_name = 'organizations') THEN
    ALTER TABLE organizations ADD CONSTRAINT ck_org_verification_status CHECK (
      (org_type IN ('HOSPITAL', 'BLOOD_BANK')
        AND verification_status IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'))
      OR
      (org_type = 'NGO'
        AND verification_status IN (
          'UNVERIFIED', 'PENDING_VERIFICATION', 'VERIFIED', 'REJECTED', 'SUSPENDED'
        ))
    );
  END IF;

  -- Drop old verification_status constraints (that only had APPROVED)
  -- Check for and remove any legacy constraints mentioning VERIFICATION_STATUS with APPROVED
  FOR old_constraint IN
    SELECT constraint_name
    FROM information_schema.table_constraints
    WHERE table_name = 'organizations'
      AND constraint_type = 'C'
      AND constraint_name <> 'ck_org_verification_status'
      AND UPPER(constraint_schema || '.' || constraint_name) LIKE '%VERIFICATION_STATUS%IN%'
      AND UPPER(constraint_schema || '.' || constraint_name) LIKE '%APPROVED%'
  LOOP
    EXECUTE 'ALTER TABLE organizations DROP CONSTRAINT ' || old_constraint.constraint_name;
  END LOOP;
END $$;

-- ============================================
-- Update existing organization statuses to valid values if needed
-- ============================================

DO $$
BEGIN
  -- Set HOSPITAL and BLOOD_BANK statuses to PENDING if they have invalid values
  UPDATE organizations
  SET verification_status = 'PENDING'
  WHERE org_type IN ('HOSPITAL', 'BLOOD_BANK')
    AND verification_status IS NOT NULL
    AND NOT (verification_status IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'));

  -- Set NGO statuses to UNVERIFIED if they have invalid values
  UPDATE organizations
  SET verification_status = 'UNVERIFIED'
  WHERE org_type = 'NGO'
    AND verification_status IS NOT NULL
    AND NOT (verification_status IN ('UNVERIFIED', 'PENDING_VERIFICATION', 'VERIFIED', 'REJECTED', 'SUSPENDED'));
END $$;

COMMIT;