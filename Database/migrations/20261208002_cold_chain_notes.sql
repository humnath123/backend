-- Preserve operator notes on blood-bank temperature readings.
ALTER TABLE storage_temperature_logs
  ADD COLUMN IF NOT EXISTS notes VARCHAR(500);
