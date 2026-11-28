const B = 'https://backend-9x7p.onrender.com';
async function call(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(B + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let j; try { j = await r.json(); } catch { j = {}; }
  return { status: r.status, j };
}
(async () => {
  const admin = await call('POST', '/api/auth/login', { email: 'godavid914@gmail.com', password: 'humnath123@$ASD' });
  const at = admin.j.data.token;
  const R = Math.floor(Math.random() * 1e9);
  const dEmail = 'd7_' + R + '@e.com';
  await call('POST', '/api/auth/register-customer', { fullName: 'D7', email: dEmail, password: 'password123', phone: '98' + String(R).slice(-8), dateOfBirth: '2000-01-01', gender: 'MALE', bloodGroup: 'O+', district: 'Bhaktapur', address: 'x' });
  const donor = await call('POST', '/api/auth/login', { email: dEmail, password: 'password123' });
  const dtok = donor.j.data.token;
  const did = donor.j.data.user.id;
  const don = await call('POST', '/api/donations', { bloodGroup: 'O+', component: 'Whole Blood', units: 1, donationDate: new Date().toISOString() }, dtok);
  const id = don.j.data.donation_id;
  console.log('donation', don.status, id);
  const cf = await call('POST', `/api/donations/${id}/confirm`, null, at);
  const rs = await call('POST', `/api/donations/${id}/result`, { summary: 'All normal', abnormal: false }, at);
  console.log('confirm', cf.status, 'result', rs.status, JSON.stringify(rs.j.data));
  const cid = rs.j.data && rs.j.data.certificateId;
  if (cid) {
    const cert = await call('GET', '/api/certificates/' + cid, null, at);
    console.log('cert', cert.status, JSON.stringify(cert.j));
    const mine = await call('GET', '/api/certificates/user/' + did, null, dtok);
    console.log('user certs', mine.status, (mine.j.data || []).length);
  }
})();