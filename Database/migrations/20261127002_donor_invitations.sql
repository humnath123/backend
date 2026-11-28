-- PostgreSQL Migration: Donor Invitations
-- Converted from Oracle Database schema
-- Target: PostgreSQL 19, database 'eblood'

-- ============================================
-- Donor Invitations table
-- ============================================

CREATE TABLE IF NOT EXISTS donor_invitations (
  invitation_id SERIAL PRIMARY KEY,
  request_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  component VARCHAR(20) NOT NULL,
  units INTEGER NOT NULL,
  hospital_name VARCHAR(200) NOT NULL,
  hospital_location VARCHAR(300),
  urgency VARCHAR(20) DEFAULT 'NORMAL' CHECK (urgency IN ('NORMAL', 'EMERGENCY')),
  invitation_sent_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  response_deadline TIMESTAMP NOT NULL,
  response_status VARCHAR(20) DEFAULT 'PENDING' CHECK (response_status IN ('PENDING', 'ACCEPTED', 'DECLINED')),
  responded_at TIMESTAMP,
  invitation_hash VARCHAR(255) NOT NULL,
  CONSTRAINT fk_invitation_request FOREIGN KEY (request_id) REFERENCES blood_requests (request_id) ON DELETE CASCADE,
  CONSTRAINT fk_invitation_user FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE
);

-- Create indexes for faster lookup
CREATE INDEX IF NOT EXISTS idx_donor_invitations_request ON donor_invitations (request_id);
CREATE INDEX IF NOT EXISTS idx_donor_invitations_user ON donor_invitations (user_id);

COMMIT;