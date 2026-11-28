const BASE = 'https://backend-9x7p.onrender.com';
const R = Math.floor(Math.random() * 1000000);
const email = 'hosp_' + R + '@example.com';
const pass = 'password123';

async function call(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let json; try { json = await r.json(); } catch { json = null; }
  return { status: r.status, json };
}

// tiny valid PDF base64 ("%PDF-1.4\n...")
const pdf = Buffer.from('%PDF-1.4\n test').toString('base64');

(async () => {
  const prov = await call('GET', '/api/locations/provinces');
  console.log('provinces', prov.status, prov.json.data.length);
  const dist = await call('GET', '/api/locations/provinces/3/districts');
  console.log('districts p3', dist.status, dist.json.data.length, dist.json.data[0]);
  const mun = await call('GET', '/api/locations/districts/' + dist.json.data[0].id + '/municipalities');
  console.log('municipalities', mun.status, mun.json.data[0]);

  const district = dist.json.data[0];
  const muni = mun.json.data[0];

  // invalid hospital (bad mobile, expired licence, ward mismatch)
  const bad = await call('POST', '/api/auth/register-hospital', {
    name: 'Test Hospital', type: 'Private', licence_number: 'LIC' + R + 'A',
    official_email: email, password: pass, contact_person_name: 'A', contact_person_mobile: '123',
    province_id: 3, district_id: district.id, municipality_id: muni.id, ward: 999,
    licence_expiry: '2000-01-01',
    documents: [{ docType: 'licence', dataBase64: pdf }, { docType: 'pan', dataBase64: pdf }],
  });
  console.log('hospital invalid', bad.status, JSON.stringify(bad.json.fieldErrors));

  // valid hospital
  const good = await call('POST', '/api/auth/register-hospital', {
    name: 'Test Hospital', type: 'Private', licence_number: 'LIC' + R + 'B',
    issuing_authority: 'DAO', licence_expiry: '2030-01-01', pan: '123456789',
    official_email: email, phone: '9800000000', emergency_phone: '9800000001', password: pass,
    contact_person_name: 'A', contact_person_position: 'Director', contact_person_mobile: '9800000002',
    province_id: 3, district_id: district.id, municipality_id: muni.id, ward: 1, street: 'x',
    has_blood_bank: true, open_24_hours: true,
    documents: [{ docType: 'licence', fileName: 'l.pdf', dataBase64: pdf }, { docType: 'pan', fileName: 'p.pdf', dataBase64: pdf }],
  });
  console.log('hospital valid', good.status, JSON.stringify(good.json));

  // login should be blocked (pending)
  const loginBlocked = await call('POST', '/api/auth/login', { email, password: pass });
  console.log('hospital login (blocked)', loginBlocked.status, loginBlocked.json.message);

  // admin login + approve
  const admin = await call('POST', '/api/auth/login', { email: 'godavid914@gmail.com', password: 'humnath123@$ASD' });
  const token = admin.json.data.token;
  console.log('admin login', admin.status, admin.json.data.user.role);
  const pend = await call('GET', '/api/hospitals/admin/pending', null, token);
  console.log('pending', pend.status, pend.json.data.length);
  const approve = await call('PUT', '/api/hospitals/admin/' + good.json.data.hospitalId + '/approve', null, token);
  console.log('approve', approve.status, JSON.stringify(approve.json));
  const loginOk = await call('POST', '/api/auth/login', { email, password: pass });
  console.log('hospital login (approved)', loginOk.status, loginOk.json.data ? loginOk.json.data.user.role : loginOk.json.message);

  // NGO register
  const ngo = await call('POST', '/api/ngos/register', {
    name: 'Test NGO', dao_registration_number: 'DAO' + Date.now(), official_email: 'ngo' + Date.now() + '@example.com',
    password: pass, contact_person_name: 'N', contact_person_mobile: '9800000003',
    province_id: 3, district_id: district.id, municipality_id: muni.id, ward: 1,
  });
  console.log('ngo register', ngo.status, JSON.stringify(ngo.json.data || ngo.json.fieldErrors));

  // Blood bank register
  const bb = await call('POST', '/api/blood-banks/register', {
    name: 'Test Bank', operator_type: 'Private', licence_number: 'BB' + Date.now(), official_email: 'bb' + Date.now() + '@example.com',
    password: pass, incharge_name: 'I', incharge_mobile: '9800000004', licence_expiry: '2030-01-01',
    province_id: 3, district_id: district.id, municipality_id: muni.id, ward: 1,
    documents: [{ docType: 'licence', dataBase64: pdf }],
  });
  console.log('bb register', bb.status, JSON.stringify(bb.json.data || bb.json.fieldErrors));
})();