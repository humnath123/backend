require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
  const R = Math.floor(Math.random() * 1e9);
  try {
    await pool.query(
      `INSERT INTO users (username, full_name, email, mobile, password_hash, role, role_id, is_email_verified, created_at, updated_at)
       VALUES ($1,'X',$2,'9800000000','h','HOSPITAL',3,0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`,
      ['u' + R, 'e' + R + '@example.com']);
    console.log('user insert OK');
  } catch (e) { console.log('USER ERR constraint=', e.constraint, 'detail=', e.detail); }
  try {
    await pool.query(
      `INSERT INTO hospitals (name, type, licence_number, official_email) VALUES ('H','Private',$1,$2)`,
      ['L' + R, 'e' + R + '@example.com']);
    console.log('hospital insert OK');
  } catch (e) { console.log('HOSP ERR constraint=', e.constraint, 'detail=', e.detail); }
  await pool.end();
})();