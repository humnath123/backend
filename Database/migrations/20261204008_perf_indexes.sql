-- Performance indexes for slow queries
CREATE INDEX IF NOT EXISTS idx_blood_requests_created_at ON blood_requests (created_at);
CREATE INDEX IF NOT EXISTS idx_blood_requests_created_at_group ON blood_requests (created_at, blood_group);
CREATE INDEX IF NOT EXISTS idx_support_tickets_user_id ON support_tickets (user_id);
