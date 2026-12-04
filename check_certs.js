require('dotenv').config({ path: '.env' });

const pool = require('./Database/pg.js').getPool();

async function checkCerts() {
  try {
    const r = await pool.query('SELECT * FROM certificates LIMIT 5');
    console.log('Certificates:', r.rows);
    
    // Also check donations
    const r2 = await pool.query('SELECT * FROM donations LIMIT 5');
    console.log('Donations:', r2.rows);
  } catch (e) {
    console.error('Error:', e.message);
  } finally {
    await pool.end();
    process.exit(0);
  }
}

checkCerts();