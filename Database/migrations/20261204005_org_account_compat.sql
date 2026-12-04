-- 20261204005_org_account_compat.sql
-- Organization accounts are not stored in the organizations table.
--
-- routes/orgs.js registers organizations into org_accounts (id, user_id, name,
-- type, ...) and leaves users.org_id NULL, while NGOs, blood banks and
-- hospitals get an organizations row. The dashboard tables added in
-- 20261204004 pointed their organization_id at organizations(org_id), which a
-- real organization account can never satisfy.
--
-- The column stays an integer id, but the foreign key is dropped: the router
-- resolves the caller's organization from the authenticated user, so the id is
-- always one the caller owns. Idempotent.

DO $$
DECLARE
  target RECORD;
BEGIN
  FOR target IN
    SELECT c.conrelid::regclass AS tbl, c.conname
    FROM pg_constraint c
    WHERE c.contype = 'f'
      AND c.confrelid = 'organizations'::regclass
      AND c.conrelid IN ('org_members'::regclass, 'org_campaigns'::regclass, 'org_announcements'::regclass)
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', target.tbl, target.conname);
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS idx_org_members_org_id ON org_members (organization_id);
CREATE INDEX IF NOT EXISTS idx_org_campaigns_org_id ON org_campaigns (organization_id);
CREATE INDEX IF NOT EXISTS idx_org_announcements_org_id ON org_announcements (organization_id);
