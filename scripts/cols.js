require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
});
(async () => {
  try {
    const r = await pool.query(
      "SELECT column_name FROM information_schema.columns WHERE table_name='roles' ORDER BY ordinal_position"
    );
    console.log('roles columns:', r.rows.map((x) => x.column_name).join(', '));
    const u = await pool.query(
      "SELECT column_name FROM information_schema.columns WHERE table_name='users' ORDER BY ordinal_position"
    );
    console.log('users columns:', u.rows.map((x) => x.column_name).join(', '));
  } catch (e) {
    console.error('ERR', e.message);
  } finally {
    pool.end();
  }
})();