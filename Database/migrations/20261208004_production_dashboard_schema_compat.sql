-- Reconcile columns used by current profile and hospital dashboard routes
-- when older production tables already existed before dashboard migrations.
ALTER TABLE users
  ALTER COLUMN photo_url TYPE TEXT;

ALTER TABLE hospital_inventory_par
  ADD COLUMN IF NOT EXISTS target_units INTEGER NOT NULL DEFAULT 0
  CHECK (target_units >= 0);

ALTER TABLE hospital_blood_issues
  ADD COLUMN IF NOT EXISTS issued_by INTEGER
  REFERENCES users(user_id) ON DELETE SET NULL;
