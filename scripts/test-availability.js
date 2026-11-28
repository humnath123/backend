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
  // approved blood bank via DB
  const bb = await pool.query(
    `INSERT INTO blood_banks (name, operator_type, licence_number, official_email, status, district_id, latitude, longitude)
     VALUES ('Avail Bank','Private','AVL'+${R},'av${R}@e.com','APPROVED',23,27.65,85.35) RETURNING id`);
  const bankId = bb.rows[0].id;

  // customer + alert
  const email = 'av' + R + '@e.com';
  await call('POST', '/api/auth/register-customer', { fullName: 'A', email, password: 'password123', phone: '98' + String(R).slice(-8), dateOfBirth: '2000-01-01', gender: 'MALE', bloodGroup: 'O+', district: 'Bhaktapur', address: 'x' });
  const login = await call('POST', '/api/auth/login', { email, password: 'password123' });
  const ctok = login.json.data.token;
  const alert = await call('POST', '/api/blood-availability/notify', { blood_group: 'O+', component: 'Whole Blood', district_id: 23 }, ctok);
  console.log('alert', alert.status, JSON.stringify(alert.json.data));

  // empty search
  const empty = await call('GET', '/api/blood-availability?blood_group=O%2B&component=Whole%20Blood&district_id=23&lat=27.6&lon=85.3');
  console.log('search empty', empty.status, empty.json.data.length);

  // admin adds stock -> dispatch
  const admin = await call('POST', '/api/auth/login', { email: 'godavid914@gmail.com', password: 'humnath123@$ASD' });
  const atok = admin.json.data.token;
  const add = await call('POST', `/api/blood-banks/${bankId}/stock`, { blood_group: 'O+', component: 'Whole Blood', units: 5, collection_date: '2026-11-01', expiry_date: '2026-12-01' }, atok);
  console.log('add stock', add.status, JSON.stringify(add.json));
  await new Promise((r) => setTimeout(r, 3000));
  const search = await call('GET', '/api/blood-availability?blood_group=O%2B&component=Whole%20Blood&district_id=23&lat=27.6&lon=85.3');
  console.log('search after', search.status, JSON.stringify(search.json.data[0]));
  const al = await pool.query('SELECT notified FROM stock_alerts WHERE user_id=$1 ORDER BY id DESC LIMIT 1', [login.json.data.user.userId]);
  console.log('alert notified', al.rows[0]);
  await pool.end();
})().catch((e) => { console.error('ERR', e.message); pool.end(); });