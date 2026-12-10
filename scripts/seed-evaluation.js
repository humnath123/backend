/**
 * Evaluation seed data for e-Blood backend.
 *
 * Creates test accounts with known passwords, sample donors, blood requests,
 * inventory units, and notifications. Safe to re-run.
 *
 *   node scripts/seed-evaluation.js            # create / refresh
 *   node scripts/seed-evaluation.js --cleanup  # remove all demo rows
 */

require('dotenv').config();

const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false },
});

const DOMAIN = 'eval.test';
const PASSWORD = 'Eval@12345';
const EMAIL = (role) => `eval-${role}@${DOMAIN}`;

const DEMO_LIKE = `eval-%@${DOMAIN}`;

const ACCOUNTS = [
  { key: 'donor', roleId: 2, name: 'Eval Donor', mobile: '9801000001', bloodGroup: 'O+' },
  { key: 'patient', roleId: 2, name: 'Eval Patient', mobile: '9801000002', bloodGroup: 'A+' },
  { key: 'hospital', roleId: 3, name: 'Eval Hospital Admin', mobile: '9801000003' },
  { key: 'bank', roleId: 5, name: 'Eval Blood Bank Admin', mobile: '9801000004' },
  { key: 'ngo', roleId: 4, name: 'Eval NGO Admin', mobile: '9801000005' },
];

const EXTRA_DONORS = [
  { name: 'Eval Donor B', mobile: '9801000011', bloodGroup: 'O+', lat: 27.7090, lng: 85.3200 },
  { name: 'Eval Donor C', mobile: '9801000012', bloodGroup: 'O-', lat: 27.7250, lng: 85.3350 },
  { name: 'Eval Donor D', mobile: '9801000013', bloodGroup: 'A+', lat: 27.7000, lng: 85.3100 },
  { name: 'Eval Donor E', mobile: '9801000014', bloodGroup: 'B+', lat: 27.7150, lng: 85.3280 },
  { name: 'Eval Donor F', mobile: '9801000015', bloodGroup: 'AB+', lat: 27.7200, lng: 85.3300 },
  { name: 'Eval Donor G', mobile: '9801000016', bloodGroup: 'A-', lat: 27.7050, lng: 85.3180 },
  { name: 'Eval Donor H', mobile: '9801000017', bloodGroup: 'B-', lat: 27.7280, lng: 85.3320 },
  { name: 'Eval Donor I', mobile: '9801000018', bloodGroup: 'AB-', lat: 27.7120, lng: 85.3250 },
  { name: 'Eval Donor J', mobile: '9801000019', bloodGroup: 'O+', lat: 27.7180, lng: 85.3260 },
];

const ORG_STATUS = {
  HOSPITAL: 'APPROVED',
  BLOOD_BANK: 'APPROVED',
  NGO: 'VERIFIED',
};

function hashPassword() {
  return bcrypt.hashSync(PASSWORD, 10);
}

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
     VALUES ($1, $2, 'Eval Teaching Hospital', 'Teaching', 'EVAL-HOSP-0001', 'MoHP',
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
     VALUES ($1, $2, 'Eval Central Blood Bank', 'Red Cross', 'EVAL-BANK-0001', 'Nepal Red Cross',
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
     VALUES ($1, $2, 'Eval Blood Donors Society', 'EVAL-DAO-0001', $3, '01-4300000',
             'Lazimpat', 27, 'VERIFIED', 'Eval NGO for evaluation seed')
     ON CONFLICT (official_email) DO UPDATE
       SET user_id = EXCLUDED.user_id, org_id = EXCLUDED.org_id, status = 'VERIFIED'
     RETURNING id`,
    [userId, orgId, EMAIL('ngo')]
  );
  return r.rows[0].id;
}

async function seedStock(client, bankId, hospitalId) {
  // Hospital inventory with par levels
  const stock = [
    ['O+', 'WHOLE_BLOOD', 6],
    ['A+', 'WHOLE_BLOOD', 2],
    ['B+', 'RBC', 4],
    ['O-', 'WHOLE_BLOOD', 1],
    ['AB+', 'PLASMA', 3],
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

  // Blood bank units with mixed statuses
  const units = [
    ['O+', 'WHOLE_BLOOD', 'AVAILABLE', 35],
    ['O+', 'WHOLE_BLOOD', 'AVAILABLE', 28],
    ['A+', 'WHOLE_BLOOD', 'AVAILABLE', 30],
    ['B+', 'RBC', 'QUARANTINED', 40],
    ['O-', 'PLASMA', 'AVAILABLE', 300],
    ['AB+', 'PLATELETS', 'AVAILABLE', 5],
    ['A-', 'RBC', 'EXPIRED', 10],
    ['B-', 'WHOLE_BLOOD', 'AVAILABLE', 15],
  ];

  for (let i = 0; i < units.length; i += 1) {
    const [group, component, status, days] = units[i];
    const code = `BU-EVAL-${String(i + 1).padStart(4, '0')}`;
    await client.query(
      `INSERT INTO blood_units
         (unit_code, barcode_value, blood_bank_id, blood_group, component, volume_ml,
          collection_date, expiry_date, storage_location, status, screening)
       VALUES ($1, $2, $3, $4, $5, 450, CURRENT_DATE - 3, CURRENT_DATE + $6::int, 'Fridge A', $7, $8::jsonb)
       ON CONFLICT (unit_code) DO UPDATE SET status = EXCLUDED.status`,
      [code, `EVALBC${i + 1}`, bankId, group, component, days, status,
        JSON.stringify({ hiv: 'NEGATIVE', hepatitisB: 'NEGATIVE', hepatitisC: 'NEGATIVE' })]
    );
  }
}

async function seedBloodRequests(client, hospitalId, donorIds, patientId) {
  const statuses = ['PENDING', 'ACCEPTED', 'FULFILLED', 'REJECTED', 'CANCELLED'];
  const priorities = ['NORMAL', 'URGENT', 'EMERGENCY'];
  const components = ['WHOLE_BLOOD', 'RBC', 'PLASMA', 'PLATELETS'];
  const bloodGroups = ['O+', 'A+', 'B+', 'AB+', 'O-'];

  for (let i = 0; i < 5; i += 1) {
    const status = statuses[i % statuses.length];
    const priority = priorities[i % priorities.length];
    const component = components[i % components.length];
    const bloodGroup = bloodGroups[i % bloodGroups.length];
    const units = (i % 3) + 1;
    const donorId = donorIds[i % donorIds.length];

    await client.query(
      `INSERT INTO blood_requests
         (patient_name, blood_group, component, units_requested, hospital_id, priority,
          contact, notes, status, created_by, donor_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT DO NOTHING`,
      [
        `Eval Patient ${i + 1}`,
        bloodGroup,
        component,
        units,
        hospitalId,
        priority,
        '9801000000',
        'eval-seed',
        status,
        donorId,
        patientId,
      ]
    );
  }
}

async function seedNotifications(client, userIds) {
  const types = ['INFO', 'ALERT', 'REQUEST', 'APPOINTMENT'];
  const messages = [
    'Your blood donation appointment is confirmed.',
    'New blood request matching your blood type.',
    'Your donation has been verified.',
    'Reminder: You are eligible to donate again.',
    'Blood bank inventory running low for your type.',
  ];

  for (const userId of userIds) {
    for (let i = 0; i < 3; i += 1) {
      await client.query(
        `INSERT INTO notifications (user_id, type, title, message, is_read, created_at)
         VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP - INTERVAL '${i} days')
         ON CONFLICT DO NOTHING`,
        [userId, types[i % types.length], `Eval Notification ${i + 1}`, messages[i % messages.length], i === 0]
      );
    }
  }
}

async function seedEvaluation() {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const hospitalOrg = await upsertOrganization(client, {
      type: 'HOSPITAL', name: 'Eval Teaching Hospital', email: `eval-hospital-org@${DOMAIN}`, registration: 'EVAL-REG-H',
    });
    const bankOrg = await upsertOrganization(client, {
      type: 'BLOOD_BANK', name: 'Eval Central Blood Bank', email: `eval-bank-org@${DOMAIN}`, registration: 'EVAL-REG-B',
    });
    const ngoOrg = await upsertOrganization(client, {
      type: 'NGO', name: 'Eval Blood Donors Society', email: `eval-ngo-org@${DOMAIN}`, registration: 'EVAL-REG-N',
    });

    const ids = {};
    for (const account of ACCOUNTS) {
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
        lat: account.key === 'donor' ? 27.7172 : null,
        lng: account.key === 'donor' ? 85.3240 : null,
      });
    }

    const hospitalId = await upsertHospital(client, ids.hospital, hospitalOrg);
    const bankId = await upsertBloodBank(client, ids.bank, bankOrg);
    await upsertNgo(client, ids.ngo, ngoOrg);

    await seedStock(client, bankId, hospitalId);

    // Extra donors
    for (const donor of EXTRA_DONORS) {
      await upsertUser(client, {
        email: `eval-donor-${donor.mobile}@${DOMAIN}`,
        roleId: 2,
        name: donor.name,
        mobile: donor.mobile,
        bloodGroup: donor.bloodGroup,
        lat: donor.lat,
        lng: donor.lng,
      });
    }

    // Blood requests
    await seedBloodRequests(client, hospitalId, [ids.donor, ids.hospital], ids.patient);

    // Notifications for all created users
    const allUserIds = Object.values(ids);
    await seedNotifications(client, allUserIds);

    await client.query('COMMIT');

    console.log('Evaluation seed data ready.\n');
    console.log('Test accounts (all password: Eval@12345):');
    for (const account of ACCOUNTS) {
      console.log(`  ${account.key}: ${EMAIL(account.key)}`);
    }
    console.log('\nExtra donors created:', EXTRA_DONORS.length);
    console.log('Blood requests created: 5 (mixed statuses)');
    console.log('Inventory units created: mixed statuses');
    console.log('Notifications created: 3 per account');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function cleanupEvaluation() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query('DELETE FROM notifications WHERE user_id IN (SELECT user_id FROM users WHERE email LIKE $1)', [DEMO_LIKE]);
    await client.query('DELETE FROM blood_requests WHERE notes = \'eval-seed\'');
    await client.query('DELETE FROM blood_units WHERE unit_code LIKE \'BU-EVAL-%\'');
    await client.query('DELETE FROM hospital_inventory WHERE hospital_id IN (SELECT id FROM hospitals WHERE official_email LIKE $1)', [DEMO_LIKE]);
    await client.query('DELETE FROM hospital_inventory_par WHERE hospital_id IN (SELECT id FROM hospitals WHERE official_email LIKE $1)', [DEMO_LIKE]);
    await client.query('DELETE FROM hospitals WHERE official_email LIKE $1', [DEMO_LIKE]);
    await client.query('DELETE FROM blood_banks WHERE official_email LIKE $1', [DEMO_LIKE]);
    await client.query('DELETE FROM ngos WHERE official_email LIKE $1', [DEMO_LIKE]);
    await client.query('DELETE FROM users WHERE email LIKE $1', [DEMO_LIKE]);
    await client.query('DELETE FROM organizations WHERE email LIKE $1', [DEMO_LIKE]);

    await client.query('COMMIT');
    console.log('Evaluation seed data removed.');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

(async () => {
  if (process.argv.includes('--cleanup')) await cleanupEvaluation();
  else await seedEvaluation();
  await pool.end();
})().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});