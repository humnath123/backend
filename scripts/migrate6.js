require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false } });
const S = [
  `ALTER TABLE donation_records ADD COLUMN IF NOT EXISTS result_summary TEXT`,
  `ALTER TABLE donation_records ADD COLUMN IF NOT EXISTS result_abnormal INTEGER DEFAULT 0`,
  `ALTER TABLE donation_records ADD COLUMN IF NOT EXISTS report_base64 TEXT`,
];
(async () => { let ok = 0; for (const s of S) { try { await pool.query(s); ok++; } catch (e) { console.error('FAIL', e.message); } } console.log('migrate6', ok + '/' + S.length); await pool.end(); })();