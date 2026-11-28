require('dotenv').config();
const crypto = require('crypto');
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const BASE = 'https://backend-9x7p.onrender.com';
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const R = Math.floor(Math.random() * 1e9);
const email = 'fp' + R + '@example.com';

async function call(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let json; try { json = await r.json(); } catch { json = null; }
  return { status: r.status, json };
}

(async () => {
  // create a user to reset
  await pool.query(`INSERT INTO users (username, full_name, email, mobile, password_hash, role, role_id, created_at, updated_at)
    VALUES ($1,'FP User',$2,'9800000000','oldhash','CUSTOMER',2,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`, ['fp' + R, email]);

  console.log('forgot', (await call('POST', '/api/auth/forgot-password', { email })).status);
  // seed a known code (simulating email) - 6 digits
  await pool.query('UPDATE password_resets SET used=1 WHERE email=$1', [email]);
  await pool.query(`INSERT INTO password_resets (email, code_hash, expires_at, resend_after) VALUES ($1,$2,$3,$4)`,
    [email, sha('123456'), new Date(Date.now() + 600000), new Date()]);

  const wrong = await call('POST', '/api/auth/verify-reset-code', { email, code: '000000' });
  console.log('wrong code', wrong.status, wrong.json.message);
  const verify = await call('POST', '/api/auth/verify-reset-code', { email, code: '123456' });
  console.log('verify', verify.status, !!verify.json.data);
  const token = verify.json.data.resetToken;
  const reuse = await call('POST', '/api/auth/verify-reset-code', { email, code: '123456' });
  console.log('reuse code', reuse.status);
  const short = await call('POST', '/api/auth/reset-password', { resetToken: token, newPassword: 'short' });
  console.log('short pw', short.status);
  const reset = await call('POST', '/api/auth/reset-password', { resetToken: token, newPassword: 'newpassword123' });
  console.log('reset', reset.status, reset.json.message);
  const reuseToken = await call('POST', '/api/auth/reset-password', { resetToken: token, newPassword: 'anotherpass123' });
  console.log('reuse token', reuseToken.status);
  const login = await call('POST', '/api/auth/login', { email, password: 'newpassword123' });
  console.log('login new pw', login.status, login.json.data ? 'ok' : login.json.message);

  // Organization
  const pdf = Buffer.from('%PDF-1.4\n test').toString('base64');
  const org = await call('POST', '/api/organizations/register', {
    name: 'Test Org', type: 'College', official_email: 'org' + R + '@example.com', password: 'password123',
    contact_person_name: 'C', contact_person_mobile: '9800000005',
    province_id: 3, district_id: 23, municipality_id: 274, ward: 1,
    documents: [{ docType: 'registration_certificate', dataBase64: pdf }],
  });
  console.log('org register', org.status, JSON.stringify(org.json.data || org.json.fieldErrors));
  const admin = await call('POST', '/api/auth/login', { email: 'godavid914@gmail.com', password: 'humnath123@$ASD' });
  const tok = admin.json.data.token;
  const pend = await call('GET', '/api/organizations/admin/pending', null, tok);
  console.log('org pending', pend.status, pend.json.data.length);
  const verifyOrg = await call('PUT', '/api/organizations/admin/' + org.json.data.orgId + '/verify', null, tok);
  console.log('org verify', verifyOrg.status, JSON.stringify(verifyOrg.json));
  const orgLogin = await call('POST', '/api/auth/login', { email: 'org' + R + '@example.com', password: 'password123' });
  console.log('org login', orgLogin.status, orgLogin.json.data ? orgLogin.json.data.user.role : orgLogin.json.message);

  await pool.end();
})().catch((e) => { console.error('ERR', e.message); pool.end(); });