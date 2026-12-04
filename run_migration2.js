require('dotenv').config({ path: '.env' });

const pool = require('./Database/pg.js').getPool();
const fs = require('fs');

async function runMigration() {
  try {
    // Run the admin features migration (includes admin_promo_codes table)
    const sql = fs.readFileSync('./Database/migrations/20261203003_admin_features.sql', 'utf8');
    await pool.query(sql);
    console.log('Migration 20261203003_admin_features.sql applied successfully');
  } catch (e) {
    console.error('Migration error:', e.message);
  } finally {
    await pool.end();
    process.exit(0);
  }
}

runMigration();