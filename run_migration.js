require('dotenv').config({ path: '.env' });

const pool = require('./Database/pg.js').getPool();

async function runMigration() {
  try {
    // Run the admin OTP migration
    const fs = require('fs');
    const sql = fs.readFileSync('./Database/migrations/20261203004_admin_otp_2fa.sql', 'utf8');
    await pool.query(sql);
    console.log('Migration applied successfully');
    
    // Create admin user
    const bcrypt = require('bcryptjs');
    const passwordHash = await bcrypt.hash('Admin123!', 10);
    
    await pool.query(`
      INSERT INTO users (full_name, email, mobile, password_hash, role_id, is_active, is_email_verified, created_at, updated_at)
      VALUES ($1, $2, $3, $4, 1, 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT (email) DO UPDATE SET role_id = 1, password_hash = $4, is_active = 1, is_email_verified = 1
    `, ['Admin User', 'admin@eblood.test', '9876543210', passwordHash]);
    
    console.log('Admin user created/updated');
    
    const r = await pool.query('SELECT user_id, email, role_id, is_active FROM users WHERE email = $1', ['admin@eblood.test']);
    console.log('Admin user:', r.rows[0]);
    
  } catch (e) {
    console.error('Error:', e.message);
  } finally {
    await pool.end();
    process.exit(0);
  }
}

runMigration();