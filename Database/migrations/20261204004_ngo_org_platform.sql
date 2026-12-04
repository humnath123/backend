-- 20261204004_ngo_org_platform.sql
-- NGO and organization dashboards, platform operations (notification
-- templates, settings, complaints) and the differentiator tables
-- (demand forecasts, scored matching, emergency broadcasts).
--
-- Idempotent: safe to re-run.

BEGIN;

-- ---------------------------------------------------------------- NGO ------

CREATE TABLE IF NOT EXISTS camp_volunteers (
  id SERIAL PRIMARY KEY,
  camp_id INTEGER NOT NULL REFERENCES donation_camps(camp_id) ON DELETE CASCADE,
  ngo_id INTEGER REFERENCES ngos(id) ON DELETE SET NULL,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  role VARCHAR(40) NOT NULL DEFAULT 'VOLUNTEER',
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('INVITED', 'ACTIVE', 'REMOVED')),
  hours_logged NUMERIC(6, 2) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (camp_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_camp_volunteers_camp ON camp_volunteers (camp_id, status);

-- Attendance is separate from registration: a donor registers ahead of time and
-- is checked in on the day, by QR or by a volunteer.
CREATE TABLE IF NOT EXISTS camp_attendance (
  id SERIAL PRIMARY KEY,
  camp_id INTEGER NOT NULL REFERENCES donation_camps(camp_id) ON DELETE CASCADE,
  registration_id INTEGER,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  method VARCHAR(10) NOT NULL DEFAULT 'MANUAL' CHECK (method IN ('QR', 'MANUAL')),
  checked_in_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  checked_in_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  UNIQUE (camp_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_camp_attendance_camp ON camp_attendance (camp_id);

CREATE TABLE IF NOT EXISTS camp_targets (
  id SERIAL PRIMARY KEY,
  camp_id INTEGER NOT NULL UNIQUE REFERENCES donation_camps(camp_id) ON DELETE CASCADE,
  target_donors INTEGER NOT NULL DEFAULT 0,
  target_units INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Partnerships between an NGO and a hospital or blood bank.
CREATE TABLE IF NOT EXISTS partner_links (
  id SERIAL PRIMARY KEY,
  owner_type VARCHAR(20) NOT NULL CHECK (owner_type IN ('NGO', 'HOSPITAL', 'BLOOD_BANK', 'ORGANIZATION')),
  owner_id INTEGER NOT NULL,
  partner_type VARCHAR(20) NOT NULL CHECK (partner_type IN ('NGO', 'HOSPITAL', 'BLOOD_BANK', 'ORGANIZATION')),
  partner_id INTEGER NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'REQUESTED'
    CHECK (status IN ('REQUESTED', 'ACTIVE', 'DECLINED', 'ENDED')),
  note VARCHAR(300),
  requested_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (owner_type, owner_id, partner_type, partner_id)
);

-- ------------------------------------------------------- ORGANIZATION ------

CREATE TABLE IF NOT EXISTS org_members (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  employee_code VARCHAR(60),
  department VARCHAR(100),
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('INVITED', 'ACTIVE', 'INACTIVE')),
  joined_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_org_members_org ON org_members (organization_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_org_members_code ON org_members (organization_id, employee_code)
  WHERE employee_code IS NOT NULL;

CREATE TABLE IF NOT EXISTS org_campaigns (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  camp_id INTEGER REFERENCES donation_camps(camp_id) ON DELETE SET NULL,
  title VARCHAR(200) NOT NULL,
  description TEXT,
  starts_at TIMESTAMP,
  ends_at TIMESTAMP,
  target_participants INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'ACTIVE', 'COMPLETED', 'CANCELLED')),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_org_campaigns_org ON org_campaigns (organization_id, status);

CREATE TABLE IF NOT EXISTS org_participation (
  id SERIAL PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES org_campaigns(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES org_members(id) ON DELETE CASCADE,
  donation_record_id INTEGER REFERENCES donation_records(donation_id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'INVITED'
    CHECK (status IN ('INVITED', 'REGISTERED', 'DONATED', 'NO_SHOW')),
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (campaign_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_org_participation_campaign ON org_participation (campaign_id, status);

CREATE TABLE IF NOT EXISTS org_announcements (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  audience VARCHAR(20) NOT NULL DEFAULT 'ALL' CHECK (audience IN ('ALL', 'MEMBERS', 'DONORS')),
  published_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_org_announcements_org ON org_announcements (organization_id, published_at DESC);

-- ------------------------------------------------------------ PLATFORM -----

CREATE TABLE IF NOT EXISTS notification_templates (
  id SERIAL PRIMARY KEY,
  template_key VARCHAR(80) NOT NULL,
  channel VARCHAR(20) NOT NULL DEFAULT 'IN_APP'
    CHECK (channel IN ('IN_APP', 'EMAIL', 'PUSH', 'SMS')),
  locale VARCHAR(5) NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'ne')),
  subject VARCHAR(200),
  body TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (template_key, channel, locale)
);

CREATE TABLE IF NOT EXISTS platform_settings (
  setting_key VARCHAR(80) PRIMARY KEY,
  setting_value JSONB NOT NULL,
  description VARCHAR(300),
  updated_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS complaint_escalations (
  id SERIAL PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  escalated_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  reason VARCHAR(300) NOT NULL,
  resolved_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ------------------------------------------------------ DIFFERENTIATORS -----

-- One row per district x group x horizon, with the evidence used to compute it
-- so the number can be explained rather than just displayed.
CREATE TABLE IF NOT EXISTS demand_forecasts (
  id SERIAL PRIMARY KEY,
  district VARCHAR(100) NOT NULL DEFAULT 'ALL',
  blood_group VARCHAR(5) NOT NULL,
  horizon_days INTEGER NOT NULL CHECK (horizon_days IN (7, 14, 30)),
  predicted_units NUMERIC(10, 1) NOT NULL,
  confidence NUMERIC(5, 2) NOT NULL DEFAULT 0,
  basis JSONB NOT NULL DEFAULT '{}'::jsonb,
  generated_day DATE NOT NULL DEFAULT CURRENT_DATE,
  generated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (district, blood_group, horizon_days, generated_day)
);

CREATE TABLE IF NOT EXISTS donor_match_scores (
  id SERIAL PRIMARY KEY,
  request_id INTEGER NOT NULL REFERENCES blood_requests(request_id) ON DELETE CASCADE,
  donor_user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  score NUMERIC(6, 2) NOT NULL,
  distance_km NUMERIC(8, 2),
  reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  computed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (request_id, donor_user_id)
);
CREATE INDEX IF NOT EXISTS idx_match_scores_request ON donor_match_scores (request_id, score DESC);

CREATE TABLE IF NOT EXISTS emergency_broadcasts (
  id SERIAL PRIMARY KEY,
  request_id INTEGER NOT NULL REFERENCES blood_requests(request_id) ON DELETE CASCADE,
  blood_group VARCHAR(5) NOT NULL,
  radius_km INTEGER NOT NULL DEFAULT 20,
  wave INTEGER NOT NULL DEFAULT 1,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'FULFILLED', 'EXPIRED', 'CANCELLED')),
  created_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_at TIMESTAMP,
  UNIQUE (request_id)
);
CREATE INDEX IF NOT EXISTS idx_broadcasts_status ON emergency_broadcasts (status, created_at DESC);

CREATE TABLE IF NOT EXISTS emergency_broadcast_recipients (
  id SERIAL PRIMARY KEY,
  broadcast_id INTEGER NOT NULL REFERENCES emergency_broadcasts(id) ON DELETE CASCADE,
  donor_user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  distance_km NUMERIC(8, 2),
  status VARCHAR(20) NOT NULL DEFAULT 'SENT'
    CHECK (status IN ('SENT', 'VIEWED', 'ACCEPTED', 'DECLINED', 'EXPIRED')),
  responded_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (broadcast_id, donor_user_id)
);
CREATE INDEX IF NOT EXISTS idx_broadcast_recipients ON emergency_broadcast_recipients (broadcast_id, status);

-- Seed the settings the platform reads at runtime. INSERT ... ON CONFLICT keeps
-- operator-edited values intact on a re-run.
INSERT INTO platform_settings (setting_key, setting_value, description) VALUES
  ('donation_interval_days', '90'::jsonb, 'Days a donor must wait between whole blood donations'),
  ('low_stock_threshold_units', '5'::jsonb, 'Default units below which a group counts as low stock'),
  ('broadcast_radius_km', '20'::jsonb, 'Default radius for emergency donor broadcasts'),
  ('broadcast_wave_minutes', '[0,5,15]'::jsonb, 'Minutes after creation at which broadcast waves are sent'),
  ('appointment_slot_minutes', '30'::jsonb, 'Length of one donation appointment slot'),
  ('forecast_min_history_days', '30'::jsonb, 'Minimum request history before a forecast is reported')
ON CONFLICT (setting_key) DO NOTHING;

INSERT INTO notification_templates (template_key, channel, locale, subject, body) VALUES
  ('request.created', 'IN_APP', 'en', 'Blood request created', 'Your request for {{units}} unit(s) of {{bloodGroup}} at {{hospital}} has been created and is being matched.'),
  ('request.matched', 'IN_APP', 'en', 'Donor found', 'A donor for {{bloodGroup}} has accepted your request. The hospital will contact you.'),
  ('donation.completed', 'IN_APP', 'en', 'Donation recorded', 'Your donation of {{units}} unit(s) on {{date}} has been verified. Your certificate is ready.'),
  ('appointment.booked', 'IN_APP', 'en', 'Appointment booked', 'Your donation appointment at {{hospital}} is confirmed for {{date}}.'),
  ('broadcast.emergency', 'PUSH', 'en', 'Emergency blood needed', '{{bloodGroup}} blood is needed urgently at {{hospital}}, {{distance}} km away. Can you donate today?')
ON CONFLICT (template_key, channel, locale) DO NOTHING;

COMMIT;
