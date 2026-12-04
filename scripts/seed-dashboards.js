/**
 * Demo data for the dashboard smoke suite.
 *
 * Creates one account per role plus the rows those accounts need (hospital,
 * blood bank, NGO, organization, donor stock and a blood request), then prints
 * the SMOKE_* credentials the suite expects.
 *
 * Every demo row is identifiable: users and organizations use the eblood.test
 * domain, facilities are prefixed "Demo ". Re-running is safe.
 *
 *   node scripts/seed-dashboards.js            # create / refresh
 *   node scripts/seed-dashboards.js --cleanup  # remove every demo row
 */

require('dotenv').config();

const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false },
});

const DOMAIN = 'eblood.test';
const PASSWORD = 'Demo@12345';
const EMAIL = (role) => `demo-${role}@${DOMAIN}`;

/**
 * Cleanup must only ever touch rows this script created. Any e-mail starting
 * with "demo-" is ours; a bare @eblood.test address belongs to something else
 * (there is an unrelated admin@eblood.test account in this database that owns
 * promo codes, and a broad %eblood.test delete fails on its foreign keys).
 */
const DEMO_LIKE = `demo-%@${DOMAIN}`;

const ACCOUNTS = [
  { key: 'admin', roleId: 1, name: 'Demo Admin', mobile: '9800000001' },
  { key: 'customer', roleId: 2, name: 'Demo Donor', mobile: '9800000002', bloodGroup: 'O+' },
  { key: 'hospital', roleId: 3, name: 'Demo Hospital Admin', mobile: '9800000003' },
  { key: 'ngo', roleId: 4, name: 'Demo NGO Admin', mobile: '9800000004' },
  { key: 'bank', roleId: 5, name: 'Demo Blood Bank Admin', mobile: '9800000005' },
  { key: 'org', roleId: 6, name: 'Demo Organization Admin', mobile: '9800000006' },
];

// Kathmandu, spread a few kilometres apart so distance logic has something real.
const NEARBY_DONORS = [
  { name: 'Demo Donor B', mobile: '9800000011', bloodGroup: 'O+', lat: 27.7090, lng: 85.3200 },
  { name: 'Demo Donor C', mobile: '9800000012', bloodGroup: 'O-', lat: 27.7250, lng: 85.3350 },
  { name: 'Demo Donor D', mobile: '9800000013', bloodGroup: 'A+', lat: 27.7000, lng: 85.3100 },
];

function hashPassword() {
  let bcrypt;
  try {
    bcrypt = require('bcrypt');
  } catch (_err) {
    bcrypt = require('bcryptjs');
  }
  return bcrypt.hashSync(PASSWORD, 10);
}

/**
 * The organizations table constrains verification_status by org_type:
 * HOSPITAL and BLOOD_BANK use PENDING/APPROVED/REJECTED/SUSPENDED, NGO uses
 * UNVERIFIED/PENDING_VERIFICATION/VERIFIED/REJECTED/SUSPENDED.
 */
const ORG_STATUS = {
  HOSPITAL: 'APPROVED',
  BLOOD_BANK: 'APPROVED',
  NGO: 'VERIFIED',
};

async function upsertOrganization(client, { type, name, email, registration }) {
  const status = ORG_STATUS[type] || 'PENDING';
  const next = await client.query('SELECT COALESCE(MAX(org_id), 0) + 1 AS id FROM organizations');
  const r = await client.query(
    `INSERT INTO organizations (org_id, org_type, registration_number, name, email, phone, address, verification_status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (email) DO UPDATE
       SET name = EXCLUDED.name, verification_status = EXCLUDED.verification_status
     RETURNING org_id`,
    [next.rows[0].id, type, registration, name, email, '01-4000000', 'Kathmandu', status]
  );
  return r.rows[0].org_id;
}

async function upsertUser(client, { email, roleId, name, mobile, orgId = null, bloodGroup = null, lat = null, lng = null }) {
  const r = await client.query(
    `INSERT INTO users
       (org_id, full_name, email, mobile, password_hash, blood_group, district, gps_lat, gps_lng,
        available_to_donate, role_id, is_email_verified, token_version, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, 'Kathmandu', $7, $8, $9, $10, 1, 0, 1)
     ON CONFLICT (email) DO UPDATE
       SET password_hash = EXCLUDED.password_hash,
           role_id = EXCLUDED.role_id,
           org_id = COALESCE(EXCLUDED.org_id, users.org_id),
           is_active = 1,
           is_email_verified = 1,
           blood_group = COALESCE(EXCLUDED.blood_group, users.blood_group),
           gps_lat = COALESCE(EXCLUDED.gps_lat, users.gps_lat),
           gps_lng = COALESCE(EXCLUDED.gps_lng, users.gps_lng),
           available_to_donate = COALESCE(EXCLUDED.available_to_donate, users.available_to_donate)
     RETURNING user_id`,
    [
      orgId,
      name,
      email,
      mobile,
      hashPassword(),
      bloodGroup,
      lat,
      lng,
      bloodGroup ? 1 : null,
      roleId,
    ]
  );
  return r.rows[0].user_id;
}

async function upsertHospital(client, userId, orgId) {
  const r = await client.query(
    `INSERT INTO hospitals
       (user_id, org_id, name, type, licence_number, issuing_authority, official_email, phone,
        street, district, latitude, longitude, operating_hours, status, emergency_phone)
     VALUES ($1, $2, 'Demo Teaching Hospital', 'Teaching', 'DEMO-HOSP-0001', 'MoHP',
             $3, '01-4100000', 'Maharajgunj', 'Kathmandu', 27.7360, 85.3300, '24 hours', 'APPROVED', '01-4100001')
     ON CONFLICT (official_email) DO UPDATE
       SET user_id = EXCLUDED.user_id, org_id = EXCLUDED.org_id, status = 'APPROVED',
           latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude, district = EXCLUDED.district
     RETURNING id`,
    [userId, orgId, EMAIL('hospital')]
  );
  return r.rows[0].id;
}

async function upsertBloodBank(client, userId, orgId) {
  const r = await client.query(
    `INSERT INTO blood_banks
       (user_id, org_id, name, operator_type, licence_number, issuing_authority, official_email,
        phone, emergency_phone, street, latitude, longitude, open_24_hours, status)
     VALUES ($1, $2, 'Demo Central Blood Bank', 'Red Cross', 'DEMO-BANK-0001', 'Nepal Red Cross',
             $3, '01-4200000', '01-4200001', 'Exhibition Road', 27.7040, 85.3140, 1, 'APPROVED')
     ON CONFLICT (official_email) DO UPDATE
       SET user_id = EXCLUDED.user_id, org_id = EXCLUDED.org_id, status = 'APPROVED'
     RETURNING id`,
    [userId, orgId, EMAIL('bank')]
  );
  return r.rows[0].id;
}

async function upsertNgo(client, userId, orgId) {
  const r = await client.query(
    `INSERT INTO ngos
       (user_id, org_id, name, dao_registration_number, official_email, phone,
        street, district_id, status, description)
     VALUES ($1, $2, 'Demo Blood Donors Society', 'DEMO-DAO-0001', $3, '01-4300000',
             'Lazimpat', 27, 'VERIFIED', 'Demo NGO for the dashboard smoke suite')
     ON CONFLICT (official_email) DO UPDATE
       SET user_id = EXCLUDED.user_id, org_id = EXCLUDED.org_id, status = 'VERIFIED'
     RETURNING id`,
    [userId, orgId, EMAIL('ngo')]
  );
  return r.rows[0].id;
}

async function seedStock(client, bankId, hospitalId) {
  // Hospital shelf plus par levels so low-stock alerts have something to fire on.
  const stock = [
    ['O+', 'WHOLE_BLOOD', 6],
    ['A+', 'WHOLE_BLOOD', 2],
    ['B+', 'RBC', 4],
  ];
  for (const [group, component, units] of stock) {
    await client.query(
      `INSERT INTO hospital_inventory
         (hospital_id, blood_group, component, quantity, available_quantity, nearest_expiry_date, status)
       VALUES ($1, $2, $3, $4, $4, CURRENT_DATE + 20, 'AVAILABLE')
       ON CONFLICT (hospital_id, blood_group, component)
       DO UPDATE SET quantity = EXCLUDED.quantity, available_quantity = EXCLUDED.available_quantity`,
      [hospitalId, group, component, units]
    );

    await client.query(
      `INSERT INTO hospital_inventory_par (hospital_id, blood_group, component, min_units)
       VALUES ($1, $2, $3, 5)
       ON CONFLICT (hospital_id, blood_group, component) DO UPDATE SET min_units = 5`,
      [hospitalId, group, component]
    );
  }

  // Individual units at the blood bank, one of them still quarantined.
  const units = [
    ['O+', 'WHOLE_BLOOD', 'AVAILABLE', 35],
    ['O+', 'WHOLE_BLOOD', 'AVAILABLE', 28],
    ['A+', 'WHOLE_BLOOD', 'AVAILABLE', 30],
    ['B+', 'RBC', 'QUARANTINED', 40],
    ['O-', 'PLASMA', 'AVAILABLE', 300],
  ];

  for (let i = 0; i < units.length; i += 1) {
    const [group, component, status, days] = units[i];
    const code = `BU-DEMO-${String(i + 1).padStart(4, '0')}`;
    await client.query(
      `INSERT INTO blood_units
         (unit_code, barcode_value, blood_bank_id, blood_group, component, volume_ml,
          collection_date, expiry_date, storage_location, status, screening)
       VALUES ($1, $2, $3, $4, $5, 450, CURRENT_DATE - 3, CURRENT_DATE + $6::int, 'Fridge A', $7, $8::jsonb)
       ON CONFLICT (unit_code) DO UPDATE SET status = EXCLUDED.status`,
      [code, `DEMOBC${i + 1}`, bankId, group, component, days, status,
        JSON.stringify({ hiv: 'NEGATIVE', hepatitisB: 'NEGATIVE', hepatitisC: 'NEGATIVE' })]
    );
  }
}

async function seedDemo() {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const hospitalOrg = await upsertOrganization(client, {
      type: 'HOSPITAL', name: 'Demo Teaching Hospital', email: `demo-hospital-org@${DOMAIN}`, registration: 'DEMO-REG-H',
    });
    const bankOrg = await upsertOrganization(client, {
      type: 'BLOOD_BANK', name: 'Demo Central Blood Bank', email: `demo-bank-org@${DOMAIN}`, registration: 'DEMO-REG-B',
    });
    const ngoOrg = await upsertOrganization(client, {
      type: 'NGO', name: 'Demo Blood Donors Society', email: `demo-ngo-org@${DOMAIN}`, registration: 'DEMO-REG-N',
    });

    const ids = {};
    for (const account of ACCOUNTS) {
      // Organization accounts do not get an organizations row; they live in
      // org_accounts, which is created after the user below.
      const orgId = {
        hospital: hospitalOrg,
        bank: bankOrg,
        ngo: ngoOrg,
      }[account.key] || null;

      ids[account.key] = await upsertUser(client, {
        email: EMAIL(account.key),
        roleId: account.roleId,
        name: account.name,
        mobile: account.mobile,
        orgId,
        bloodGroup: account.bloodGroup || null,
        lat: account.key === 'customer' ? 27.7172 : null,
        lng: account.key === 'customer' ? 85.3240 : null,
      });
    }

    const hospitalId = await upsertHospital(client, ids.hospital, hospitalOrg);
    const bankId = await upsertBloodBank(client, ids.bank, bankOrg);
    await upsertNgo(client, ids.ngo, ngoOrg);

    const account = await client.query(
      `INSERT INTO org_accounts
         (user_id, name, type, registration_number, pan, description, official_email, phone, street, status)
       VALUES ($1, 'Demo College', 'COLLEGE', 'DEMO-ORG-0001', '123456789',
               'Demo organization for the dashboard smoke suite', $2, '01-4400000', 'Baneshwor', 'UNVERIFIED')
       ON CONFLICT (official_email) DO UPDATE SET user_id = EXCLUDED.user_id
       RETURNING id`,
      [ids.org, EMAIL('org')]
    );
    const businessOrg = account.rows[0].id;

    await seedStock(client, bankId, hospitalId);

    // A few extra nearby donors so matching and broadcasts find real people.
    for (const donor of NEARBY_DONORS) {
      await upsertUser(client, {
        email: `demo-donor-${donor.mobile}@${DOMAIN}`,
        roleId: 2,
        name: donor.name,
        mobile: donor.mobile,
        bloodGroup: donor.bloodGroup,
        lat: donor.lat,
        lng: donor.lng,
      });
    }

    // One open emergency request at the demo hospital.
    const existingRequest = await client.query(
      `SELECT request_id FROM blood_requests
       WHERE hospital_id = $1 AND notes = 'demo-seed' LIMIT 1`,
      [hospitalId]
    );

    let requestId;
    if (existingRequest.rows.length) {
      requestId = existingRequest.rows[0].request_id;
    } else {
      const created = await client.query(
        `INSERT INTO blood_requests
           (patient_name, blood_group, component, units_requested, hospital_id, priority,
            contact, notes, status, created_by)
         VALUES ('Demo Patient', 'O+', 'WHOLE_BLOOD', 2, $1, 'EMERGENCY', '9800000002', 'demo-seed', 'PENDING', $2)
         RETURNING request_id`,
        [hospitalId, ids.hospital]
      );
      requestId = created.rows[0].request_id;
    }

    // A member row so the organization dashboard has something to show.
    await client.query(
      `INSERT INTO org_members (organization_id, user_id, employee_code, department, status)
       VALUES ($1, $2, 'EMP-001', 'Engineering', 'ACTIVE')
       ON CONFLICT DO NOTHING`,
      [businessOrg, ids.customer]
    );

    await client.query('COMMIT');

    console.log('Demo data ready.\n');
    console.log(`  hospitalId   ${hospitalId}`);
    console.log(`  bloodBankId  ${bankId}`);
    console.log(`  requestId    ${requestId}`);
    console.log(`  organization ${businessOrg}\n`);
    console.log('Add these to the environment before running scripts/test-dashboards.js:\n');
    for (const account of ACCOUNTS) {
      // The suite calls the blood bank role SMOKE_BLOODBANK.
      const suffix = account.key === 'bank' ? 'BLOODBANK' : account.key.toUpperCase();
      console.log(`  $env:SMOKE_${suffix}='${EMAIL(account.key)}:${PASSWORD}'`);
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function cleanupDemo() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Children first: everything below hangs off demo organizations / users.
    await client.query(
      `DELETE FROM emergency_broadcast_recipients WHERE broadcast_id IN (
         SELECT id FROM emergency_broadcasts WHERE request_id IN (
           SELECT request_id FROM blood_requests WHERE notes = 'demo-seed'))`
    );
    await client.query(
      `DELETE FROM emergency_broadcasts WHERE request_id IN (
         SELECT request_id FROM blood_requests WHERE notes = 'demo-seed')`
    );
    await client.query('DELETE FROM blood_requests WHERE notes = \'demo-seed\'');
    await client.query(
      `DELETE FROM org_members WHERE organization_id IN (
         SELECT id FROM org_accounts WHERE official_email LIKE $1)`,
      [DEMO_LIKE]
    );
    await client.query('DELETE FROM org_accounts WHERE official_email LIKE $1', [DEMO_LIKE]);
    await client.query(
      `DELETE FROM blood_units WHERE unit_code LIKE 'BU-DEMO-%'`
    );
    await client.query(
      `DELETE FROM hospital_inventory WHERE hospital_id IN (
         SELECT id FROM hospitals WHERE official_email LIKE $1)`,
      [DEMO_LIKE]
    );
    await client.query(
      `DELETE FROM hospital_inventory_par WHERE hospital_id IN (
         SELECT id FROM hospitals WHERE official_email LIKE $1)`,
      [DEMO_LIKE]
    );
    await client.query('DELETE FROM hospitals WHERE official_email LIKE $1', [DEMO_LIKE]);
    await client.query('DELETE FROM blood_banks WHERE official_email LIKE $1', [DEMO_LIKE]);
    await client.query('DELETE FROM ngos WHERE official_email LIKE $1', [DEMO_LIKE]);
    await client.query('DELETE FROM users WHERE email LIKE $1', [DEMO_LIKE]);
    await client.query('DELETE FROM organizations WHERE email LIKE $1', [DEMO_LIKE]);

    await client.query('COMMIT');
    console.log('Demo data removed.');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

(async () => {
  if (process.argv.includes('--cleanup')) await cleanupDemo();
  else await seedDemo();
  await pool.end();
})().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
