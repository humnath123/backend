require('dotenv').config({ path: '.env' });
const pool = require('./Database/pg.js').getPool();

async function checkData() {
  try {
    // Check existing certificates
    const certs = await pool.query('SELECT * FROM certificates LIMIT 5');
    console.log('Certificates:', certs.rows);
    
    // Check donation records
    const donations = await pool.query('SELECT * FROM donation_records WHERE status = \'COMPLETED\' LIMIT 5');
    console.log('Completed donations:', donations.rows);
    
    // Check verified donations
    const verified = await pool.query('SELECT * FROM donation_records WHERE status = \'COMPLETED\' AND verified_at IS NOT NULL LIMIT 5');
    console.log('Verified donations:', verified.rows);
    
  } catch (e) {
    console.error('Error:', e.message);
  } finally {
    await pool.end();
    process.exit(0);
  }
}

checkData();