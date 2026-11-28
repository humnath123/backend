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
  const bizEmail = 'biz' + R + '@e.com';
  const reg = await call('POST', '/api/businesses/register', { name: 'Biz ' + R, official_email: bizEmail, password: 'password123' });
  console.log('biz reg', reg.status, JSON.stringify(reg.json.data || reg.json));
  console.log('biz login blocked', (await call('POST', '/api/auth/login', { email: bizEmail, password: 'password123' })).status);
  console.log('approve biz', (await call('PUT', '/api/businesses/admin/' + reg.json.data.businessId + '/approve', null, atok)).status);
  const biz = await call('POST', '/api/auth/login', { email: bizEmail, password: 'password123' });
  console.log('biz login', biz.status, biz.json.data ? biz.json.data.user.role : biz.json.message);
  const btok = biz.json.data.token;
  const offer = await call('POST', '/api/offers', { title: 'Free Tea', discount: '10%', expiry: '2027-01-01', total_limit: 100, terms: 'one per donor' }, btok);
  console.log('offer', offer.status, JSON.stringify(offer.json.data));
  console.log('approve offer', (await call('PUT', '/api/offers/' + offer.json.data.id + '/approve', null, atok)).status);

  // donor + donation + confirm
  const dEmail = 'don' + R + '@e.com';
  await call('POST', '/api/auth/register-customer', { fullName: 'D', email: dEmail, password: 'password123', phone: '98' + String(R).slice(-8), dateOfBirth: '2000-01-01', gender: 'MALE', bloodGroup: 'O+', district: 'Bhaktapur', address: 'x' });
  const donor = await call('POST', '/api/auth/login', { email: dEmail, password: 'password123' });
  const dtok = donor.json.data.token;
  const don = await call('POST', '/api/donations', { bloodGroup: 'O+', component: 'Whole Blood', units: 1, donationDate: new Date().toISOString() }, dtok);
  console.log('donation', don.status, JSON.stringify(don.json.data));
  const conf = await call('POST', '/api/donations/' + don.json.data.donation_id + '/confirm', null, atok);
  console.log('confirm', conf.status, JSON.stringify(conf.json.data));
  const code = conf.json.data.promoCode;
  console.log('donor codes', JSON.stringify((await call('GET', '/api/promo-codes/mine', null, dtok)).json.data));
  console.log('redeem', (await call('POST', '/api/promo-codes/' + code + '/redeem', null, btok)).status);
  console.log('redeem again', (await call('POST', '/api/promo-codes/' + code + '/redeem', null, btok)).status);
  console.log('report', JSON.stringify((await call('GET', '/api/offers/' + offer.json.data.id + '/redemptions', null, btok)).json.data));
})().catch((e) => console.error('ERR', e.message));