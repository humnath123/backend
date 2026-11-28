const body = {
  fullName: 'Test User',
  email: 'testcust_' + Date.now() + '@example.com',
  password: 'password123',
  phone: '9800000001',
  dateOfBirth: '2000-01-01',
  gender: 'MALE',
  bloodGroup: 'O+',
  district: 'Kathmandu',
  address: 'Ward 1, Kathmandu',
};
fetch('https://backend-9x7p.onrender.com/api/auth/register-customer', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})
  .then(async (r) => console.log('STATUS', r.status, await r.text()))
  .catch((e) => console.error('ERR', e.message));