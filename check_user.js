const pool = require('./Database/pg.js').getPool();

async function checkUser() {
  try {
    const r = await pool.query('SELECT user_id, email, role_id, is_active FROM users WHERE email = $1', ['admintest@example.com']);
    console.log('User:', r.rows[0]);
    
    // Update to admin
    if (r.rows[0]) {
      await pool.query('UPDATE users SET role_id = 1 WHERE email = $1', ['admintest@example.com']);
      console.log('Updated to admin');
      
      const r2 = await pool.query('SELECT user_id, email, role_id, is_active FROM users WHERE email = $1', ['admintest@example.com']);
      console.log('After update:', r2.rows[0]);
    }
  } catch (e) {
    console.error('Error:', e.message);
  } finally {
    await pool.end();
  }
}

checkUser();