const pool = require('./Database/pg.js').getPool();

async function checkOTP() {
  try {
    const r = await pool.query('SELECT * FROM admin_otps ORDER BY created_at DESC LIMIT 5');
    console.log('Recent OTPs:', r.rows);
  } catch (e) {
    console.error('Error:', e.message);
  } finally {
    await pool.end();
    process.exit(0);
  }
}

checkOTP();