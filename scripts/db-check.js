require('dotenv').config();
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
});

async function main() {
  const r = await pool.query(
    "select tablename from pg_tables where schemaname='public' order by 1"
  );
  console.log('TABLES:', r.rows.map((x) => x.tablename).join(', ') || '(none)');

  if (process.argv[2] === '--apply') {
    const dir = path.join(__dirname, '..', 'Database', 'migrations');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      const sql = fs.readFileSync(path.join(dir, f), 'utf8');
      try {
        await pool.query(sql);
        console.log('OK   ', f);
      } catch (e) {
        console.log('FAIL ', f, '-', e.message);
      }
    }
  }
}

main().catch((e) => console.error('ERR', e.message)).finally(() => pool.end());