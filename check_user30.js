require('dotenv').config({ path: '.env' });

const pool = require('./Database/pg.js').getPool();

async function checkUser30() {
  try {
    const r = await pool.query(`
      SELECT u.user_id, u.full_name, u.role_id, u.is_active, 
             dp.donor_profile_id, dp.total_donations, dp.verification_token, dp.health_screening_status
      FROM users u
      LEFT JOIN donor_profiles dp ON dp.user_id = u.user_id
      WHERE u.user_id = 30
    `);
    console.log('User 30:', r.rows[0]);
  } catch (e) {
    console.error('Error:', e.message);
  } finally {
    await pool.end();
    process.exit(0);
  }
}

checkUser30();