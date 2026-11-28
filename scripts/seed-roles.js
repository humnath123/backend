require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
});
(async () => {
  try {
    await pool.query(
      `INSERT INTO roles (role_id, role_name, description) VALUES
        (1,'ADMIN','System administrator'),
        (2,'CUSTOMER','Customer / donor user'),
        (3,'HOSPITAL','Hospital account'),
        (4,'NGO','Non-Government Organization'),
        (5,'BLOOD_BANK','Blood bank account')
      ON CONFLICT (role_id) DO NOTHING`
    );
    const r = await pool.query('SELECT role_id, role_name FROM roles ORDER BY role_id');
    console.log('ROLES:', r.rows.map((x) => x.role_id + '=' + x.role_name).join(', '));
  } catch (e) {
    console.error('ERR', e.message);
  } finally {
    pool.end();
  }
})();