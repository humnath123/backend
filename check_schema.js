require('dotenv').config({ path: '.env' });
const pool = require('./Database/pg.js').getPool();

async function checkSchema() {
  try {
    const tables = ['certificates', 'donation_records', 'users', 'hospitals', 'blood_banks'];
    for (const table of tables) {
      const r = await pool.query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_name = $1 ORDER BY ordinal_position`, [table]);
      console.log(table + ':', r.rows.map(c => c.column_name + ' (' + c.data_type + ')').join(', '));
    }
  } catch (e) {
    console.error('Error:', e.message);
  } finally {
    await pool.end();
    process.exit(0);
  }
}

checkSchema();