-- PostgreSQL Complete Schema Migration for e-Blood
-- Adds all missing tables for production-ready blood donation management platform
-- Target: PostgreSQL 19, database 'eblood'

-- ============================================
-- Migration tracking
-- ============================================
INSERT INTO migration_tracking (migration_name) VALUES ('20261129001_complete_schema')
  ON CONFLICT (migration_name) DO NOTHING;

-- ============================================
-- 1. USER PROFILES (extended profile data)
-- ============================================
CREATE TABLE IF NOT EXISTS user_profiles (
  profile_id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(user_id) ON DELETE CASCADE,
  emergency_contact_name VARCHAR(200),
  emergency_contact_phone VARCHAR(30),
  emergency_contact_relationship VARCHAR(50),
  medical_conditions TEXT,
  medications TEXT,
  allergies TEXT,
  height_cm INTEGER,
  weight_kg NUMERIC(5,2),
  occupation VARCHAR(100),
  employer VARCHAR(200),
  preferred_donation_time VARCHAR(50),
  preferred_contact_method VARCHAR(20) DEFAULT 'EMAIL' CHECK (preferred_contact_method IN ('EMAIL', 'SMS', 'PUSH')),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 2. DONOR PROFILES (donor-specific data)
-- ============================================
CREATE TABLE IF NOT EXISTS donor_profiles (
  donor_profile_id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(user_id) ON DELETE CASCADE,
  total_donations INTEGER DEFAULT 0,
  last_donation_date DATE,
  next_eligible_date DATE,
  donation_reminders_enabled INTEGER DEFAULT 1 CHECK (donation_reminders_enabled IN (0, 1)),
  preferred_blood_bank_id INTEGER,
  preferred_donation_type VARCHAR(20) DEFAULT 'Whole Blood' CHECK (preferred_donation_type IN ('Whole Blood', 'PRBC', 'Platelets', 'FFP')),
  consent_for_matching INTEGER DEFAULT 1 CHECK (consent_for_matching IN (0, 1)),
  consent_for_contact INTEGER DEFAULT 1 CHECK (consent_for_contact IN (0, 1)),
  health_screening_status VARCHAR(20) DEFAULT 'PENDING' CHECK (health_screening_status IN ('PENDING', 'CLEARED', 'DEFERRED', 'EXPIRED')),
  last_screening_date DATE,
  deferral_reason TEXT,
  deferral_until DATE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 3. HOSPITALS (extended hospital data)
-- ============================================
CREATE TABLE IF NOT EXISTS hospitals (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  org_id INTEGER REFERENCES organizations(org_id) ON DELETE SET NULL,
  name VARCHAR(200) NOT NULL,
  type VARCHAR(30) CHECK (type IN ('Government', 'Private', 'Teaching', 'Community')),
  registration_number VARCHAR(100) UNIQUE,
  pan_vat VARCHAR(50),
  official_email VARCHAR(320) UNIQUE,
  phone VARCHAR(30),
  password_hash VARCHAR(255),
  address VARCHAR(500),
  gps VARCHAR(255),
  operating_hours VARCHAR(200),
  operating_licence VARCHAR(500),
  registration_certificate VARCHAR(500),
  pan_certificate VARCHAR(500),
  authorized_representative_name VARCHAR(200),
  identity_document VARCHAR(500),
  authorization_letter VARCHAR(500),
  blood_bank_available INTEGER DEFAULT 0 CHECK (blood_bank_available IN (0, 1)),
  authorization_document VARCHAR(500),
  status VARCHAR(20) DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED')),
  rejection_reason TEXT,
  reviewed_by INTEGER REFERENCES users(user_id),
  reviewed_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 4. BLOOD BANKS (extended blood bank data)
-- ============================================
CREATE TABLE IF NOT EXISTS blood_banks (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  org_id INTEGER REFERENCES organizations(org_id) ON DELETE SET NULL,
  name VARCHAR(200) NOT NULL,
  operator_type VARCHAR(30) CHECK (operator_type IN ('Government', 'Hospital-based', 'Red Cross', 'Private', 'Community')),
  parent_organization VARCHAR(200),
  licence_number VARCHAR(100) UNIQUE,
  issuing_authority VARCHAR(200),
  licence_expiry DATE,
  pan VARCHAR(50),
  official_email VARCHAR(320) UNIQUE,
  phone VARCHAR(30),
  emergency_phone VARCHAR(30),
  password_hash VARCHAR(255),
  incharge_name VARCHAR(200),
  incharge_position VARCHAR(100),
  incharge_qualification VARCHAR(200),
  incharge_registration_number VARCHAR(100),
  incharge_mobile VARCHAR(30),
  province_id INTEGER,
  district_id INTEGER,
  municipality_id INTEGER,
  ward INTEGER,
  street VARCHAR(200),
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  open_24_hours INTEGER DEFAULT 0 CHECK (open_24_hours IN (0, 1)),
  opening_hours VARCHAR(200),
  components TEXT[],
  storage_capacity INTEGER,
  delivery_available INTEGER DEFAULT 0 CHECK (delivery_available IN (0, 1)),
  status VARCHAR(20) DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED')),
  rejection_reason TEXT,
  reviewed_by INTEGER REFERENCES users(user_id),
  reviewed_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 5. NGOs (extended NGO data)
-- ============================================
CREATE TABLE IF NOT EXISTS ngos (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  org_id INTEGER REFERENCES organizations(org_id) ON DELETE SET NULL,
  name VARCHAR(200) NOT NULL,
  dao_registration_number VARCHAR(100),
  registration_district_id INTEGER,
  registration_date DATE,
  registration_calendar VARCHAR(2) DEFAULT 'AD' CHECK (registration_calendar IN ('AD', 'BS')),
  last_renewal_date DATE,
  pan VARCHAR(50),
  swc_affiliation_number VARCHAR(100),
  official_email VARCHAR(320) UNIQUE,
  phone VARCHAR(30),
  website VARCHAR(500),
  description TEXT,
  contact_person_name VARCHAR(200),
  contact_person_position VARCHAR(100),
  contact_person_mobile VARCHAR(30),
  province_id INTEGER,
  district_id INTEGER,
  municipality_id INTEGER,
  ward INTEGER,
  street VARCHAR(200),
  organizes_camps INTEGER DEFAULT 0 CHECK (organizes_camps IN (0, 1)),
  provides_transport INTEGER DEFAULT 0 CHECK (provides_transport IN (0, 1)),
  volunteers INTEGER,
  vehicles INTEGER,
  working_districts TEXT[],
  status VARCHAR(30) DEFAULT 'UNVERIFIED' CHECK (status IN ('UNVERIFIED', 'PENDING_VERIFICATION', 'VERIFIED', 'REJECTED', 'SUSPENDED')),
  rejection_reason TEXT,
  reviewed_by INTEGER REFERENCES users(user_id),
  reviewed_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 6. ORGANIZATION VERIFICATIONS
-- ============================================
CREATE TABLE IF NOT EXISTS organization_verifications (
  verification_id SERIAL PRIMARY KEY,
  org_type VARCHAR(30) NOT NULL,
  org_id INTEGER NOT NULL,
  requested_status VARCHAR(30) NOT NULL,
  previous_status VARCHAR(30),
  admin_id INTEGER REFERENCES users(user_id),
  admin_notes TEXT,
  documents_reviewed TEXT[],
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  decided_at TIMESTAMP
);

-- ============================================
-- 7. BLOOD REQUEST STATUS HISTORY
-- ============================================
CREATE TABLE IF NOT EXISTS blood_request_status_history (
  history_id SERIAL PRIMARY KEY,
  request_id INTEGER NOT NULL REFERENCES blood_requests(request_id) ON DELETE CASCADE,
  from_status VARCHAR(30),
  to_status VARCHAR(30) NOT NULL,
  actor_id INTEGER REFERENCES users(user_id),
  actor_role VARCHAR(30),
  note TEXT,
  change_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 8. BLOOD INVENTORY (extended with blood bank reference)
-- ============================================
CREATE TABLE IF NOT EXISTS blood_inventory (
  inventory_id SERIAL PRIMARY KEY,
  blood_bank_id INTEGER REFERENCES blood_banks(id) ON DELETE SET NULL,
  batch_reference VARCHAR(100) NOT NULL,
  group_name VARCHAR(5) NOT NULL CHECK (group_name IN ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')),
  component_type VARCHAR(20) NOT NULL CHECK (component_type IN ('Whole Blood', 'PRBC', 'Platelets', 'FFP')),
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  available_quantity INTEGER NOT NULL DEFAULT 0 CHECK (available_quantity >= 0),
  reserved_quantity INTEGER NOT NULL DEFAULT 0 CHECK (reserved_quantity >= 0),
  quarantined_quantity INTEGER NOT NULL DEFAULT 0 CHECK (quarantined_quantity >= 0),
  damaged_quantity INTEGER NOT NULL DEFAULT 0 CHECK (damaged_quantity >= 0),
  collected_date DATE NOT NULL,
  expiry_date DATE NOT NULL,
  status VARCHAR(20) DEFAULT 'QUARANTINED' CHECK (status IN ('QUARANTINED', 'TESTING', 'AVAILABLE', 'RESERVED', 'TRANSFERRING', 'DELIVERED', 'EXPIRED', 'WASTED')),
  storage_location VARCHAR(200),
  temperature_log JSONB DEFAULT '[]',
  last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 9. BLOOD INVENTORY TRANSACTIONS
-- ============================================
CREATE TABLE IF NOT EXISTS blood_inventory_transactions (
  transaction_id SERIAL PRIMARY KEY,
  inventory_id INTEGER NOT NULL REFERENCES blood_inventory(inventory_id) ON DELETE CASCADE,
  transaction_type VARCHAR(30) NOT NULL CHECK (transaction_type IN ('STOCK_IN', 'STOCK_OUT', 'RESERVE', 'RELEASE', 'TRANSFER_OUT', 'TRANSFER_IN', 'DISCARD', 'EXPIRE', 'QUARANTINE', 'RELEASE_QUARANTINE')),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  previous_available INTEGER NOT NULL,
  new_available INTEGER NOT NULL,
  previous_reserved INTEGER NOT NULL,
  new_reserved INTEGER NOT NULL,
  reference_id INTEGER,
  reference_type VARCHAR(30),
  performed_by INTEGER REFERENCES users(user_id),
  notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 10. DONATIONS (extended donation records)
-- ============================================
CREATE TABLE IF NOT EXISTS donations (
  donation_id SERIAL PRIMARY KEY,
  request_id INTEGER REFERENCES blood_requests(request_id) ON DELETE SET NULL,
  donor_user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  blood_bank_id INTEGER REFERENCES blood_banks(id) ON DELETE SET NULL,
  blood_group VARCHAR(5) NOT NULL CHECK (blood_group IN ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')),
  component VARCHAR(20) NOT NULL CHECK (component IN ('Whole Blood', 'PRBC', 'Platelets', 'FFP')),
  units_donated INTEGER NOT NULL DEFAULT 1 CHECK (units_donated > 0),
  collection_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  screening_status VARCHAR(20) DEFAULT 'PENDING' CHECK (screening_status IN ('PENDING', 'PASSED', 'FAILED', 'QUARANTINED')),
  screening_notes TEXT,
  crossmatch_status VARCHAR(20) DEFAULT 'PENDING' CHECK (crossmatch_status IN ('PENDING', 'COMPATIBLE', 'INCOMPATIBLE', 'NOT_REQUIRED')),
  crossmatch_notes TEXT,
  status VARCHAR(20) DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'DEFERRED')),
  certificate_issued INTEGER DEFAULT 0 CHECK (certificate_issued IN (0, 1)),
  certificate_id INTEGER,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 11. DONATION CAMPS
-- ============================================
CREATE TABLE IF NOT EXISTS donation_camps (
  camp_id SERIAL PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  description TEXT,
  banner_url VARCHAR(500),
  category VARCHAR(50),
  camp_date DATE NOT NULL,
  start_time TIME,
  end_time TIME,
  venue VARCHAR(300) NOT NULL,
  address VARCHAR(500),
  province_id INTEGER,
  district_id INTEGER,
  municipality_id INTEGER,
  ward INTEGER,
  gps VARCHAR(255),
  contact_person VARCHAR(200),
  contact_phone VARCHAR(30),
  participating_hospital_id INTEGER REFERENCES hospitals(id) ON DELETE SET NULL,
  participating_blood_bank_id INTEGER REFERENCES blood_banks(id) ON DELETE SET NULL,
  organizer_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  organizer_type VARCHAR(30) CHECK (organizer_type IN ('NGO', 'HOSPITAL', 'BLOOD_BANK', 'ORGANIZATION')),
  target_groups TEXT[],
  capacity INTEGER DEFAULT 50,
  registration_deadline TIMESTAMP,
  eligibility_info TEXT,
  instructions TEXT,
  status VARCHAR(20) DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'CANCELLED', 'COMPLETED', 'ONGOING')),
  approval_status VARCHAR(20) DEFAULT 'PENDING' CHECK (approval_status IN ('PENDING', 'APPROVED', 'REJECTED')),
  approved_by INTEGER REFERENCES users(user_id),
  approved_at TIMESTAMP,
  rejection_reason TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 12. CAMP REGISTRATIONS
-- ============================================
CREATE TABLE IF NOT EXISTS camp_registrations (
  registration_id SERIAL PRIMARY KEY,
  camp_id INTEGER NOT NULL REFERENCES donation_camps(camp_id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  status VARCHAR(20) DEFAULT 'REGISTERED' CHECK (status IN ('REGISTERED', 'CONFIRMED', 'ATTENDED', 'DONATED', 'CANCELLED', 'NO_SHOW')),
  registration_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  confirmation_date TIMESTAMP,
  check_in_time TIMESTAMP,
  donation_id INTEGER REFERENCES donations(donation_id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(camp_id, user_id)
);

-- ============================================
-- 13. DRIVERS
-- ============================================
CREATE TABLE IF NOT EXISTS drivers (
  driver_id SERIAL PRIMARY KEY,
  user_id INTEGER UNIQUE REFERENCES users(user_id) ON DELETE SET NULL,
  blood_bank_id INTEGER REFERENCES blood_banks(id) ON DELETE SET NULL,
  license_number VARCHAR(50) NOT NULL UNIQUE,
  license_expiry DATE NOT NULL,
  license_type VARCHAR(20) DEFAULT 'LIGHT' CHECK (license_type IN ('LIGHT', 'HEAVY', 'COMMERCIAL')),
  vehicle_type VARCHAR(50),
  vehicle_number VARCHAR(30),
  vehicle_capacity INTEGER,
  cold_chain_equipped INTEGER DEFAULT 0 CHECK (cold_chain_equipped IN (0, 1)),
  temperature_monitor_serial VARCHAR(100),
  status VARCHAR(20) DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'ON_DELIVERY', 'OFF_DUTY', 'UNAVAILABLE', 'SUSPENDED')),
  current_lat DOUBLE PRECISION,
  current_lng DOUBLE PRECISION,
  last_location_update TIMESTAMP,
  total_deliveries INTEGER DEFAULT 0,
  rating NUMERIC(3,2) DEFAULT 5.0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 14. TRANSPORT DELIVERIES
-- ============================================
CREATE TABLE IF NOT EXISTS transport_deliveries (
  delivery_id SERIAL PRIMARY KEY,
  request_id INTEGER REFERENCES blood_requests(request_id) ON DELETE SET NULL,
  donation_id INTEGER REFERENCES donations(donation_id) ON DELETE SET NULL,
  blood_bank_id INTEGER REFERENCES blood_banks(id) ON DELETE SET NULL,
  driver_id INTEGER REFERENCES drivers(driver_id) ON DELETE SET NULL,
  driver_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  driver_name VARCHAR(200),
  driver_phone VARCHAR(30),
  pickup_lat DOUBLE PRECISION,
  pickup_lng DOUBLE PRECISION,
  drop_lat DOUBLE PRECISION,
  drop_lng DOUBLE PRECISION,
  pickup_address VARCHAR(500),
  drop_address VARCHAR(500),
  status VARCHAR(20) DEFAULT 'ASSIGNED' CHECK (status IN ('ASSIGNED', 'PICKUP_CONFIRMED', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED', 'DELIVERY_FAILED')),
  eta TIMESTAMP,
  actual_pickup_time TIMESTAMP,
  actual_delivery_time TIMESTAMP,
  delivery_code VARCHAR(40) UNIQUE,
  temperature_log JSONB DEFAULT '[]',
  delay_alerted INTEGER DEFAULT 0 CHECK (delay_alerted IN (0, 1)),
  failure_reason TEXT,
  created_by INTEGER REFERENCES users(user_id),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 15. DELIVERY TRACKING
-- ============================================
CREATE TABLE IF NOT EXISTS delivery_tracking (
  tracking_id SERIAL PRIMARY KEY,
  delivery_id INTEGER NOT NULL REFERENCES transport_deliveries(delivery_id) ON DELETE CASCADE,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  temperature NUMERIC(4,1),
  battery_level INTEGER,
  signal_strength INTEGER,
  recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  recorded_by INTEGER REFERENCES users(user_id)
);

-- ============================================
-- 16. CERTIFICATES
-- ============================================
CREATE TABLE IF NOT EXISTS certificates (
  certificate_id VARCHAR(50) PRIMARY KEY,
  donation_id INTEGER NOT NULL REFERENCES donations(donation_id) ON DELETE CASCADE,
  donor_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  donor_name VARCHAR(200) NOT NULL,
  blood_group VARCHAR(5) NOT NULL,
  donation_date DATE NOT NULL,
  component VARCHAR(20) NOT NULL,
  units INTEGER NOT NULL DEFAULT 1,
  verification_code VARCHAR(100) NOT NULL UNIQUE,
  qr_code_data TEXT,
  is_active INTEGER DEFAULT 1 CHECK (is_active IN (0, 1)),
  revoked INTEGER DEFAULT 0 CHECK (revoked IN (0, 1)),
  revoked_at TIMESTAMP,
  revoked_by INTEGER REFERENCES users(user_id),
  revocation_reason TEXT,
  signatures TEXT DEFAULT 'Surav, Humnath, Prashant',
  emailed INTEGER DEFAULT 0 CHECK (emailed IN (0, 1)),
  issued_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 17. REWARDS
-- ============================================
CREATE TABLE IF NOT EXISTS rewards (
  reward_id SERIAL PRIMARY KEY,
  name VARCHAR(200) NOT NULL,
  description TEXT,
  points_cost INTEGER NOT NULL CHECK (points_cost > 0),
  reward_type VARCHAR(30) DEFAULT 'MERCHANDISE' CHECK (reward_type IN ('MERCHANDISE', 'VOUCHER', 'BADGE', 'CERTIFICATE', 'PRIORITY_ACCESS', 'OTHER')),
  image_url VARCHAR(500),
  stock_quantity INTEGER DEFAULT -1,
  is_active INTEGER DEFAULT 1 CHECK (is_active IN (0, 1)),
  valid_from DATE DEFAULT CURRENT_DATE,
  valid_until DATE,
  created_by INTEGER REFERENCES users(user_id),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 18. REWARD TRANSACTIONS
-- ============================================
CREATE TABLE IF NOT EXISTS reward_transactions (
  transaction_id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  transaction_type VARCHAR(20) NOT NULL CHECK (transaction_type IN ('EARN', 'SPEND', 'EXPIRE', 'ADJUST', 'REFUND')),
  points INTEGER NOT NULL,
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  reference_id INTEGER,
  reference_type VARCHAR(30),
  description TEXT,
  processed_by INTEGER REFERENCES users(user_id),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 19. NOTIFICATIONS
-- ============================================
CREATE TABLE IF NOT EXISTS notifications (
  notification_id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  type VARCHAR(30) NOT NULL CHECK (type IN ('BLOOD_REQUEST', 'DONOR_INVITE', 'DONATION_REMINDER', 'CAMP_REGISTRATION', 'CAMP_REMINDER', 'CAMP_UPDATE', 'DELIVERY_UPDATE', 'CERTIFICATE_ISSUED', 'REWARD_EARNED', 'ACCOUNT_SECURITY', 'ORG_APPROVAL', 'ORG_REJECTION', 'INVENTORY_ALERT', 'SYSTEM', 'AI_RESPONSE')),
  title VARCHAR(200) NOT NULL,
  body TEXT,
  data JSONB,
  priority VARCHAR(10) DEFAULT 'NORMAL' CHECK (priority IN ('LOW', 'NORMAL', 'HIGH', 'URGENT')),
  read_status INTEGER DEFAULT 0 CHECK (read_status IN (0, 1)),
  read_at TIMESTAMP,
  sent_via TEXT[] DEFAULT ARRAY['IN_APP'],
  fcm_sent INTEGER DEFAULT 0 CHECK (fcm_sent IN (0, 1)),
  email_sent INTEGER DEFAULT 0 CHECK (email_sent IN (0, 1)),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 20. NOTIFICATION PREFERENCES
-- ============================================
CREATE TABLE IF NOT EXISTS notification_preferences (
  preference_id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(user_id) ON DELETE CASCADE,
  blood_request_alerts INTEGER DEFAULT 1 CHECK (blood_request_alerts IN (0, 1)),
  donor_invite_alerts INTEGER DEFAULT 1 CHECK (donor_invite_alerts IN (0, 1)),
  donation_reminders INTEGER DEFAULT 1 CHECK (donation_reminders IN (0, 1)),
  camp_reminders INTEGER DEFAULT 1 CHECK (camp_reminders IN (0, 1)),
  delivery_updates INTEGER DEFAULT 1 CHECK (delivery_updates IN (0, 1)),
  certificate_alerts INTEGER DEFAULT 1 CHECK (certificate_alerts IN (0, 1)),
  reward_alerts INTEGER DEFAULT 1 CHECK (reward_alerts IN (0, 1)),
  security_alerts INTEGER DEFAULT 1 CHECK (security_alerts IN (0, 1)),
  org_updates INTEGER DEFAULT 1 CHECK (org_updates IN (0, 1)),
  inventory_alerts INTEGER DEFAULT 1 CHECK (inventory_alerts IN (0, 1)),
  ai_responses INTEGER DEFAULT 1 CHECK (ai_responses IN (0, 1)),
  marketing_emails INTEGER DEFAULT 0 CHECK (marketing_emails IN (0, 1)),
  push_enabled INTEGER DEFAULT 1 CHECK (push_enabled IN (0, 1)),
  email_enabled INTEGER DEFAULT 1 CHECK (email_enabled IN (0, 1)),
  sms_enabled INTEGER DEFAULT 0 CHECK (sms_enabled IN (0, 1)),
  quiet_hours_start TIME DEFAULT '22:00',
  quiet_hours_end TIME DEFAULT '07:00',
  timezone VARCHAR(50) DEFAULT 'Asia/Kathmandu',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 21. EMAIL LOGS
-- ============================================
CREATE TABLE IF NOT EXISTS email_logs (
  log_id SERIAL PRIMARY KEY,
  to_email VARCHAR(320) NOT NULL,
  subject VARCHAR(500),
  template VARCHAR(80),
  status VARCHAR(20) NOT NULL CHECK (status IN ('QUEUED', 'SENT', 'FAILED', 'BOUNCED', 'SKIPPED', 'RETRYING')),
  provider VARCHAR(40),
  error TEXT,
  attempts INTEGER DEFAULT 0,
  dedupe_key VARCHAR(200),
  sent_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 22. AI CONVERSATIONS
-- ============================================
CREATE TABLE IF NOT EXISTS ai_conversations (
  conversation_id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  title VARCHAR(200),
  language VARCHAR(10) DEFAULT 'en' CHECK (language IN ('en', 'ne')),
  status VARCHAR(20) DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ARCHIVED', 'DELETED')),
  message_count INTEGER DEFAULT 0,
  last_message_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 23. AI MESSAGES
-- ============================================
CREATE TABLE IF NOT EXISTS ai_messages (
  message_id SERIAL PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES ai_conversations(conversation_id) ON DELETE CASCADE,
  role VARCHAR(20) NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  token_count INTEGER,
  model_used VARCHAR(100),
  response_time_ms INTEGER,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 24. AUDIT LOGS (extended)
-- ============================================
-- Note: audit_logs table already exists from initial schema, extending it
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_logs' AND column_name = 'request_id') THEN
    ALTER TABLE audit_logs ADD COLUMN request_id VARCHAR(100);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_logs' AND column_name = 'user_agent') THEN
    ALTER TABLE audit_logs ADD COLUMN user_agent TEXT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_logs' AND column_name = 'severity') THEN
    ALTER TABLE audit_logs ADD COLUMN severity VARCHAR(20) DEFAULT 'INFO' CHECK (severity IN ('DEBUG', 'INFO', 'WARN', 'ERROR', 'CRITICAL'));
  END IF;
END $$;

-- ============================================
-- 25. DEVICE TOKENS (FCM)
-- ============================================
CREATE TABLE IF NOT EXISTS device_tokens (
  token_id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  token TEXT NOT NULL,
  platform VARCHAR(20) NOT NULL CHECK (platform IN ('ANDROID', 'IOS', 'WEB')),
  app_version VARCHAR(50),
  device_model VARCHAR(100),
  os_version VARCHAR(50),
  is_active INTEGER DEFAULT 1 CHECK (is_active IN (0, 1)),
  last_used_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, token)
);

-- ============================================
-- 26. BLOOD BANK STOCK (for orgs.js routes)
-- ============================================
CREATE TABLE IF NOT EXISTS blood_bank_stock (
  id SERIAL PRIMARY KEY,
  blood_bank_id INTEGER NOT NULL REFERENCES blood_banks(id) ON DELETE CASCADE,
  blood_group VARCHAR(5) NOT NULL CHECK (blood_group IN ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')),
  component VARCHAR(20) NOT NULL CHECK (component IN ('Whole Blood', 'PRBC', 'Platelets', 'FFP')),
  units INTEGER NOT NULL CHECK (units > 0),
  reserved INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  collection_date DATE NOT NULL DEFAULT CURRENT_DATE,
  expiry_date DATE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 27. ORG DOCUMENTS
-- ============================================
CREATE TABLE IF NOT EXISTS org_documents (
  id SERIAL PRIMARY KEY,
  org_type VARCHAR(30) NOT NULL,
  org_id INTEGER NOT NULL,
  doc_type VARCHAR(50) NOT NULL,
  file_name VARCHAR(200),
  mime VARCHAR(100),
  size INTEGER,
  content_base64 TEXT,
  uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 28. ORG ACCOUNTS (for general organizations)
-- ============================================
CREATE TABLE IF NOT EXISTS org_accounts (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  name VARCHAR(200) NOT NULL,
  type VARCHAR(50) CHECK (type IN ('College', 'School', 'Company', 'Youth Club', 'Community Group', 'Other')),
  registration_number VARCHAR(100),
  issuing_office VARCHAR(200),
  pan VARCHAR(50),
  description TEXT,
  official_email VARCHAR(320) UNIQUE,
  phone VARCHAR(30),
  website VARCHAR(500),
  contact_person_name VARCHAR(200),
  contact_person_position VARCHAR(100),
  contact_person_mobile VARCHAR(30),
  province_id INTEGER,
  district_id INTEGER,
  municipality_id INTEGER,
  ward INTEGER,
  street VARCHAR(200),
  status VARCHAR(30) DEFAULT 'UNVERIFIED' CHECK (status IN ('UNVERIFIED', 'PENDING_VERIFICATION', 'VERIFIED', 'REJECTED', 'SUSPENDED')),
  rejection_reason TEXT,
  reviewed_by INTEGER REFERENCES users(user_id),
  reviewed_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 29. STOCK ALERTS
-- ============================================
CREATE TABLE IF NOT EXISTS stock_alerts (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  blood_group VARCHAR(5),
  component VARCHAR(20),
  district_id INTEGER,
  notified INTEGER DEFAULT 0 CHECK (notified IN (0, 1)),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 30. EVENT REMINDERS
-- ============================================
CREATE TABLE IF NOT EXISTS event_reminders (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  email VARCHAR(320) NOT NULL,
  kind VARCHAR(20) DEFAULT 'REMINDER' CHECK (kind IN ('REMINDER', 'CONFIRMATION', 'CANCELLATION')),
  remind_at TIMESTAMP NOT NULL,
  status VARCHAR(20) DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED', 'SENT', 'CANCELLED')),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 31. EMAIL UNSUBSCRIBE
-- ============================================
CREATE TABLE IF NOT EXISTS email_unsubscribe (
  email VARCHAR(320) PRIMARY KEY,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- 32. EMAIL QUEUE
-- ============================================
CREATE TABLE IF NOT EXISTS email_queue (
  id SERIAL PRIMARY KEY,
  to_email VARCHAR(320) NOT NULL,
  subject VARCHAR(500),
  template VARCHAR(80),
  data JSONB,
  essential INTEGER NOT NULL DEFAULT 0 CHECK (essential IN (0, 1)),
  status VARCHAR(20) NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'SENT', 'FAILED', 'SKIPPED', 'RETRYING')),
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  last_error TEXT,
  dedupe_key VARCHAR(200),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- INDEXES
-- ============================================
CREATE INDEX IF NOT EXISTS idx_user_profiles_user ON user_profiles(user_id);
CREATE INDEX IF NOT EXISTS idx_donor_profiles_user ON donor_profiles(user_id);
CREATE INDEX IF NOT EXISTS idx_donor_profiles_eligible ON donor_profiles(next_eligible_date);
CREATE INDEX IF NOT EXISTS idx_hospitals_user ON hospitals(user_id);
CREATE INDEX IF NOT EXISTS idx_hospitals_org ON hospitals(org_id);
CREATE INDEX IF NOT EXISTS idx_hospitals_status ON hospitals(status);
CREATE INDEX IF NOT EXISTS idx_blood_banks_user ON blood_banks(user_id);
CREATE INDEX IF NOT EXISTS idx_blood_banks_org ON blood_banks(org_id);
CREATE INDEX IF NOT EXISTS idx_blood_banks_status ON blood_banks(status);
CREATE INDEX IF NOT EXISTS idx_ngos_user ON ngos(user_id);
CREATE INDEX IF NOT EXISTS idx_ngos_org ON ngos(org_id);
CREATE INDEX IF NOT EXISTS idx_ngos_status ON ngos(status);
CREATE INDEX IF NOT EXISTS idx_org_verifications ON organization_verifications(org_type, org_id);
CREATE INDEX IF NOT EXISTS idx_blood_request_status_history ON blood_request_status_history(request_id, change_date);
CREATE INDEX IF NOT EXISTS idx_blood_inventory_blood_bank ON blood_inventory(blood_bank_id);
CREATE INDEX IF NOT EXISTS idx_blood_inventory_group_component ON blood_inventory(group_name, component_type);
CREATE INDEX IF NOT EXISTS idx_blood_inventory_status ON blood_inventory(status);
CREATE INDEX IF NOT EXISTS idx_blood_inventory_expiry ON blood_inventory(expiry_date);
CREATE INDEX IF NOT EXISTS idx_blood_inventory_transactions ON blood_inventory_transactions(inventory_id, created_at);
CREATE INDEX IF NOT EXISTS idx_donations_request ON donations(request_id);
CREATE INDEX IF NOT EXISTS idx_donations_donor ON donations(donor_user_id);
CREATE INDEX IF NOT EXISTS idx_donations_blood_bank ON donations(blood_bank_id);
CREATE INDEX IF NOT EXISTS idx_donations_status ON donations(status);
CREATE INDEX IF NOT EXISTS idx_donation_camps_date ON donation_camps(camp_date);
CREATE INDEX IF NOT EXISTS idx_donation_camps_status ON donation_camps(status);
CREATE INDEX IF NOT EXISTS idx_donation_camps_organizer ON donation_camps(organizer_id);
CREATE INDEX IF NOT EXISTS idx_camp_registrations_camp ON camp_registrations(camp_id);
CREATE INDEX IF NOT EXISTS idx_camp_registrations_user ON camp_registrations(user_id);
CREATE INDEX IF NOT EXISTS idx_camp_registrations_status ON camp_registrations(status);
CREATE INDEX IF NOT EXISTS idx_drivers_user ON drivers(user_id);
CREATE INDEX IF NOT EXISTS idx_drivers_blood_bank ON drivers(blood_bank_id);
CREATE INDEX IF NOT EXISTS idx_drivers_status ON drivers(status);
CREATE INDEX IF NOT EXISTS idx_transport_deliveries_request ON transport_deliveries(request_id);
CREATE INDEX IF NOT EXISTS idx_transport_deliveries_driver ON transport_deliveries(driver_id);
CREATE INDEX IF NOT EXISTS idx_transport_deliveries_status ON transport_deliveries(status);
CREATE INDEX IF NOT EXISTS idx_delivery_tracking_delivery ON delivery_tracking(delivery_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_certificates_donation ON certificates(donation_id);
CREATE INDEX IF NOT EXISTS idx_certificates_donor ON certificates(donor_id);
CREATE INDEX IF NOT EXISTS idx_certificates_verification ON certificates(verification_code);
CREATE INDEX IF NOT EXISTS idx_reward_transactions_user ON reward_transactions(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(user_id, read_status);
CREATE INDEX IF NOT EXISTS idx_notification_preferences_user ON notification_preferences(user_id);
CREATE INDEX IF NOT EXISTS idx_email_logs_email ON email_logs(to_email, created_at);
CREATE INDEX IF NOT EXISTS idx_ai_conversations_user ON ai_conversations(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_ai_messages_conversation ON ai_messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id, created_at);
CREATE INDEX IF NOT EXISTS idx_device_tokens_user ON device_tokens(user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_blood_bank_stock_bank ON blood_bank_stock(blood_bank_id);
CREATE INDEX IF NOT EXISTS idx_blood_bank_stock_group ON blood_bank_stock(blood_group, component);
CREATE INDEX IF NOT EXISTS idx_org_documents ON org_documents(org_type, org_id);
CREATE INDEX IF NOT EXISTS idx_org_accounts_user ON org_accounts(user_id);
CREATE INDEX IF NOT EXISTS idx_stock_alerts_user ON stock_alerts(user_id);
CREATE INDEX IF NOT EXISTS idx_event_reminders_event ON event_reminders(event_id, user_id);
CREATE INDEX IF NOT EXISTS idx_email_queue_status ON email_queue(status, available_at);
CREATE INDEX IF NOT EXISTS idx_email_log_created ON email_logs(created_at);

-- ============================================
-- FOREIGN KEYS (additional)
-- ============================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_certificates_donation' AND table_name = 'certificates') THEN
    ALTER TABLE certificates ADD CONSTRAINT fk_certificates_donation FOREIGN KEY (donation_id) REFERENCES donations(donation_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_certificates_donor' AND table_name = 'certificates') THEN
    ALTER TABLE certificates ADD CONSTRAINT fk_certificates_donor FOREIGN KEY (donor_id) REFERENCES users(user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_reward_transactions_user' AND table_name = 'reward_transactions') THEN
    ALTER TABLE reward_transactions ADD CONSTRAINT fk_reward_transactions_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_notifications_user' AND table_name = 'notifications') THEN
    ALTER TABLE notifications ADD CONSTRAINT fk_notifications_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_notification_preferences_user' AND table_name = 'notification_preferences') THEN
    ALTER TABLE notification_preferences ADD CONSTRAINT fk_notification_preferences_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_ai_conversations_user' AND table_name = 'ai_conversations') THEN
    ALTER TABLE ai_conversations ADD CONSTRAINT fk_ai_conversations_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_ai_messages_conversation' AND table_name = 'ai_messages') THEN
    ALTER TABLE ai_messages ADD CONSTRAINT fk_ai_messages_conversation FOREIGN KEY (conversation_id) REFERENCES ai_conversations(conversation_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_device_tokens_user' AND table_name = 'device_tokens') THEN
    ALTER TABLE device_tokens ADD CONSTRAINT fk_device_tokens_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_blood_inventory_blood_bank' AND table_name = 'blood_inventory') THEN
    ALTER TABLE blood_inventory ADD CONSTRAINT fk_blood_inventory_blood_bank FOREIGN KEY (blood_bank_id) REFERENCES blood_banks(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_blood_inventory_transactions_inventory' AND table_name = 'blood_inventory_transactions') THEN
    ALTER TABLE blood_inventory_transactions ADD CONSTRAINT fk_blood_inventory_transactions_inventory FOREIGN KEY (inventory_id) REFERENCES blood_inventory(inventory_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_transport_deliveries_driver' AND table_name = 'transport_deliveries') THEN
    ALTER TABLE transport_deliveries ADD CONSTRAINT fk_transport_deliveries_driver FOREIGN KEY (driver_id) REFERENCES drivers(driver_id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_delivery_tracking_delivery' AND table_name = 'delivery_tracking') THEN
    ALTER TABLE delivery_tracking ADD CONSTRAINT fk_delivery_tracking_delivery FOREIGN KEY (delivery_id) REFERENCES transport_deliveries(delivery_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_drivers_user' AND table_name = 'drivers') THEN
    ALTER TABLE drivers ADD CONSTRAINT fk_drivers_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_drivers_blood_bank' AND table_name = 'drivers') THEN
    ALTER TABLE drivers ADD CONSTRAINT fk_drivers_blood_bank FOREIGN KEY (blood_bank_id) REFERENCES blood_banks(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_camp_registrations_camp' AND table_name = 'camp_registrations') THEN
    ALTER TABLE camp_registrations ADD CONSTRAINT fk_camp_registrations_camp FOREIGN KEY (camp_id) REFERENCES donation_camps(camp_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_camp_registrations_user' AND table_name = 'camp_registrations') THEN
    ALTER TABLE camp_registrations ADD CONSTRAINT fk_camp_registrations_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_donation_camps_hospital' AND table_name = 'donation_camps') THEN
    ALTER TABLE donation_camps ADD CONSTRAINT fk_donation_camps_hospital FOREIGN KEY (participating_hospital_id) REFERENCES hospitals(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_donation_camps_blood_bank' AND table_name = 'donation_camps') THEN
    ALTER TABLE donation_camps ADD CONSTRAINT fk_donation_camps_blood_bank FOREIGN KEY (participating_blood_bank_id) REFERENCES blood_banks(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_donation_camps_organizer' AND table_name = 'donation_camps') THEN
    ALTER TABLE donation_camps ADD CONSTRAINT fk_donation_camps_organizer FOREIGN KEY (organizer_id) REFERENCES users(user_id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_donations_request' AND table_name = 'donations') THEN
    ALTER TABLE donations ADD CONSTRAINT fk_donations_request FOREIGN KEY (request_id) REFERENCES blood_requests(request_id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_donations_donor' AND table_name = 'donations') THEN
    ALTER TABLE donations ADD CONSTRAINT fk_donations_donor FOREIGN KEY (donor_user_id) REFERENCES users(user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_donations_blood_bank' AND table_name = 'donations') THEN
    ALTER TABLE donations ADD CONSTRAINT fk_donations_blood_bank FOREIGN KEY (blood_bank_id) REFERENCES blood_banks(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_blood_request_status_history_request' AND table_name = 'blood_request_status_history') THEN
    ALTER TABLE blood_request_status_history ADD CONSTRAINT fk_blood_request_status_history_request FOREIGN KEY (request_id) REFERENCES blood_requests(request_id) ON DELETE CASCADE;
  END IF;
END $$;

-- ============================================
-- DEFAULT REWARDS
-- ============================================
INSERT INTO rewards (name, description, points_cost, reward_type, is_active) VALUES
  ('eBlood T-Shirt', 'Official eBlood donor t-shirt', 500, 'MERCHANDISE', 1),
  ('Donor Badge - Bronze', 'Bronze tier donor badge', 100, 'BADGE', 1),
  ('Donor Badge - Silver', 'Silver tier donor badge', 300, 'BADGE', 1),
  ('Donor Badge - Gold', 'Gold tier donor badge', 500, 'BADGE', 1),
  ('Priority Camp Access', 'Early registration for donation camps', 200, 'PRIORITY_ACCESS', 1),
  ('Health Check Voucher', 'Free basic health check-up', 800, 'VOUCHER', 1),
  ('Certificate Frame', 'Professional frame for donation certificate', 400, 'MERCHANDISE', 1)
ON CONFLICT DO NOTHING;

-- ============================================
-- DEFAULT NOTIFICATION PREFERENCES FOR EXISTING USERS
-- ============================================
INSERT INTO notification_preferences (user_id)
SELECT user_id FROM users u
WHERE NOT EXISTS (SELECT 1 FROM notification_preferences np WHERE np.user_id = u.user_id)
ON CONFLICT DO NOTHING;

COMMIT;