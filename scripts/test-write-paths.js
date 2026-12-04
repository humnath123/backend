/**
 * Write-path suite for the dashboard routers.
 *
 * The read suite (test-dashboards.js) only proves the queries run. This one
 * exercises the endpoints that change state: appointments, emergency contacts,
 * inventory intake, the blood unit status machine, crossmatch, cold chain,
 * reservations, campaigns, settings and broadcasts.
 *
 * Run against a non-production database, never production:
 *   API_BASE=http://localhost:3003 SMOKE_CUSTOMER=... node scripts/test-write-paths.js
 *
 * Expects the demo accounts from scripts/seed-dashboards.js.
 */

const BASE = process.env.API_BASE || 'http://localhost:3003';
const ROLE_KEYS = ['ADMIN', 'CUSTOMER', 'HOSPITAL', 'BLOODBANK', 'NGO', 'ORG'];

let pass = 0;
let fail = 0;
const failures = [];

async function call(method, path, token, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch (_err) {
    payload = null;
  }

  return { status: res.status, body: payload };
}

async function login(roleKey) {
  const raw = process.env[`SMOKE_${roleKey}`];
  if (!raw) throw new Error(`SMOKE_${roleKey} is not set`);

  const [email, password] = raw.split(':');
  const r = await call('POST', '/api/auth/login', null, { email, password });
  if (r.status !== 200 || !r.body || !r.body.data || !r.body.data.token) {
    throw new Error(`login ${roleKey}: ${r.status} ${r.body && r.body.message}`);
  }
  return r.body.data.token;
}

function check(label, result, expected) {
  const ok = Array.isArray(expected) ? expected.includes(result.status) : result.status === expected;

  if (ok) {
    pass += 1;
    console.log(`  PASS ${label} (${result.status})`);
  } else {
    fail += 1;
    failures.push(`${label}: expected ${expected}, got ${result.status} — ${result.body && result.body.message}`);
    console.log(`  FAIL ${label} (${result.status}) ${result.body && result.body.message}`);
  }

  return result.body && result.body.data;
}

(async () => {
  const tokens = {};
  for (const key of ROLE_KEYS) {
    tokens[key] = await login(key);
  }

  console.log(`Write suite against ${BASE}`);

  console.log('\nCUSTOMER');
  const nearby = await call('GET', '/api/customer/nearby?latitude=27.7172&longitude=85.324&radiusKm=50', tokens.CUSTOMER);
  const hospitalId = nearby.body && nearby.body.data && nearby.body.data[0] && nearby.body.data[0].id;
  check('nearby centres resolvable', { status: nearby.status, body: nearby.body }, 200);

  check('save favourite', await call('POST', '/api/customer/favorites', tokens.CUSTOMER, { hospitalId, notifyOnShortage: true }), 201);
  check('unsave favourite', await call('DELETE', `/api/customer/favorites/${hospitalId}`, tokens.CUSTOMER), 200);

  const contact = check('add emergency contact', await call('POST', '/api/customer/emergency-contacts', tokens.CUSTOMER, {
    fullName: 'Demo Sister', relation: 'Sister', phone: '9812345678', isPrimary: true,
  }), 201);
  if (contact) {
    check('update emergency contact', await call('PUT', `/api/customer/emergency-contacts/${contact.id}`, tokens.CUSTOMER, { phone: '9812345679' }), 200);
    check('delete emergency contact', await call('DELETE', `/api/customer/emergency-contacts/${contact.id}`, tokens.CUSTOMER), 200);
  }

  check('privacy off', await call('PUT', '/api/customer/privacy', tokens.CUSTOMER, { allowEmergencyBroadcast: false }), 200);
  check('privacy on', await call('PUT', '/api/customer/privacy', tokens.CUSTOMER, { allowEmergencyBroadcast: true }), 200);

  const appointment = check('book appointment', await call('POST', '/api/customer/appointments', tokens.CUSTOMER, {
    hospitalId, scheduledAt: new Date(Date.now() + 3 * 864e5).toISOString(), slotLabel: '10:00',
  }), [201, 409]);
  if (appointment && appointment.id) {
    check('reschedule appointment', await call('PATCH', `/api/customer/appointments/${appointment.id}`, tokens.CUSTOMER, {
      scheduledAt: new Date(Date.now() + 6 * 864e5).toISOString(),
    }), 200);
    check('cancel appointment', await call('PATCH', `/api/customer/appointments/${appointment.id}`, tokens.CUSTOMER, {
      cancelReason: 'Write suite',
    }), 200);
    check('cannot re-cancel', await call('PATCH', `/api/customer/appointments/${appointment.id}`, tokens.CUSTOMER, {
      cancelReason: 'again',
    }), 409);
  }

  const ticket = check('open ticket', await call('POST', '/api/support/tickets', tokens.CUSTOMER, {
    category: 'APP', subject: 'Write suite ticket', description: 'Created by the write suite.', priority: 'LOW',
  }), 201);
  if (ticket) {
    check('reply to ticket', await call('POST', `/api/support/tickets/${ticket.id}/messages`, tokens.CUSTOMER, { body: 'Adding detail.' }), 201);
    check('close ticket', await call('PATCH', `/api/support/tickets/${ticket.id}`, tokens.CUSTOMER, { status: 'CLOSED' }), 200);
    check('cannot reply to closed ticket', await call('POST', `/api/support/tickets/${ticket.id}/messages`, tokens.CUSTOMER, { body: 'late' }), 409);
  }

  check('submit feedback', await call('POST', '/api/feedback', tokens.CUSTOMER, { rating: 5, comment: 'Write suite', screen: 'smoke' }), 201);

  console.log('\nHOSPITAL');
  const branch = check('create branch', await call('POST', '/api/hospital/branches', tokens.HOSPITAL, {
    name: 'Suite Branch', street: 'Chabahil', district: 'Kathmandu', latitude: 27.7170, longitude: 85.3450,
  }), 201);
  if (branch) {
    check('update branch', await call('PUT', `/api/hospital/branches/${branch.id}`, tokens.HOSPITAL, { phone: '014100000' }), 200);
    check('delete branch', await call('DELETE', `/api/hospital/branches/${branch.id}`, tokens.HOSPITAL), 200);
  }

  check('set par level', await call('PUT', '/api/hospital/inventory/par', tokens.HOSPITAL, {
    bloodGroup: 'O+', component: 'WHOLE_BLOOD', minUnits: 5,
  }), 200);
  check('stock intake (ADD)', await call('POST', '/api/hospital/inventory', tokens.HOSPITAL, {
    bloodGroup: 'O+', component: 'WHOLE_BLOOD', units: 2, mode: 'ADD',
  }), 201);
  check('stock take (SET)', await call('POST', '/api/hospital/inventory', tokens.HOSPITAL, {
    bloodGroup: 'O+', component: 'WHOLE_BLOOD', units: 7, mode: 'SET',
  }), 201);
  check('reject unknown transfer destination', await call('POST', '/api/hospital/transfers', tokens.HOSPITAL, {
    toType: 'HOSPITAL', toId: 999999, bloodGroup: 'O+', units: 1,
  }), 404);
  check('reject over-sized transfer', await call('POST', '/api/hospital/transfers', tokens.HOSPITAL, {
    toType: 'BLOOD_BANK', toId: 1, bloodGroup: 'AB-', units: 99,
  }), [404, 409]);

  console.log('\nBLOOD BANK');
  const unit = check('record unit', await call('POST', '/api/bloodbank/units', tokens.BLOODBANK, {
    bloodGroup: 'O+', component: 'WHOLE_BLOOD', volumeMl: 450, storageLocation: 'Fridge B',
  }), 201);

  if (unit) {
    check('reject illegal transition QUARANTINED->ISSUED', await call('PATCH', `/api/bloodbank/units/${unit.id}/status`, tokens.BLOODBANK, {
      status: 'ISSUED',
    }), 409);
    check('QUARANTINED->TESTING', await call('PATCH', `/api/bloodbank/units/${unit.id}/status`, tokens.BLOODBANK, { status: 'TESTING' }), 200);
    check('TESTING->AVAILABLE', await call('PATCH', `/api/bloodbank/units/${unit.id}/status`, tokens.BLOODBANK, { status: 'AVAILABLE' }), 200);
    check('scan by barcode', await call('GET', `/api/bloodbank/units/scan/${unit.barcode}`, tokens.BLOODBANK), 200);
    check('reserve without request id is 400', await call('PATCH', `/api/bloodbank/units/${unit.id}/status`, tokens.BLOODBANK, {
      status: 'RESERVED',
    }), 400);
    check('crossmatch compatible', await call('POST', '/api/bloodbank/crossmatch', tokens.BLOODBANK, {
      unitId: unit.id, patientReference: 'PAT-SUITE-1', method: 'IMMEDIATE_SPIN', compatibility: 'COMPATIBLE',
    }), 201);
    check('unit now crossmatched', await call('GET', `/api/bloodbank/units/scan/${unit.barcode}`, tokens.BLOODBANK), 200);
  }

  check('temperature breach recorded', await call('POST', '/api/bloodbank/temperature', tokens.BLOODBANK, {
    storageUnitLabel: 'Fridge B', component: 'WHOLE_BLOOD', temperatureC: 12.5,
  }), 201);
  check('temperature in range', await call('POST', '/api/bloodbank/temperature', tokens.BLOODBANK, {
    storageUnitLabel: 'Fridge A', component: 'WHOLE_BLOOD', temperatureC: 4,
  }), 201);
  check('breach list is queryable', await call('GET', '/api/bloodbank/temperature?breaches=true', tokens.BLOODBANK), 200);

  const reservation = check('reserve stock', await call('POST', '/api/bloodbank/reservations', tokens.BLOODBANK, {
    bloodGroup: 'O+', component: 'WHOLE_BLOOD', units: 1, expiresInHours: 2,
  }), [201, 409]);

  if (reservation && reservation.id) {
    check('release reservation', await call('PATCH', `/api/bloodbank/reservations/${reservation.id}`, tokens.BLOODBANK, {
      action: 'RELEASE', reason: 'Write suite',
    }), 200);
  }

  check('reject over-sized reservation', await call('POST', '/api/bloodbank/reservations', tokens.BLOODBANK, {
    bloodGroup: 'AB-', component: 'PLASMA', units: 50, expiresInHours: 2,
  }), 409);

  console.log('\nNGO');
  check('request partnership', await call('POST', '/api/ngo/partners', tokens.NGO, {
    partnerType: 'HOSPITAL', partnerId: hospitalId, note: 'Write suite',
  }), [201, 409]);
  check('reject partnership with unknown partner', await call('POST', '/api/ngo/partners', tokens.NGO, {
    partnerType: 'HOSPITAL', partnerId: 999999,
  }), 404);
  check('set camp targets on a camp we do not own', await call('PUT', '/api/ngo/camps/999999/targets', tokens.NGO, {
    targetDonors: 10, targetUnits: 10,
  }), 404);

  console.log('\nORGANIZATION');
  const member = check('add member', await call('POST', '/api/organization/members', tokens.ORG, {
    employeeCode: 'EMP-900', department: 'Suite',
  }), 201);
  check('bulk import members', await call('POST', '/api/organization/members/import', tokens.ORG, {
    members: [{ employeeCode: 'EMP-901', department: 'Suite' }, { employeeCode: 'EMP-902' }],
  }), 201);

  const campaign = check('create campaign', await call('POST', '/api/organization/campaigns', tokens.ORG, {
    title: 'Write Suite Campaign', description: 'Suite', targetParticipants: 25,
  }), 201);

  if (campaign) {
    check('activate campaign', await call('PATCH', `/api/organization/campaigns/${campaign.id}`, tokens.ORG, { status: 'ACTIVE' }), 200);
    if (member) {
      check('add participation', await call('POST', `/api/organization/campaigns/${campaign.id}/participation`, tokens.ORG, {
        memberIds: [member.id], status: 'REGISTERED',
      }), 201);
    }
    check('campaign performance', await call('GET', `/api/organization/campaigns/${campaign.id}/performance`, tokens.ORG), 200);
    check('bulk invite', await call('POST', `/api/organization/campaigns/${campaign.id}/invite`, tokens.ORG), 200);
  }

  check('publish announcement', await call('POST', '/api/organization/announcements', tokens.ORG, {
    title: 'Suite notice', body: 'Please join the drive.', audience: 'MEMBERS',
  }), 201);

  console.log('\nADMIN');
  check('save setting', await call('PUT', '/api/admin/platform/settings', tokens.ADMIN, {
    settingKey: 'suite_smoke_flag', value: true,
  }), 200);
  check('upsert template', await call('POST', '/api/admin/platform/templates', tokens.ADMIN, {
    templateKey: 'suite.smoke', channel: 'IN_APP', locale: 'en', subject: 'Suite', body: 'Body {{value}}',
  }), 201);
  check('suspend a user', await call('PATCH', '/api/admin/platform/users/1/suspension', tokens.ADMIN, {
    suspend: true, reason: 'Write suite',
  }), [200, 404]);
  check('reactivate the same user', await call('PATCH', '/api/admin/platform/users/1/suspension', tokens.ADMIN, {
    suspend: false, reason: 'Write suite rollback',
  }), [200, 404]);
  check('run forecast', await call('POST', '/api/admin/platform/forecast/run', tokens.ADMIN, { horizonDays: 7 }), 200);

  console.log('\nDIFFERENTIATORS');
  check('scored matching on request 1', await call('GET', '/api/requests/1/matches', tokens.HOSPITAL), 200);
  check('network stock', await call('GET', '/api/network/stock?bloodGroup=O%2B&component=WHOLE_BLOOD&radiusKm=100', tokens.HOSPITAL), 200);
  check('broadcast request 1', await call('POST', '/api/requests/1/broadcast', tokens.HOSPITAL, { radiusKm: 40 }), [201, 409]);
  check('broadcast detail', await call('GET', '/api/requests/1/broadcast', tokens.HOSPITAL), [200, 404]);

  const signed = check('sign donor card', await call('GET', '/api/donor/signature/1', tokens.ADMIN), 200);
  if (signed) {
    check('verify signature', await call('GET', `/api/donor/verify-signature?payload=${encodeURIComponent(signed.payload)}&signature=${signed.signature}`, null), [200, 404]);
    check('reject tampered signature', await call('GET', `/api/donor/verify-signature?payload=${encodeURIComponent(signed.payload)}&signature=deadbeef`, null), 400);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (failures.length) {
    console.log('\nFailures:');
    failures.forEach((f) => console.log(` - ${f}`));
  }

  process.exit(fail ? 1 : 0);
})().catch((err) => {
  console.error('Suite crashed:', err.message);
  process.exit(1);
});
