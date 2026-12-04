require('dotenv').config({ path: '.env' });

const pool = require('./Database/pg.js').getPool();

async function checkDonor() {
  try {
    const r = await pool.query(`
      SELECT u.user_id, u.full_name, u.role_id, u.is_active, 
             dp.donor_profile_id, dp.verification_token, dp.total_donations
      FROM users u
      LEFT JOIN donor_profiles dp ON dp.user_id = u.user_id
      WHERE u.user_id = 43
    `);
    console.log('User 43:', r.rows[0]);
    
    // Check all donor profiles
    const r2 = await pool.query(`
      SELECT u.user_id, u.full_name, u.role_id, u.is_active, 
             dp.donor_profile_id, dp.verification_token, dp.total_donations
      FROM users u
      LEFT JOIN donor_profiles dp ON dp.user_id = u.user_id
      WHERE u.role_id = 2
      LIMIT 10
    `);
    console.log('Donor profiles:', r2.rows);
    
  } catch (e) {
    console.error('Error:', e.message);
  } finally {
    await pool.end();
    process.exit(0);
  }
}

checkDonor();