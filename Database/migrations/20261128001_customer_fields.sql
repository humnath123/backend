-- PostgreSQL Migration: Customer Registration New Fields
-- Converting from Oracle ALTER TABLE to PostgreSQL.

-- ============================================
-- Add new columns to users table
-- ============================================

DO $$
BEGIN
  -- Add address column if not exists
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'address') THEN
    ALTER TABLE users ADD COLUMN address VARCHAR(500);
  END IF;

  -- Add last_donation_date column if not exists
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'last_donation_date') THEN
    ALTER TABLE users ADD COLUMN last_donation_date DATE;
  END IF;

  -- Add available_to_donate column if not exists
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'available_to_donate') THEN
    ALTER TABLE users ADD COLUMN available_to_donate INTEGER DEFAULT 0 CHECK (available_to_donate IN (0, 1));
  END IF;
END $$;