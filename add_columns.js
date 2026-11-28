// Idempotently adds the customer columns to USERS.
// Usage: node add_columns.js   (prefer: node migrate.js 20261128001_customer_fields.sql)
require('dotenv').config({ path: path.join(__dirname, '.env') });
const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'eblood',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
};

async function main() {
  const client = await pool.connect();
  try {
    const existing = await client.query(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'users'"
    );
    const have = new Set(existing.rows.map(r => r.COLUMN_NAME));
    const columnsToAdd = [
      ['ADDRESS', 'ALTER TABLE users ADD COLUMN address VARCHAR(500)'],
      ['LAST_DONATION_DATE', 'ALTER TABLE users ADD COLUMN last_donation_date DATE'],
      ['AVAILABLE_TO_DONATE', 'ALTER TABLE users ADD COLUMN available_to_donate INTEGER DEFAULT 0 CHECK (available_to_donate IN (0, 1))']
    ];
    for (const [name, ddl] of columnsToAdd) {
      if (have.has(name)) {
        console.log(`Column ${name} already exists (skipped)`);
      } else {
        await client.query(ddl);
        console.log(`Added column ${name}`);
      }
    }
  } finally {
    await client.release();
  }
}

main().catch(e => { console.error('Error:', e.message); process.exitCode = 1; });