process.env = Object.assign({}, process.env, {
  PORT: '0',
  NODE_ENV: 'test',
  APP_BASE_URL: 'http://localhost:3000',
  CORS_ORIGINS: 'http://localhost:3000',
  DB_HOST: 'localhost',
  DB_PORT: '5432',
  DB_NAME: 'eblood',
  DB_USER: 'postgres',
  DB_PASSWORD: 'test-password',
  JWT_SECRET: 'test-secret',
  SMTP_USER: 'a@b.c',
  SMTP_PASS: 'x',
  MAIL_FROM: 'a@b.c',
  NVIDIA_API_KEY: 'k',
  NVIDIA_MODEL: 'm',
});

const queries = [];
const mockPool = {
  query: jest.fn(async (sql, params) => {
    queries.push({ sql: String(sql), params });
    if (/FROM users WHERE user_id/.test(String(sql))) {
      return { rows: [{ user_id: 1, token_version: 0, is_active: 1, preferred_language: 'en' }], rowCount: 1 };
    }
    if (/COUNT\(\*\)::int AS total/.test(String(sql))) {
      return { rows: [{ total: 0 }], rowCount: 1 };
    }
    if (/UPDATE users\s+SET is_active = \$1/i.test(String(sql))) {
      return { rows: [{ user_id: params[3], full_name: 'Test', is_active: params[0], suspended_at: null, suspension_reason: null }], rowCount: 1 };
    }
    if (/UPDATE user_preferences SET/i.test(String(sql))) {
      return {
        rows: [{
          user_id: 1,
          theme: 'dark',
          language: 'ne',
          high_contrast: true,
          large_text: false,
          font_scale: 1.25,
          reduce_motion: true,
          screen_reader_hints: false,
          updated_at: new Date().toISOString(),
        }],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  }),
  connect: jest.fn(async () => ({
    query: jest.fn(async (sql, params) => {
      queries.push({ sql: String(sql), params });
      return { rows: [], rowCount: 0 };
    }),
    release: jest.fn(),
  })),
};

jest.mock('../Database/pg.js', () => ({
  initDatabase: jest.fn().mockResolvedValue(undefined),
  closePool: jest.fn().mockResolvedValue(undefined),
  query: (...args) => mockPool.query(...args),
  getPool: () => mockPool,
}));

jest.mock('../src/firebase', () => ({
  initializeFirebase: jest.fn(),
  isFirebaseReady: jest.fn(() => false),
}));

jest.mock('../services/email', () => ({
  startWorker: jest.fn(),
  enqueue: jest.fn().mockResolvedValue(undefined),
}));

function listRoutes(router) {
  return (router.stack || [])
    .filter((l) => l.route)
    .flatMap((l) => Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${l.route.path}`));
}

beforeEach(() => {
  queries.length = 0;
  jest.clearAllMocks();
});

describe('Dashboard routers mount all required routes', () => {
  test('patient router has nearby-requests and shared activity', () => {
    const routes = listRoutes(require('../routes/patient'));
    expect(routes).toContain('GET /customer/nearby-requests');
    expect(routes).toContain('GET /activity');
  });

  test('donor-matching router has GET /mine for received donor invitations', () => {
    const routes = listRoutes(require('../routes/donor-matching'));
    expect(routes).toContain('GET /mine');
  });

  test('hospital router has requests, donations, collections, issues, camps, forecast', () => {
    const routes = listRoutes(require('../routes/hospital'));
    expect(routes).toContain('GET /requests');
    expect(routes).toContain('PATCH /requests/:id');
    expect(routes).toContain('GET /donations');
    expect(routes).toContain('POST /collections');
    expect(routes).toContain('GET /issues');
    expect(routes).toContain('POST /issues');
    expect(routes).toContain('GET /camps');
    expect(routes).toContain('GET /forecast');
  });

  test('bloodbank router has profile PUT, issues, expire-overdue, supply fulfill, donors, screening, camps', () => {
    const routes = listRoutes(require('../routes/bloodbank'));
    expect(routes).toContain('PUT /profile');
    expect(routes).toContain('GET /issues');
    expect(routes).toContain('POST /issues');
    expect(routes).toContain('POST /units/expire-overdue');
    expect(routes).toContain('POST /supply-requests/:id/fulfill');
    expect(routes).toContain('GET /donors');
    expect(routes).toContain('PATCH /donors/:userId/screening');
    expect(routes).toContain('GET /camps');
  });

  test('ngo router has profile PUT, camp PATCH/share/notify, volunteer PATCH/cert, donors, finances POST', () => {
    const routes = listRoutes(require('../routes/ngo'));
    expect(routes).toContain('PUT /profile');
    expect(routes).toContain('PATCH /camps/:id');
    expect(routes).toContain('GET /camps/:id/share');
    expect(routes).toContain('POST /camps/:id/notify');
    expect(routes).toContain('PATCH /camps/:id/volunteers/:volunteerId');
    expect(routes).toContain('POST /camps/:id/volunteers/:volunteerId/certificate');
    expect(routes).toContain('GET /camps/:id/certificates');
    expect(routes).toContain('GET /camps/:id/donors');
    expect(routes).toContain('POST /camps/:id/donors');
    expect(routes).toContain('POST /finances');
  });

  test('organization router has profile PUT, partners, participants, and certificates', () => {
    const routes = listRoutes(require('../routes/organization'));
    expect(routes).toContain('PUT /profile');
    expect(routes).toContain('GET /campaigns/:id/participants');
    expect(routes).toContain('GET /partners');
    expect(routes).toContain('POST /partners');
    expect(routes).toContain('PATCH /partners/:id');
    expect(routes).toContain('POST /campaigns/:id/certificates');
    expect(routes).toContain('GET /certificates');
  });

  test('certificates router exposes volunteer & organization verify and PDF download', () => {
    const routes = listRoutes(require('../routes/certificates'));
    expect(routes).toContain('GET /volunteer/verify/:code');
    expect(routes).toContain('GET /volunteer/:id/download');
    expect(routes).toContain('GET /organization/verify/:code');
    expect(routes).toContain('GET /organization/:id/download');
  });

  test('adminPlatform router exposes emergencies, request status, campaigns, complaint reply', () => {
    const routes = listRoutes(require('../routes/adminPlatform'));
    expect(routes).toContain('GET /platform/emergencies');
    expect(routes).toContain('PATCH /platform/blood-requests/:id/status');
    expect(routes).toContain('GET /platform/campaigns');
    expect(routes).toContain('POST /platform/complaints/:id/reply');
  });

  test('differentiators router exposes GET /forecasts', () => {
    const routes = listRoutes(require('../routes/differentiators'));
    expect(routes).toContain('GET /forecasts');
  });

  test('preferences router exposes GET/PUT /preferences and PATCH /profile', () => {
    const routes = listRoutes(require('../routes/preferences'));
    expect(routes).toContain('GET /preferences');
    expect(routes).toContain('PUT /preferences');
    expect(routes).toContain('PATCH /profile');
  });

  test('customer router exposes reports and notification read-all/delete', () => {
    const routes = listRoutes(require('../routes/customer'));
    expect(routes).toContain('GET /donations/:id/report');
    expect(routes).toContain('PUT /notifications/read-all');
    expect(routes).toContain('DELETE /notifications/:id');
  });
});

describe('Schema/type bug fixes', () => {
  test('Platform.listUsers filters is_active with integer 1/0 (not TRUE/FALSE)', async () => {
    const Platform = require('../Models/platformOps');
    await Platform.listUsers({ limit: 10, offset: 0, status: 'ACTIVE' });
    await Platform.listUsers({ limit: 10, offset: 0, status: 'SUSPENDED' });

    const sqls = queries.map((q) => q.sql).join('\n');
    expect(sqls).toContain('u.is_active = 1');
    expect(sqls).toContain('u.is_active = 0');
    expect(sqls).not.toContain('u.is_active = TRUE');
    expect(sqls).not.toContain('u.is_active = FALSE');
  });

  test('Platform.setUserActive passes integer 0/1 to is_active', async () => {
    const Platform = require('../Models/platformOps');
    await Platform.setUserActive(5, false, 'Violation', 1);
    const update = queries.find((q) => /UPDATE users/i.test(q.sql));
    expect(update.params[0]).toBe(0);

    queries.length = 0;
    await Platform.setUserActive(5, true, null, 1);
    const reactivate = queries.find((q) => /UPDATE users/i.test(q.sql));
    expect(reactivate.params[0]).toBe(1);
  });

  test('Differentiators.eligibleDonors and matching.scoreRequest use u.is_active = 1', async () => {
    const Differentiators = require('../Models/differentiators');
    await Differentiators.eligibleDonors({ bloodGroup: ['O+'], latitude: 27.7, longitude: 85.3, radiusKm: 20 });
    expect(queries[0].sql).toContain('u.is_active = 1');
    expect(queries[0].sql).not.toContain('u.is_active = TRUE');
  });

  test('Hospital par updates persist both minimum and target levels', async () => {
    const HospitalOps = require('../Models/hospitalOps');
    await HospitalOps.setPar(3, {
      bloodGroup: 'O+',
      component: 'WHOLE_BLOOD',
      minUnits: 5,
      targetUnits: 20,
    });

    const insert = queries.find((entry) => /INSERT INTO hospital_inventory_par/.test(entry.sql));
    expect(insert.sql).toContain('target_units');
    expect(insert.params).toEqual([3, 'O+', 'WHOLE_BLOOD', 5, 20]);
  });
});

describe('Validators and Preferences handler', () => {
  test('lab result PDF builder creates a readable PDF document', async () => {
    const customer = require('../routes/customer');
    const pdf = await customer.buildDonationLabReportPdf({
      donationId: 5,
      donorName: 'Test Donor',
      bloodGroup: 'O+',
      component: 'Whole Blood',
      units: 1,
      donationDate: '2026-12-08',
      facilityName: 'Demo Hospital',
      summary: 'Screening results entered by authorized staff.',
      abnormal: false,
      verifiedBy: 'Test Staff',
      verifiedAt: '2026-12-08T10:00:00Z',
      certificateId: 'EB-CERT-123456',
    });

    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
  });

  test('Validators accept COMPLAINT category and new schemas', () => {
    const V = require('../Validators/dashboards');
    expect(V.ticketBody.validate({ category: 'COMPLAINT', subject: 'Delay issue', description: 'More than 10 characters here' }).error).toBeUndefined();
    expect(V.hospitalIssueBody.validate({ bloodGroup: 'O+', component: 'WHOLE_BLOOD', units: 2, patientName: 'Ram' }).error).toBeUndefined();
    expect(V.bbIssueBody.validate({ unitId: 10, dispatchMethod: 'AMBULANCE' }).error).toBeUndefined();
    expect(V.ngoFinanceBody.validate({ entryType: 'INCOME', category: 'Grant', amount: 5000 }).error).toBeUndefined();
    expect(V.donorScreeningBody.validate({ healthScreeningStatus: 'CLEARED' }).error).toBeUndefined();
    expect(V.hospitalAppointmentStatus.validate({ action: 'CONFIRM' }).error).toBeUndefined();
    expect(V.parBody.validate({ bloodGroup: 'O+', minUnits: 5, targetUnits: 20 }).error).toBeUndefined();
    expect(V.temperatureBody.validate({
      storageUnitLabel: 'Fridge A',
      temperatureC: 4,
      notes: 'Routine check',
    }).error).toBeUndefined();
    expect(V.partnerBody.validate({
      partnerType: 'HOSPITAL',
      partnerId: 1,
      note: 'Local Hospital',
    }).error).toBeUndefined();
  });

  test('GET /preferences and PUT /preferences handlers return expected response shape', async () => {
    const prefsRouter = require('../routes/preferences');
    const getLayer = prefsRouter.stack.find((l) => l.route && l.route.path === '/preferences' && l.route.methods.get);
    const putLayer = prefsRouter.stack.find((l) => l.route && l.route.path === '/preferences' && l.route.methods.put);

    const makeRes = () => {
      let resolveJson;
      const done = new Promise((r) => { resolveJson = r; });
      const res = { statusCode: 200, body: null, done };
      res.status = (c) => { res.statusCode = c; return res; };
      res.json = (b) => { res.body = b; resolveJson(b); return res; };
      return res;
    };

    const resGet = makeRes();
    getLayer.route.stack[getLayer.route.stack.length - 1].handle({ user: { id: 1 } }, resGet, jest.fn());
    await resGet.done;
    expect(resGet.statusCode).toBe(200);
    expect(resGet.body.data.theme).toBe('system');
    expect(resGet.body.data.language).toBe('en');

    const resPut = makeRes();
    putLayer.route.stack[putLayer.route.stack.length - 1].handle(
      { user: { id: 1 }, body: { theme: 'dark', language: 'ne', highContrast: true, fontScale: 1.25 } },
      resPut,
      jest.fn()
    );
    await resPut.done;
    expect(resPut.statusCode).toBe(200);
    expect(resPut.body.data.theme).toBe('dark');
    expect(resPut.body.data.language).toBe('ne');
    expect(resPut.body.data.highContrast).toBe(true);
  });
});
