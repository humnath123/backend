-- Store the target level configured alongside a hospital's minimum stock level.
ALTER TABLE hospital_inventory_par
  ADD COLUMN IF NOT EXISTS target_units INTEGER NOT NULL DEFAULT 0
  CHECK (target_units >= 0);
