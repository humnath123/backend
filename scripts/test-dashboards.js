/**
 * Role smoke suite for the dashboard routers.
 *
 * Logs in as each role and calls every read endpoint, asserting that nothing
 * answers 5xx. Write endpoints are exercised with deliberately invalid bodies so
 * validation is checked without mutating real data.
 *
 * Usage:
 *   node scripts/test-dashboards.js
 *
 * Environment:
 *   API_BASE            default http://localhost:3000
 *   SMOKE_CUSTOMER      email:password for a customer
 *   SMOKE_HOSPITAL      email:password for a hospital account
 *   SMOKE_BLOODBANK     email:password for a blood bank account
 *   SMOKE_NGO           email:password for an NGO account
 *   SMOKE_ORG           email:password for an organization account
 *   SMOKE_ADMIN         email:password for an admin
 *
 * Any role without credentials is skipped, so the suite is useful with whatever
 * accounts exist.
 */

require('dotenv').config();

const BASE = process.env.API_BASE || 'http://localhost:3000';

let passed = 0;
let failed = 0;
const failures = [];

async function call(method, path, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch (_err) {
    payload = null;
  }

  return { status: res.status, payload };
}

async function login(email, password) {
  const res = await call('POST', '/api/auth/login', { body: { email, password } });
  if (res.status !== 200 || !res.payload || !res.payload.data || !res.payload.data.token) {
    throw new Error(`login failed for ${email}: ${res.status} ${res.payload && res.payload.message}`);
  }
  return res.payload.data.token;
}

async function expect(label, method, path, options, expected) {
  try {
    const res = await call(method, path, options);
    const okStatus = Array.isArray(expected) ? expected.includes(res.status) : res.status === expected;

    if (okStatus) {
      passed += 1;
      console.log(`  PASS ${label} (${res.status})`);
    } else {
      failed += 1;
      failures.push(`${label}: expected ${expected}, got ${res.status} — ${res.payload && res.payload.message}`);
      console.log(`  FAIL ${label} (${res.status}) ${res.payload && res.payload.message}`);
    }

    if (res.status >= 500) {
      failures.push(`${label}: 5xx ${res.payload && res.payload.message}`);
    }
  } catch (err) {
    failed += 1;
    failures.push(`${label}: ${err.message}`);
    console.log(`  FAIL ${label} (${err.message})`);
  }
}

async function role(name, envKey, tests) {
  const raw = process.env[envKey];
  if (!raw) {
    console.log(`\n${name}: skipped (set ${envKey}=email:password)`);
    return;
  }

  const [email, password] = raw.split(':');
  let token;
  try {
    token = await login(email, password);
  } catch (err) {
    failed += 1;
    failures.push(`${name}: ${err.message}`);
    console.log(`\n${name}: ${err.message}`);
    return;
  }

  console.log(`\n${name}`);
  await tests(token);
}

(async () => {
  console.log(`Smoke testing ${BASE}`);

  // Public endpoints first.
  await expect('faq', 'GET', '/api/faq', {}, 200);
  await expect('faq nepali', 'GET', '/api/faq?locale=ne', {}, 200);
  await expect('health', 'GET', '/health', {}, 200);

  await role('CUSTOMER', 'SMOKE_CUSTOMER', async (token) => {
    await expect('favorites', 'GET', '/api/customer/favorites', { token }, 200);
    await expect('emergency contacts', 'GET', '/api/customer/emergency-contacts', { token }, 200);
    await expect('appointments', 'GET', '/api/customer/appointments', { token }, 200);
    await expect('privacy', 'GET', '/api/customer/privacy', { token }, 200);
    await expect('activity', 'GET', '/api/customer/activity', { token }, 200);
    await expect('invitations', 'GET', '/api/customer/invitations', { token }, 200);
    await expect('eligibility', 'GET', '/api/customer/eligibility', { token }, 200);
    await expect('nearby requests', 'GET', '/api/customer/nearby-requests', { token }, 200);
    await expect('donor invitations', 'GET', '/api/donor-matching/mine', { token }, 200);
    await expect('shared activity', 'GET', '/api/activity', { token }, 200);
    await expect('preferences', 'GET', '/api/preferences', { token }, 200);
    await expect('forecasts', 'GET', '/api/forecasts', { token }, 200);
    await expect('broadcasts', 'GET', '/api/broadcasts/mine', { token }, 200);
    await expect('tickets', 'GET', '/api/support/tickets', { token }, 200);
    await expect('signed card', 'GET', '/api/donor/signature/1', { token }, [200, 403, 404]);
    await expect('feedback validation', 'POST', '/api/feedback', { token, body: { rating: 9 } }, 400);
    await expect('nearby validation', 'GET', '/api/customer/nearby', { token }, 400);
  });

  await role('HOSPITAL', 'SMOKE_HOSPITAL', async (token) => {
    await expect('profile', 'GET', '/api/hospital/profile', { token }, 200);
    await expect('analytics', 'GET', '/api/hospital/analytics', { token }, 200);
    await expect('branches', 'GET', '/api/hospital/branches', { token }, 200);
    await expect('staff', 'GET', '/api/hospital/staff', { token }, 200);
    await expect('appointments', 'GET', '/api/hospital/appointments', { token }, 200);
    await expect('inventory', 'GET', '/api/hospital/inventory', { token }, 200);
    await expect('alerts', 'GET', '/api/hospital/inventory/alerts', { token }, 200);
    await expect('par levels', 'GET', '/api/hospital/inventory/par', { token }, 200);
    await expect('transfers', 'GET', '/api/hospital/transfers', { token }, 200);
    await expect('audit logs', 'GET', '/api/hospital/audit-logs', { token }, 200);
    await expect('requests report csv', 'GET', '/api/hospital/reports/requests', { token }, 200);
    await expect('requests report json', 'GET', '/api/hospital/reports/requests?format=json', { token }, 200);
    await expect('hospital requests', 'GET', '/api/hospital/requests', { token }, 200);
    await expect('hospital donations', 'GET', '/api/hospital/donations', { token }, 200);
    await expect('hospital issues', 'GET', '/api/hospital/issues', { token }, 200);
    await expect('hospital camps', 'GET', '/api/hospital/camps', { token }, 200);
    await expect('hospital forecast', 'GET', '/api/hospital/forecast', { token }, 200);
  });

  await role('BLOOD_BANK', 'SMOKE_BLOODBANK', async (token) => {
    await expect('profile', 'GET', '/api/bloodbank/profile', { token }, 200);
    await expect('units', 'GET', '/api/bloodbank/units', { token }, 200);
    await expect('expiring', 'GET', '/api/bloodbank/units/expiring', { token }, 200);
    await expect('components', 'GET', '/api/bloodbank/inventory/components', { token }, 200);
    await expect('temperature', 'GET', '/api/bloodbank/temperature', { token }, 200);
    await expect('crossmatch', 'GET', '/api/bloodbank/crossmatch', { token }, 200);
    await expect('reservations', 'GET', '/api/bloodbank/reservations', { token }, 200);
    await expect('supply requests', 'GET', '/api/bloodbank/supply-requests', { token }, 200);
    await expect('transfers', 'GET', '/api/bloodbank/transfers', { token }, 200);
    await expect('audit trail', 'GET', '/api/bloodbank/audit-trail', { token }, 200);
    await expect('forecast', 'GET', '/api/bloodbank/forecast', { token }, 200);
    await expect('issues', 'GET', '/api/bloodbank/issues', { token }, 200);
    await expect('donors', 'GET', '/api/bloodbank/donors', { token }, 200);
    await expect('camps', 'GET', '/api/bloodbank/camps', { token }, 200);
    await expect('scan unknown barcode', 'GET', '/api/bloodbank/units/scan/NOPE', { token }, 404);
  });

  await role('NGO', 'SMOKE_NGO', async (token) => {
    await expect('profile', 'GET', '/api/ngo/profile', { token }, 200);
    await expect('camps', 'GET', '/api/ngo/camps', { token }, 200);
    await expect('partners', 'GET', '/api/ngo/partners', { token }, 200);
    await expect('analytics', 'GET', '/api/ngo/analytics', { token }, 200);
    await expect('finances', 'GET', '/api/ngo/finances', { token }, 200);
  });

  await role('ORGANIZATION', 'SMOKE_ORG', async (token) => {
    await expect('profile', 'GET', '/api/organization/profile', { token }, 200);
    await expect('members', 'GET', '/api/organization/members', { token }, 200);
    await expect('campaigns', 'GET', '/api/organization/campaigns', { token }, 200);
    await expect('announcements', 'GET', '/api/organization/announcements', { token }, 200);
    await expect('partners', 'GET', '/api/organization/partners', { token }, 200);
    await expect('certificates', 'GET', '/api/organization/certificates', { token }, 200);
    await expect('impact report', 'GET', '/api/organization/report', { token }, 200);
  });

  await role('ADMIN', 'SMOKE_ADMIN', async (token) => {
    await expect('users', 'GET', '/api/admin/platform/users', { token }, 200);
    await expect('templates', 'GET', '/api/admin/platform/templates', { token }, 200);
    await expect('settings', 'GET', '/api/admin/platform/settings', { token }, 200);
    await expect('complaints', 'GET', '/api/admin/platform/complaints', { token }, 200);
    await expect('escalations', 'GET', '/api/admin/platform/escalations', { token }, 200);
    await expect('health', 'GET', '/api/admin/platform/health', { token }, 200);
    await expect('feedback summary', 'GET', '/api/admin/platform/feedback-summary', { token }, 200);
    await expect('emergencies', 'GET', '/api/admin/platform/emergencies', { token }, 200);
    await expect('campaigns', 'GET', '/api/admin/platform/campaigns', { token }, 200);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failures.length) {
    console.log('\nFailures:');
    failures.forEach((f) => console.log(` - ${f}`));
  }

  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error('Suite crashed:', err.message);
  process.exit(1);
});
