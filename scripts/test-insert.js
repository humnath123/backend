require('dotenv').config();
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
});

(async () => {
  const client = await pool.connect();
  try {
    const seq = await client.query("SELECT nextval('seq_users')");
    const userId = seq.rows[0].nextval;
    const hash = await bcrypt.hash('password123', 10);
    await client.query(
      `INSERT INTO users (
        user_id, username, org_id, full_name, first_name, last_name,
        email, mobile, phone, password_hash,
        date_of_birth, blood_group, province, district, municipality, ward,
        gender, photo_url, GPS, role, role_id, is_email_verified,
        last_login, created_at, updated_at, address, last_donation_date,
        available_to_donate
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28
      ) RETURNING user_id`,
      [userId, 'test_' + userId, null, 'Test User', 'Test', 'User',
       'x' + userId + '@example.com', '9800000001', '9800000001', hash,
       null, 'O+', null, 'Kathmandu', null, null,
       'MALE', null, null, 'CUSTOMER', 2, 0,
       null, new Date(), new Date(), 'Ward 1', null, 0]
    );
    console.log('INSERT OK');
  } catch (e) {
    console.error('INSERT ERROR:', e.message);
  } finally {
    client.release();
    pool.end();
  }
})();