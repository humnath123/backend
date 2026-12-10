const { Client } = require('pg');
(async () => {
  const c = new Client({
    connectionString: process.env.RENDER_DB_URL,
    ssl: { rejectUnauthorized: false }
  });
  await c.connect();
  const res = await c.query('SELECT * FROM migration_tracking LIMIT 25;');
  console.table(res.rows);
  await c.end();
})().catch((e) => {
  console.error('ERROR:', e.code, e.message);
  process.exit(1);
});
