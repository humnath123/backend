-- PostgreSQL Authentication Foundation
-- Converted from Oracle Database schema
-- Target: PostgreSQL 19, database 'eblood'
-- Re-runnable: creates missing objects and inserts only missing role rows.

-- ============================================
-- Create roles table if not exists
-- ============================================

CREATE TABLE IF NOT EXISTS roles (
  role_id INTEGER PRIMARY KEY,
  role_name VARCHAR(30) NOT NULL UNIQUE,
  description VARCHAR(200),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- ============================================
-- Create organizations table if not exists
-- ============================================

CREATE TABLE IF NOT EXISTS organizations (
  org_id INTEGER PRIMARY KEY,
  org_type VARCHAR(30) NOT NULL,
  registration_number VARCHAR(100) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  email VARCHAR(320) NOT NULL UNIQUE,
  phone VARCHAR(30),
  password_hash VARCHAR(255),
  address VARCHAR(1000),
  GPS VARCHAR(255),
  verification_status VARCHAR(30) DEFAULT 'PENDING' NOT NULL,
  admin_remarks VARCHAR(1000),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- ============================================
-- Create users table if not exists
-- ============================================

CREATE TABLE IF NOT EXISTS users (
  user_id SERIAL PRIMARY KEY,
  org_id INTEGER REFERENCES organizations (org_id),
  full_name VARCHAR(200) NOT NULL,
  email VARCHAR(320) NOT NULL UNIQUE,
  mobile VARCHAR(30) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  date_of_birth DATE,
  blood_group VARCHAR(3),
  province VARCHAR(100),
  district VARCHAR(100),
  municipality VARCHAR(150),
  ward VARCHAR(20),
  gender VARCHAR(30),
  photo_url VARCHAR(1000),
  GPS VARCHAR(255),
  role_id INTEGER NOT NULL REFERENCES roles (role_id),
  is_email_verified INTEGER DEFAULT 0 NOT NULL CHECK (is_email_verified IN (0, 1)),
  last_login TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- ============================================
-- Resolve role ID conflicts
-- ============================================

DO $$
DECLARE
  conflict_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO conflict_count
  FROM (
    VALUES (1, 'ADMIN'), (2, 'CUSTOMER'), (3, 'HOSPITAL'),
           (4, 'NGO'), (5, 'BLOOD_BANK')
  ) AS expected(role_id, role_name)
  WHERE EXISTS (
    SELECT 1
    FROM roles existing
    WHERE (existing.role_id = expected.role_id AND existing.role_name <> expected.role_name)
       OR (existing.role_name = expected.role_name AND existing.role_id <> expected.role_id)
  );

  IF conflict_count > 0 THEN
    RAISE EXCEPTION 'Existing role IDs conflict with the application role mapping; reconcile roles before applying this migration.';
  END IF;
END $$;

INSERT INTO roles (role_id, role_name, description)
VALUES
  (1, 'ADMIN', 'System administrator'),
  (2, 'CUSTOMER', 'Customer account'),
  (3, 'HOSPITAL', 'Hospital account'),
  (4, 'NGO', 'Non-government organization account'),
  (5, 'BLOOD_BANK', 'Blood bank account')
ON CONFLICT (role_name) DO UPDATE
SET role_id = EXCLUDED.role_id,
    description = EXCLUDED.description;

-- ============================================
-- Add last_login column if missing (idempotent)
-- ============================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'last_login') THEN
    ALTER TABLE users ADD COLUMN last_login TIMESTAMP;
  END IF;
END $$;

-- ============================================
-- Sequences for ID generation
-- ============================================

-- Ensure sequences exist for ID generation (used by models)
-- In PostgreSQL, we use SERIAL IDENTITY, but sequences are still referenced

DO $$
BEGIN
  CREATE SEQUENCE IF NOT EXISTS seq_users;
END $$;

SELECT setval('seq_users', GREATEST(COALESCE((SELECT MAX(user_id) FROM users), 0) + 1, 1), false);

DO $$
BEGIN
  CREATE SEQUENCE IF NOT EXISTS seq_organizations;
END $$;

SELECT setval('seq_organizations', GREATEST(COALESCE((SELECT MAX(org_id) FROM organizations), 0) + 1, 1), false);