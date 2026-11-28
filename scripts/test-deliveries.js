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
  const uid = admin.json.data.user.userId;
  const c = await call('POST', '/api/deliveries', { driver_user_id: uid, driver_name: 'Drv', driver_phone: '9800000000', pickup_lat: 27.6, pickup_lng: 85.3, drop_lat: 27.7, drop_lng: 85.4, eta: new Date(Date.now() + 3600000).toISOString() }, tok);
  console.log('create', c.status, JSON.stringify(c.json.data));
  const id = c.json.data.id;
  console.log('loc inactive', (await call('POST', `/api/deliveries/${id}/location`, { lat: 27.6, lng: 85.3 }, tok)).status);
  console.log('to PICKED_UP', (await call('PUT', `/api/deliveries/${id}/status`, { status: 'PICKED_UP' }, tok)).status);
  console.log('loc active', (await call('POST', `/api/deliveries/${id}/location`, { lat: 27.65, lng: 85.35 }, tok)).status);
  console.log('get loc', JSON.stringify((await call('GET', `/api/deliveries/${id}/location`, null, tok)).json.data));
  console.log('temp', (await call('POST', `/api/deliveries/${id}/temperature`, { value: 4.2 }, tok)).status);
  console.log('to DELIVERED', (await call('PUT', `/api/deliveries/${id}/status`, { status: 'DELIVERED' }, tok)).status);
  console.log('loc after delivered', JSON.stringify((await call('GET', `/api/deliveries/${id}/location`, null, tok)).json.data));
  // forbidden: stranger
  const other = await call('POST', '/api/auth/login', { email: 'godavid914@gmail.com', password: 'wrong' });
  console.log('done');
})().catch((e) => console.error('ERR', e.message));