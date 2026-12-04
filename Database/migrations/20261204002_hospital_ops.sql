-- 20261204002_hospital_ops.sql
-- Hospital dashboard: branches, staff and permissions, inter-hospital blood
-- transfers, operational alerts and par levels that drive low-stock warnings.
--
-- Idempotent: safe to re-run.

BEGIN;

-- The initial schema gives hospitals only a free-text address and GPS string,
-- while the application (and the dashboard profile screen) works with a street,
-- coordinates and a district. Add them where they are missing.
ALTER TABLE hospitals ADD COLUMN IF NOT EXISTS street VARCHAR(300);
ALTER TABLE hospitals ADD COLUMN IF NOT EXISTS district VARCHAR(100);
ALTER TABLE hospitals ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION;
ALTER TABLE hospitals ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;

CREATE TABLE IF NOT EXISTS hospital_branches (
  id SERIAL PRIMARY KEY,
  hospital_id INTEGER NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
  name VARCHAR(200) NOT NULL,
  street VARCHAR(300),
  district VARCHAR(100),
  latitude NUMERIC(10, 7),
  longitude NUMERIC(10, 7),
  phone VARCHAR(30),
  opening_hours VARCHAR(200),
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'INACTIVE')),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_hospital_branches_hospital ON hospital_branches (hospital_id);

-- Staff accounts attached to a hospital, with a coarse role plus a JSON list
-- of granular permissions checked by the hospital router.
CREATE TABLE IF NOT EXISTS hospital_staff (
  id SERIAL PRIMARY KEY,
  hospital_id INTEGER NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
  branch_id INTEGER REFERENCES hospital_branches(id) ON DELETE SET NULL,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  staff_role VARCHAR(20) NOT NULL DEFAULT 'VIEWER'
    CHECK (staff_role IN ('ADMIN', 'MANAGER', 'NURSE', 'TECHNICIAN', 'VIEWER')),
  permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  invited_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (hospital_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_hospital_staff_user ON hospital_staff (user_id);
CREATE INDEX IF NOT EXISTS idx_hospital_staff_hospital ON hospital_staff (hospital_id);

CREATE TABLE IF NOT EXISTS staff_invites (
  id SERIAL PRIMARY KEY,
  hospital_id INTEGER NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
  email VARCHAR(320) NOT NULL,
  staff_role VARCHAR(20) NOT NULL DEFAULT 'VIEWER',
  permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  token VARCHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMP NOT NULL,
  accepted_at TIMESTAMP,
  invited_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_staff_invites_hospital ON staff_invites (hospital_id, email);

-- Stock moving between hospitals and blood banks. One row per transfer
-- request, whatever the direction, so the network view can read a single table.
CREATE TABLE IF NOT EXISTS blood_transfers (
  id SERIAL PRIMARY KEY,
  transfer_code VARCHAR(30) NOT NULL UNIQUE,
  from_type VARCHAR(20) NOT NULL CHECK (from_type IN ('HOSPITAL', 'BLOOD_BANK')),
  from_id INTEGER NOT NULL,
  to_type VARCHAR(20) NOT NULL CHECK (to_type IN ('HOSPITAL', 'BLOOD_BANK')),
  to_id INTEGER NOT NULL,
  blood_group VARCHAR(5) NOT NULL,
  component VARCHAR(20) NOT NULL DEFAULT 'WHOLE_BLOOD',
  units INTEGER NOT NULL CHECK (units > 0),
  status VARCHAR(20) NOT NULL DEFAULT 'REQUESTED'
    CHECK (status IN ('REQUESTED', 'APPROVED', 'REJECTED', 'DISPATCHED', 'RECEIVED', 'CANCELLED')),
  requested_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  approved_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  note VARCHAR(500),
  rejected_reason VARCHAR(300),
  approved_at TIMESTAMP,
  dispatched_at TIMESTAMP,
  received_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (from_type <> to_type OR from_id <> to_id)
);
CREATE INDEX IF NOT EXISTS idx_transfers_from ON blood_transfers (from_type, from_id, status);
CREATE INDEX IF NOT EXISTS idx_transfers_to ON blood_transfers (to_type, to_id, status);

-- Alerts surfaced on the hospital dashboard (expiry, low stock, transfers).
CREATE TABLE IF NOT EXISTS hospital_alerts (
  id SERIAL PRIMARY KEY,
  hospital_id INTEGER NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
  kind VARCHAR(20) NOT NULL
    CHECK (kind IN ('EXPIRY', 'LOW_STOCK', 'TRANSFER', 'REQUEST', 'SYSTEM')),
  severity VARCHAR(10) NOT NULL DEFAULT 'INFO'
    CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
  title VARCHAR(200) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  read_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_hospital_alerts ON hospital_alerts (hospital_id, read_at, created_at DESC);

-- Hospital stock. blood_inventory is blood-bank scoped (blood_bank_id,
-- group_name, component_type), so a hospital had nowhere to record units it
-- holds. One aggregate row per group and component; per-unit traceability
-- belongs to the blood bank (blood_units).
CREATE TABLE IF NOT EXISTS hospital_inventory (
  id SERIAL PRIMARY KEY,
  hospital_id INTEGER NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
  blood_group VARCHAR(5) NOT NULL,
  component VARCHAR(20) NOT NULL DEFAULT 'WHOLE_BLOOD',
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  available_quantity INTEGER NOT NULL DEFAULT 0 CHECK (available_quantity >= 0),
  reserved_quantity INTEGER NOT NULL DEFAULT 0 CHECK (reserved_quantity >= 0),
  quarantined_quantity INTEGER NOT NULL DEFAULT 0 CHECK (quarantined_quantity >= 0),
  nearest_expiry_date DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'AVAILABLE'
    CHECK (status IN ('AVAILABLE', 'RESERVED', 'QUARANTINED', 'EXPIRED', 'WASTED')),
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (hospital_id, blood_group, component)
);
CREATE INDEX IF NOT EXISTS idx_hospital_inventory ON hospital_inventory (hospital_id, status);

-- Par (minimum) stock per group and component. Below par triggers LOW_STOCK.
CREATE TABLE IF NOT EXISTS hospital_inventory_par (
  id SERIAL PRIMARY KEY,
  hospital_id INTEGER NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
  blood_group VARCHAR(5) NOT NULL,
  component VARCHAR(20) NOT NULL DEFAULT 'WHOLE_BLOOD',
  min_units INTEGER NOT NULL DEFAULT 0 CHECK (min_units >= 0),
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (hospital_id, blood_group, component)
);

COMMIT;
