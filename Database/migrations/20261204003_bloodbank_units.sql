-- 20261204003_bloodbank_units.sql
-- Blood bank dashboard: individual traceable blood units (barcode / QR),
-- a per-unit status audit trail, crossmatch records, storage temperature logs
-- and reservations.
--
-- The existing blood_inventory table keeps aggregate counts; this migration
-- adds the unit level that barcode scanning and crossmatching require.
-- Idempotent: safe to re-run.

BEGIN;

CREATE TABLE IF NOT EXISTS blood_units (
  id SERIAL PRIMARY KEY,
  unit_code VARCHAR(40) NOT NULL UNIQUE,
  barcode_value VARCHAR(64) NOT NULL UNIQUE,
  qr_payload TEXT,
  blood_bank_id INTEGER NOT NULL REFERENCES blood_banks(id) ON DELETE CASCADE,
  donor_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  blood_group VARCHAR(5) NOT NULL,
  component VARCHAR(20) NOT NULL DEFAULT 'WHOLE_BLOOD'
    CHECK (component IN ('WHOLE_BLOOD', 'RBC', 'PLATELETS', 'PLASMA')),
  volume_ml INTEGER,
  collection_date DATE NOT NULL DEFAULT CURRENT_DATE,
  expiry_date DATE NOT NULL,
  storage_location VARCHAR(100),
  status VARCHAR(20) NOT NULL DEFAULT 'QUARANTINED'
    CHECK (status IN ('QUARANTINED', 'TESTING', 'AVAILABLE', 'RESERVED', 'CROSSMATCHED',
                      'ISSUED', 'TRANSFERRED', 'EXPIRED', 'DISCARDED')),
  screening JSONB NOT NULL DEFAULT '{}'::jsonb,
  reserved_for_request_id INTEGER REFERENCES blood_requests(request_id) ON DELETE SET NULL,
  created_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_blood_units_bank_status ON blood_units (blood_bank_id, status);
CREATE INDEX IF NOT EXISTS idx_blood_units_group ON blood_units (blood_group, component, status);
CREATE INDEX IF NOT EXISTS idx_blood_units_expiry ON blood_units (expiry_date) WHERE status = 'AVAILABLE';

-- Every status change, so a unit can be traced from collection to issue.
CREATE TABLE IF NOT EXISTS unit_status_events (
  id SERIAL PRIMARY KEY,
  unit_id INTEGER NOT NULL REFERENCES blood_units(id) ON DELETE CASCADE,
  from_status VARCHAR(20),
  to_status VARCHAR(20) NOT NULL,
  reason VARCHAR(300),
  actor_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_unit_status_events_unit ON unit_status_events (unit_id, created_at DESC);

CREATE TABLE IF NOT EXISTS crossmatch_records (
  id SERIAL PRIMARY KEY,
  unit_id INTEGER NOT NULL REFERENCES blood_units(id) ON DELETE CASCADE,
  request_id INTEGER REFERENCES blood_requests(request_id) ON DELETE SET NULL,
  patient_reference VARCHAR(100),
  method VARCHAR(20) NOT NULL DEFAULT 'IMMEDIATE_SPIN'
    CHECK (method IN ('IMMEDIATE_SPIN', 'AHG', 'GEL')),
  major_result VARCHAR(10) NOT NULL DEFAULT 'NEGATIVE' CHECK (major_result IN ('POSITIVE', 'NEGATIVE')),
  minor_result VARCHAR(10) NOT NULL DEFAULT 'NEGATIVE' CHECK (minor_result IN ('POSITIVE', 'NEGATIVE')),
  compatibility VARCHAR(20) NOT NULL DEFAULT 'COMPATIBLE'
    CHECK (compatibility IN ('COMPATIBLE', 'INCOMPATIBLE', 'INCONCLUSIVE')),
  performed_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  performed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  note VARCHAR(500)
);
CREATE INDEX IF NOT EXISTS idx_crossmatch_unit ON crossmatch_records (unit_id);
CREATE INDEX IF NOT EXISTS idx_crossmatch_request ON crossmatch_records (request_id);

-- Cold chain proof: fridges and freezers are logged, breaches are queryable.
CREATE TABLE IF NOT EXISTS storage_temperature_logs (
  id SERIAL PRIMARY KEY,
  blood_bank_id INTEGER NOT NULL REFERENCES blood_banks(id) ON DELETE CASCADE,
  storage_unit_label VARCHAR(100) NOT NULL,
  component VARCHAR(20) NOT NULL DEFAULT 'WHOLE_BLOOD',
  temperature_c NUMERIC(5, 2) NOT NULL,
  humidity NUMERIC(5, 2),
  within_range BOOLEAN NOT NULL DEFAULT TRUE,
  recorded_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_temp_logs_bank ON storage_temperature_logs (blood_bank_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_temp_logs_breach ON storage_temperature_logs (blood_bank_id, within_range);

-- Soft hold on stock for a pending request. Expired holds release in the
-- inventory summary.
CREATE TABLE IF NOT EXISTS blood_reservations (
  id SERIAL PRIMARY KEY,
  blood_bank_id INTEGER NOT NULL REFERENCES blood_banks(id) ON DELETE CASCADE,
  request_id INTEGER REFERENCES blood_requests(request_id) ON DELETE SET NULL,
  blood_group VARCHAR(5) NOT NULL,
  component VARCHAR(20) NOT NULL DEFAULT 'WHOLE_BLOOD',
  units INTEGER NOT NULL CHECK (units > 0),
  status VARCHAR(20) NOT NULL DEFAULT 'HELD'
    CHECK (status IN ('HELD', 'CONFIRMED', 'RELEASED', 'EXPIRED')),
  expires_at TIMESTAMP NOT NULL,
  released_reason VARCHAR(300),
  created_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_reservations_bank ON blood_reservations (blood_bank_id, status, expires_at);

COMMIT;
