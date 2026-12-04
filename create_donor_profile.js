require('dotenv').config({ path: '.env' });

const pool = require('./Database/pg.js').getPool();
const crypto = require('crypto');

async function createDonorProfile() {
  try {
    // Create donor profile for user 30
    const verificationToken = 'EB-VRF-' + crypto.randomBytes(12).toString('hex').toUpperCase();
    
    const r = await pool.query(`
      INSERT INTO donor_profiles (user_id, total_donations, health_screening_status, last_screening_date, verification_token, verification_token_created, next_eligible_date)
      VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP, $6)
      ON CONFLICT (user_id) DO UPDATE SET
        verification_token = EXCLUDED.verification_token,
        verification_token_created = EXCLUDED.verification_token_created
      RETURNING donor_profile_id
    `, [30, 3, 'CLEARED', '2026-11-28', verificationToken, '2027-01-28']);
    
    console.log('Donor profile created/updated:', r.rows[0]);
    console.log('Verification token:', verificationToken);
    
    // Also create for user 35
    const verificationToken2 = 'EB-VRF-' + crypto.randomBytes(12).toString('hex').toUpperCase();
    const r2 = await pool.query(`
      INSERT INTO donor_profiles (user_id, total_donations, health_screening_status, last_screening_date, verification_token, verification_token_created, next_eligible_date)
      VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP, $6)
      ON CONFLICT (user_id) DO UPDATE SET
        verification_token = EXCLUDED.verification_token,
        verification_token_created = EXCLUDED.verification_token_created
      RETURNING donor_profile_id
    `, [35, 5, 'CLEARED', '2026-11-29', verificationToken2, '2027-01-29']);
    
    console.log('Donor profile for user 35:', r2.rows[0]);
    console.log('Verification token:', verificationToken2);
    
  } catch (e) {
    console.error('Error:', e.message);
  } finally {
    await pool.end();
    process.exit(0);
  }
}

createDonorProfile();