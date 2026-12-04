-- 20261204006_hospital_profile_compat.sql
-- The live hospitals table was created from scripts/migrate.js, which models a
-- slightly different shape than Database/migrations/20261129001: it has no
-- address, gps or operating_hours. The hospital dashboard profile reads and
-- writes those fields, so add whatever is missing. Idempotent.

ALTER TABLE hospitals ADD COLUMN IF NOT EXISTS address VARCHAR(500);
ALTER TABLE hospitals ADD COLUMN IF NOT EXISTS gps VARCHAR(255);
ALTER TABLE hospitals ADD COLUMN IF NOT EXISTS operating_hours VARCHAR(200);

-- Blood banks and NGOs were created from the SQL shape and already have street,
-- but keep these guards so a script-era table is usable too.
ALTER TABLE blood_banks ADD COLUMN IF NOT EXISTS street VARCHAR(300);
ALTER TABLE blood_banks ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION;
ALTER TABLE blood_banks ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;

ALTER TABLE ngos ADD COLUMN IF NOT EXISTS street VARCHAR(300);
ALTER TABLE ngos ADD COLUMN IF NOT EXISTS description TEXT;
