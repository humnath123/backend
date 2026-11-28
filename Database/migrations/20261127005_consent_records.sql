-- PostgreSQL Migration: Consent Records
-- Converted from Oracle Database schema
-- Target: PostgreSQL 19, database 'eblood'

-- ============================================
-- Consent Records table
-- ============================================

CREATE TABLE IF NOT EXISTS consent_records (
  consent_id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL,
  consent_type VARCHAR(50) NOT NULL CHECK (consent_type IN ('AI_REPORT_ANALYSIS', 'DATA_SHARING', 'NOTIFICATIONS')),
  consent_given INTEGER DEFAULT 1,
  consent_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
  consent_hash VARCHAR(255) NOT NULL,
  expires_at TIMESTAMP,
  revoked INTEGER DEFAULT 0,
  revoked_at TIMESTAMP,
  CONSTRAINT fk_consent_user FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE
);

-- Create unique index for one consent record per user per type
CREATE UNIQUE INDEX IF NOT EXISTS uq_consent_user_type ON consent_records (user_id, consent_type);

COMMIT;