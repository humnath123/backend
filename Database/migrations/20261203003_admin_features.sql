-- Migration: User suspension, QR verification tokens, and admin promo codes
-- Applied after: 20261129001_complete_schema.sql

-- ============================================
-- 1. Add user suspension tracking columns
-- ============================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'suspended_at') THEN
    ALTER TABLE users ADD COLUMN suspended_at TIMESTAMP;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'suspended_by') THEN
    ALTER TABLE users ADD COLUMN suspended_by INTEGER REFERENCES users(user_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'suspension_reason') THEN
    ALTER TABLE users ADD COLUMN suspension_reason TEXT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'is_active') THEN
    ALTER TABLE users ADD COLUMN is_active INTEGER DEFAULT 1 CHECK (is_active IN (0, 1));
  END IF;
END $$;

-- ============================================
-- 2. Add QR verification token to donor_profiles
-- ============================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'donor_profiles' AND column_name = 'verification_token') THEN
    ALTER TABLE donor_profiles ADD COLUMN verification_token VARCHAR(64) UNIQUE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'donor_profiles' AND column_name = 'verification_token_created') THEN
    ALTER TABLE donor_profiles ADD COLUMN verification_token_created TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
  END IF;
END $$;

-- ============================================
-- 3. Admin Promo Codes table (independent of business offers)
-- ============================================
CREATE TABLE IF NOT EXISTS admin_promo_codes (
  promo_id SERIAL PRIMARY KEY,
  code VARCHAR(50) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  description TEXT,
  reward_type VARCHAR(30) NOT NULL CHECK (reward_type IN ('DISCOUNT', 'VOUCHER', 'MERCHANDISE', 'PRIORITY_ACCESS', 'BADGE', 'OTHER')),
  reward_value VARCHAR(200), -- e.g., "10%", "NPR 500", "Free T-Shirt"
  partner_name VARCHAR(200), -- Partner organization providing the reward
  partner_details TEXT, -- Details about partner terms
  min_donation_milestone INTEGER DEFAULT 0, -- Minimum donations required to be eligible
  max_usage_limit INTEGER DEFAULT -1, -- -1 = unlimited
  current_usage INTEGER DEFAULT 0,
  start_date DATE DEFAULT CURRENT_DATE,
  expiry_date DATE,
  is_active INTEGER DEFAULT 1 CHECK (is_active IN (0, 1)),
  is_published INTEGER DEFAULT 0 CHECK (is_published IN (0, 1)),
  created_by INTEGER REFERENCES users(user_id),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 4. Promo Code Redemptions tracking
-- ============================================
CREATE TABLE IF NOT EXISTS promo_code_redemptions (
  redemption_id SERIAL PRIMARY KEY,
  promo_id INTEGER NOT NULL REFERENCES admin_promo_codes(promo_id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  redeemed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  status VARCHAR(20) DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'EXPIRED', 'REVOKED')),
  notes TEXT,
  UNIQUE(promo_id, user_id) -- One redemption per user per promo code
);

-- ============================================
-- 5. Indexes
-- ============================================
CREATE INDEX IF NOT EXISTS idx_users_is_active ON users(is_active);
CREATE INDEX IF NOT EXISTS idx_users_suspended ON users(suspended_at);
CREATE INDEX IF NOT EXISTS idx_donor_profiles_verification_token ON donor_profiles(verification_token);
CREATE INDEX IF NOT EXISTS idx_admin_promo_codes_code ON admin_promo_codes(code);
CREATE INDEX IF NOT EXISTS idx_admin_promo_codes_active ON admin_promo_codes(is_active, is_published, expiry_date);
CREATE INDEX IF NOT EXISTS idx_promo_code_redemptions_user ON promo_code_redemptions(user_id);
CREATE INDEX IF NOT EXISTS idx_promo_code_redemptions_promo ON promo_code_redemptions(promo_id);

-- ============================================
-- 6. Insert default admin promo codes for testing
-- ============================================
INSERT INTO admin_promo_codes (code, name, description, reward_type, reward_value, partner_name, partner_details, min_donation_milestone, max_usage_limit, start_date, expiry_date, is_active, is_published, created_by) VALUES
('LIFESAVER10', 'Life Saver 10%', '10% discount on partner services for donors with 3+ donations', 'DISCOUNT', '10%', 'eBlood Partners', 'Valid at participating partner locations. Not a commercial guarantee.', 3, 1000, CURRENT_DATE, CURRENT_DATE + INTERVAL '1 year', 1, 1, 1),
('FIRSTDONATION', 'First Donation Welcome', 'Welcome reward for first-time donors', 'VOUCHER', 'NPR 200 voucher', 'eBlood Welcome Program', 'One-time use for new donors.', 1, -1, CURRENT_DATE, CURRENT_DATE + INTERVAL '6 months', 1, 1, 1),
('BLOODHERO2026', 'Blood Hero 2026', 'Special recognition badge for 10+ donations in 2026', 'BADGE', 'Blood Hero 2026 Badge', 'eBlood Recognition Program', 'Digital badge displayed on donor profile.', 10, 500, CURRENT_DATE, '2026-12-31', 1, 1, 1)
ON CONFLICT (code) DO NOTHING;

-- ============================================
-- 7. Update existing donor_profiles with verification tokens
-- ============================================
UPDATE donor_profiles 
SET verification_token = 'EB-VRF-' || LPAD(donor_profile_id::text, 8, '0'),
    verification_token_created = CURRENT_TIMESTAMP
WHERE verification_token IS NULL;

COMMIT;