require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const BASE = 'https://backend-9x7p.onrender.com';
async function call(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let j; try { j = await r.json(); } catch { j = null; } return { status: r.status, json: j };
}
(async () => {
  const admin = await call('POST', '/api/auth/login', { email: 'godavid914@gmail.com', password: 'humnath123@$ASD' });
  const tok = admin.json.data.token;
  console.log('status', JSON.stringify((await call('GET', '/api/email/status', null, tok)).json.data));
  console.log('unsub', (await call('POST', '/api/email/unsubscribe', { email: 'nobody@example.com' })).status);
  // enqueue a test job directly, then poll
  await pool.query(`INSERT INTO email_queue (to_email, subject, template, data, essential) VALUES ('test@example.com','Test','generic',$1,0)`, [JSON.stringify({ html: '<p>hi</p>' })]);
  await new Promise((r) => setTimeout(r, 20000));
  const q = await pool.query(`SELECT status, attempts, last_error FROM email_queue WHERE to_email='test@example.com' ORDER BY id DESC LIMIT 1`);
  console.log('queue row', q.rows[0]);
  console.log('logs', (await call('GET', '/api/email/logs?limit=3', null, tok)).status);
  await pool.end();
})().catch((e) => { console.error('ERR', e.message); pool.end(); });