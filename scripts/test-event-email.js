require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const BASE = 'https://backend-9x7p.onrender.com';
const R = Math.floor(Math.random() * 1e9);
async function call(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let j; try { j = await r.json(); } catch { j = null; } return { status: r.status, json: j };
}
(async () => {
  const admin = await call('POST', '/api/auth/login', { email: 'godavid914@gmail.com', password: 'humnath123@$ASD' });
  const atok = admin.json.data.token;
  const ev = await call('POST', '/api/camps', { title: 'Camp ' + R, date: new Date(Date.now() + 5 * 86400000).toISOString(), start_time: '09:00', end_time: '14:00', venue: 'City Hall', organizer: 'eBlood', contact_phone: '9800000000', GPS: '27.7,85.3' }, atok);
  console.log('create event', ev.status, ev.json.data && ev.json.data.event_id);
  const eventId = ev.json.data.event_id;

  const email = 'cust' + R + '@example.com';
  await call('POST', '/api/auth/register-customer', { fullName: 'Cust', email, password: 'password123', phone: '98' + String(R).slice(-8), dateOfBirth: '2000-01-01', gender: 'MALE', bloodGroup: 'O+', district: 'Bhaktapur', address: 'x' });
  const login = await call('POST', '/api/auth/login', { email, password: 'password123' });
  const ctok = login.json.data.token;
  const join = await call('POST', `/api/camps/${eventId}/join`, null, ctok);
  console.log('join', join.status, JSON.stringify(join.json.data));

  await new Promise((r) => setTimeout(r, 18000));
  const q = await pool.query(`SELECT template, status, dedupe_key FROM email_queue WHERE dedupe_key LIKE 'EVENT_CONFIRMED:%' OR dedupe_key LIKE 'REGISTRATION_CANCELLED:%' ORDER BY id DESC LIMIT 5`);
  console.log('queue', q.rows);
  const rem = await pool.query('SELECT kind, status FROM event_reminders WHERE event_id=$1', [eventId]);
  console.log('reminders', rem.rows);
  const notes = await pool.query(`SELECT title FROM notifications WHERE user_id=$1 ORDER BY notification_id DESC LIMIT 3`, [login.json.data.user.userId]);
  console.log('notifications', notes.rows.map(n => n.title));

  const leave = await call('DELETE', `/api/camps/${eventId}/join`, null, ctok);
  console.log('leave', leave.status);
  const dup = await call('POST', `/api/camps/${eventId}/join`, null, ctok);
  const dup2 = await call('POST', `/api/camps/${eventId}/join`, null, ctok);
  console.log('rejoin', dup.status, 'dup', dup2.status);
  await pool.end();
})().catch((e) => { console.error('ERR', e.message); pool.end(); });