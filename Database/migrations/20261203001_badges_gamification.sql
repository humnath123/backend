-- Badges table for gamification
CREATE TABLE IF NOT EXISTS badges (
  badge_id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  description TEXT,
  icon_url VARCHAR(500),
  badge_type VARCHAR(30) NOT NULL CHECK (badge_type IN ('MILESTONE', 'ACHIEVEMENT', 'VOLUNTEER', 'SPECIAL')),
  criteria JSONB NOT NULL, -- e.g., {"donations": 10}, {"first_donation": true}
  points_reward INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- User badges (earned badges)
CREATE TABLE IF NOT EXISTS user_badges (
  user_badge_id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  badge_id INTEGER NOT NULL REFERENCES badges(badge_id) ON DELETE CASCADE,
  earned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  donation_id INTEGER REFERENCES donations(donation_id) ON DELETE SET NULL,
  UNIQUE(user_id, badge_id)
);

-- Monthly leaderboard snapshots
CREATE TABLE IF NOT EXISTS monthly_leaderboard (
  leaderboard_id SERIAL PRIMARY KEY,
  year INTEGER NOT NULL,
  month INTEGER NOT NULL CHECK (month >= 1 AND month <= 12),
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  donations_count INTEGER DEFAULT 0,
  points_earned INTEGER DEFAULT 0,
  rank INTEGER,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(year, month, user_id)
);

-- Add indexes
CREATE INDEX IF NOT EXISTS idx_user_badges_user ON user_badges(user_id);
CREATE INDEX IF NOT EXISTS idx_monthly_leaderboard_ym ON monthly_leaderboard(year, month);
CREATE INDEX IF NOT EXISTS idx_badges_type ON badges(badge_type);

-- Insert default badges
INSERT INTO badges (name, description, badge_type, criteria, points_reward, is_active) VALUES
('First Drop', 'Completed your first blood donation', 'MILESTONE', '{"first_donation": true}', 50, 1),
('Lifesaver', 'Completed 5 blood donations', 'MILESTONE', '{"donations": 5}', 100, 1),
('Regular Donor', 'Completed 10 blood donations', 'MILESTONE', '{"donations": 10}', 200, 1),
('Hero Donor', 'Completed 25 blood donations', 'MILESTONE', '{"donations": 25}', 500, 1),
('Legendary Donor', 'Completed 50 blood donations', 'MILESTONE', '{"donations": 50}', 1000, 1),
('Emergency Responder', 'Donated for an emergency request', 'ACHIEVEMENT', '{"emergency_donation": true}', 150, 1),
('Camp Volunteer', 'Participated in 5 donation camps', 'VOLUNTEER', '{"camps_attended": 5}', 100, 1),
('Camp Organizer', 'Organized a donation camp', 'SPECIAL', '{"camp_organized": true}', 200, 1),
('Monthly Champion', 'Top donor of the month', 'ACHIEVEMENT', '{"monthly_top": true}', 300, 1),
('Universal Donor', 'O- blood type donor', 'SPECIAL', '{"blood_group": "O-"}', 100, 1)
ON CONFLICT (name) DO NOTHING;

COMMIT;