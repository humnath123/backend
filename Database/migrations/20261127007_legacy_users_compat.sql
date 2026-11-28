-- PostgreSQL: Add authentication columns expected by the backend
-- Converting from Oracle legacy schema while retaining data compatibility.

-- ============================================
-- Add missing columns to users table (idempotent)
-- ============================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'username') THEN
    ALTER TABLE users ADD COLUMN username VARCHAR(50);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'first_name') THEN
    ALTER TABLE users ADD COLUMN first_name VARCHAR(50);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'last_name') THEN
    ALTER TABLE users ADD COLUMN last_name VARCHAR(50);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'phone') THEN
    ALTER TABLE users ADD COLUMN phone VARCHAR(30);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'photo_url') THEN
    ALTER TABLE users ADD COLUMN photo_url VARCHAR(1000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'role') THEN
    ALTER TABLE users ADD COLUMN role VARCHAR(30);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'role_id') THEN
    ALTER TABLE users ADD COLUMN role_id INTEGER;
  END IF;
END $$;

-- ============================================
-- Derive username from email for existing records
-- ============================================

UPDATE users
SET username = SUBSTR(LOWER(email), 1, 38) || '_' || CAST(user_id AS TEXT)
WHERE username IS NULL;

-- ============================================
-- Derive full_name from first_name and last_name
-- ============================================

UPDATE users
SET full_name = COALESCE(
  NULLIF(TRIM(first_name || ' ' || last_name), ''),
  username
)
WHERE full_name IS NULL;

-- ============================================
-- Derive first_name from full_name
-- ============================================

UPDATE users
SET first_name = SUBSTR(full_name, 1, STRPOS(full_name || ' ', ' ') - 1)
WHERE first_name IS NULL
  AND full_name IS NOT NULL;

-- ============================================
-- Derive last_name from full_name
-- ============================================

UPDATE users
SET last_name = SUBSTR(TRIM(SUBSTR(full_name, STRPOS(full_name || ' ', ' ') + 1)), 1, 50)
WHERE last_name IS NULL
  AND full_name IS NOT NULL;

-- ============================================
-- Sync mobile and phone (mobile = phone legacy, phone = mobile legacy)
-- ============================================

UPDATE users
SET mobile = COALESCE(mobile, phone)
WHERE mobile IS NULL OR phone IS NULL;

UPDATE users
SET phone = COALESCE(phone, mobile)
WHERE phone IS NULL OR mobile IS NULL;

-- ============================================
-- Map legacy role names to new role IDs
-- DONOR -> CUSTOMER, PATIENT -> CUSTOMER, others keep as-is
-- ============================================

UPDATE users user_row
SET role_id = (
  SELECT role.role_id
  FROM roles role
  WHERE role.role_name = (
    CASE WHEN UPPER(TRIM(user_row.role)) = 'DONOR' THEN 'CUSTOMER'
         WHEN UPPER(TRIM(user_row.role)) = 'PATIENT' THEN 'CUSTOMER'
         ELSE UPPER(TRIM(user_row.role))
    END
  )
)
WHERE role_id IS NULL;

-- ============================================
-- Fill in role name from role_id
-- ============================================

UPDATE users user_row
SET role = (
  SELECT role.role_name
  FROM roles role
  WHERE role.role_id = user_row.role_id
)
WHERE role IS NULL
  AND role_id IS NOT NULL;

-- ============================================
-- Ensure role_id and full_name are NOT NULL
-- ============================================

ALTER TABLE users ALTER COLUMN role_id SET NOT NULL;
ALTER TABLE users ALTER COLUMN full_name SET NOT NULL;

-- ============================================
-- Add foreign key constraints if missing
-- ============================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_users_role_id' AND table_name = 'users') THEN
    ALTER TABLE users ADD CONSTRAINT fk_users_role_id FOREIGN KEY (role_id) REFERENCES roles (role_id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_users_org_id' AND table_name = 'users') THEN
    ALTER TABLE users ADD CONSTRAINT fk_users_org_id FOREIGN KEY (org_id) REFERENCES organizations (org_id);
  END IF;
END $$;