require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false } });
const S = [
  `ALTER TABLE certificates ADD COLUMN IF NOT EXISTS qr TEXT`,
  `ALTER TABLE certificates ADD COLUMN IF NOT EXISTS signatures TEXT`,
  `ALTER TABLE certificates ADD COLUMN IF NOT EXISTS revoked INTEGER DEFAULT 0`,
  `ALTER TABLE certificates ADD COLUMN IF NOT EXISTS emailed INTEGER DEFAULT 0`,
];
(async () => { let ok = 0; for (const s of S) { try { await pool.query(s); ok++; } catch (e) { console.error('FAIL', e.message); } } console.log('migrate7', ok + '/' + S.length); await pool.end(); })();