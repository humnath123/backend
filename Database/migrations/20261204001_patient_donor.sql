-- 20261204001_patient_donor.sql
-- Patient and donor dashboard: saved hospitals, emergency contacts, donation
-- appointments, privacy controls, support centre, feedback and FAQ.
--
-- All DDL is idempotent so this file can be re-run safely.

BEGIN;

-- Hospitals a patient saved for quick access and shortage alerts.
CREATE TABLE IF NOT EXISTS favorite_hospitals (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  hospital_id INTEGER NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
  notify_on_shortage BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, hospital_id)
);
CREATE INDEX IF NOT EXISTS idx_favorite_hospitals_user ON favorite_hospitals (user_id);

-- People to contact if the patient is unreachable during an emergency.
CREATE TABLE IF NOT EXISTS emergency_contacts (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  full_name VARCHAR(200) NOT NULL,
  relation VARCHAR(60),
  phone VARCHAR(30) NOT NULL,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_emergency_contacts_user ON emergency_contacts (user_id);

-- One row per booked donation slot. A completed appointment becomes a
-- donation_record; the two are linked through donation_record_id.
CREATE TABLE IF NOT EXISTS donation_appointments (
  id SERIAL PRIMARY KEY,
  donor_user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  hospital_id INTEGER REFERENCES hospitals(id) ON DELETE SET NULL,
  blood_bank_id INTEGER REFERENCES blood_banks(id) ON DELETE SET NULL,
  camp_id INTEGER REFERENCES donation_camps(camp_id) ON DELETE SET NULL,
  scheduled_at TIMESTAMP NOT NULL,
  slot_label VARCHAR(40),
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'CONFIRMED', 'RESCHEDULED', 'CANCELLED', 'COMPLETED', 'NO_SHOW')),
  notes VARCHAR(500),
  cancel_reason VARCHAR(300),
  donation_record_id INTEGER REFERENCES donation_records(donation_id) ON DELETE SET NULL,
  created_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_appointments_donor ON donation_appointments (donor_user_id, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS idx_appointments_hospital ON donation_appointments (hospital_id, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_appointments_status ON donation_appointments (status, scheduled_at);

-- A slot at one venue can only be held by one donor.
CREATE UNIQUE INDEX IF NOT EXISTS uq_appointments_slot
  ON donation_appointments (hospital_id, blood_bank_id, scheduled_at)
  WHERE status IN ('PENDING', 'CONFIRMED', 'RESCHEDULED');

-- Privacy and location sharing controls. Absent row = platform defaults
-- (location shared, broadcast allowed), which matches the app's previous
-- behaviour for existing donors.
CREATE TABLE IF NOT EXISTS user_privacy_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  share_location BOOLEAN NOT NULL DEFAULT TRUE,
  searchable_by_hospitals BOOLEAN NOT NULL DEFAULT TRUE,
  allow_emergency_broadcast BOOLEAN NOT NULL DEFAULT TRUE,
  show_in_leaderboard BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Support centre.
CREATE TABLE IF NOT EXISTS support_tickets (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  category VARCHAR(30) NOT NULL DEFAULT 'OTHER'
    CHECK (category IN ('ACCOUNT', 'DONATION', 'REQUEST', 'APP', 'CERTIFICATE', 'OTHER')),
  subject VARCHAR(200) NOT NULL,
  description TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
  priority VARCHAR(10) NOT NULL DEFAULT 'NORMAL'
    CHECK (priority IN ('LOW', 'NORMAL', 'HIGH', 'URGENT')),
  assigned_to INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON support_tickets (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets (status, created_at DESC);

CREATE TABLE IF NOT EXISTS support_ticket_messages (
  id SERIAL PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  is_staff_reply BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_support_messages_ticket ON support_ticket_messages (ticket_id, created_at);

-- Star rating feedback on a specific screen.
CREATE TABLE IF NOT EXISTS feedback_entries (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment VARCHAR(2000),
  screen VARCHAR(100),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Help / FAQ content, served in English and Nepali.
CREATE TABLE IF NOT EXISTS faq_entries (
  id SERIAL PRIMARY KEY,
  locale VARCHAR(5) NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'ne')),
  category VARCHAR(50) NOT NULL DEFAULT 'GENERAL',
  question VARCHAR(400) NOT NULL,
  answer TEXT NOT NULL,
  display_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

-- Walk-in appointments do not belong to a blood request, so the historic
-- NOT NULL constraint on request_id has to go.
ALTER TABLE donation_records ALTER COLUMN request_id DROP NOT NULL;

-- Seed the FAQ once. The guard keeps re-runs from duplicating content.
INSERT INTO faq_entries (locale, category, question, answer, display_order)
SELECT * FROM (VALUES
  ('en', 'DONATION', 'How often can I donate blood?', 'Whole blood can be donated every 90 days (about 3 months). Platelets can be donated more often, as advised by the blood bank.', 1),
  ('en', 'DONATION', 'Who can donate blood?', 'Generally anyone aged 18-65, weighing at least 50 kg, with haemoglobin of 12.5 g/dL or more and no active infection. The final decision is always made by medical staff at the centre.', 2),
  ('en', 'DONATION', 'What should I do before donating?', 'Eat a normal meal, drink 2-3 glasses of water, avoid alcohol for 24 hours and carry an ID. Do not donate on an empty stomach.', 3),
  ('en', 'REQUEST', 'How do I request blood?', 'Open Request Blood, choose the blood group, units, hospital and urgency. Hospitals and nearby donors are notified immediately. Emergency requests are broadcast to eligible donors.', 4),
  ('en', 'REQUEST', 'Is there a cost to request blood?', 'eBlood does not charge for connecting donors, hospitals and blood banks. Any processing fee is set by the hospital or blood bank.', 5),
  ('en', 'CERTIFICATE', 'How do I get my donation certificate?', 'After a donation is verified, a certificate appears under Certificates. Each certificate has a QR code that anyone can scan to verify it.', 6),
  ('ne', 'DONATION', 'रगत कति पटक दान गर्न सकिन्छ?', 'पूरा रगत ९० दिन (करिब ३ महिना) मा एक पटक दान गर्न सकिन्छ। प्लेटलेट छिटो दान गर्न सकिन्छ, तर त्यो रक्तकोषले सिफारिस गरे अनुसार हुन्छ।', 1),
  ('ne', 'REQUEST', 'रगत कसरी माग गर्ने?', 'रगत माग्नुहोस् बटनमा गएर रगत समूह, युनिट, अस्पताल र आपतकालीन स्थिति छान्नुहोस्। अस्पताल र नजिकका दातालाई तुरुन्तै जानकारी जान्छ।', 2)
) AS seed(locale, category, question, answer, display_order)
WHERE NOT EXISTS (SELECT 1 FROM faq_entries);

COMMIT;
