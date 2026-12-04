require('dotenv').config({ path: '.env' });
const pool = require('./Database/pg.js').getPool();

async function checkAllDonations() {
  try {
    const r = await pool.query('SELECT donation_id, donor_user_id, hospital_org_id, status, verified_at FROM donation_records ORDER BY donation_id');
    console.log('All donations:', r.rows);
  } catch (e) {
    console.error('Error:', e.message);
  } finally {
    await pool.end();
    process.exit(0);
  }
}

checkAllDonations();