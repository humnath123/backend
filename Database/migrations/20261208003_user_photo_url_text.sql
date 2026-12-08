-- Base64 profile photos exceed the legacy VARCHAR(1000) column limit.
ALTER TABLE users
  ALTER COLUMN photo_url TYPE TEXT;
