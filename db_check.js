const { Client } = require('pg');
(async () => {
  const c = new Client({
    connectionString: process.env.RENDER_DB_URL,
    ssl: { rejectUnauthorized: false }
  });
  await c.connect();
  const res = await c.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name;");
  console.table(res.rows);
  await c.end();
})().catch((e) => {
  console.error('ERROR:', e.code, e.message);
  process.exit(1);
});
