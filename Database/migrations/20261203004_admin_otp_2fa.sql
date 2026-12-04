-- Migration: Admin Email OTP Two-Factor Authentication
-- Adds OTP table for admin 2FA

-- ============================================
-- Admin OTP table for 2FA
-- ============================================
CREATE TABLE IF NOT EXISTS admin_otp_codes (
  otp_id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  otp_hash VARCHAR(64) NOT NULL, -- SHA-256 hash of the 6-digit OTP
  attempts INTEGER DEFAULT 0,
  max_attempts INTEGER DEFAULT 5,
  expires_at TIMESTAMP NOT NULL,
  verified_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  ip_address VARCHAR(50),
  user_agent TEXT
);

-- Index for quick lookup
CREATE INDEX IF NOT EXISTS idx_admin_otp_user ON admin_otp_codes(user_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_admin_otp_expires ON admin_otp_codes(expires_at);

-- ============================================
-- Add admin_otp_verified flag to users table (optional - can track via token_version)
-- ============================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'last_otp_verified') THEN
    ALTER TABLE users ADD COLUMN last_otp_verified TIMESTAMP;
  END IF;
END $$;

COMMIT;