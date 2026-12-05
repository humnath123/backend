-- Migration: Admin Credential Change OTP
-- Adds OTP table for admin email/password changes with purpose tracking

-- ============================================
-- Admin Credential OTP table for email/password changes
-- ============================================
CREATE TABLE IF NOT EXISTS admin_credential_otp_codes (
  otp_id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  otp_hash VARCHAR(64) NOT NULL, -- SHA-256 hash of the 6-digit OTP
  purpose VARCHAR(20) NOT NULL CHECK (purpose IN ('EMAIL_CHANGE', 'PASSWORD_CHANGE')),
  new_email VARCHAR(255), -- For EMAIL_CHANGE purpose: the new email to change to
  attempts INTEGER DEFAULT 0,
  max_attempts INTEGER DEFAULT 5,
  expires_at TIMESTAMP NOT NULL,
  verified_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  ip_address VARCHAR(50),
  user_agent TEXT
);

-- Index for quick lookup
CREATE INDEX IF NOT EXISTS idx_admin_cred_otp_user ON admin_credential_otp_codes(user_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_admin_cred_otp_expires ON admin_credential_otp_codes(expires_at);
CREATE INDEX IF NOT EXISTS idx_admin_cred_otp_purpose ON admin_credential_otp_codes(user_id, purpose);

-- Add pending_email_change column to users table for tracking
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'pending_email') THEN
    ALTER TABLE users ADD COLUMN pending_email VARCHAR(255);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'pending_email_verified_at') THEN
    ALTER TABLE users ADD COLUMN pending_email_verified_at TIMESTAMP;
  END IF;
END $$;

COMMIT;