process.env = Object.assign({}, process.env, {
  PORT: '0',
  NODE_ENV: 'test',
  APP_BASE_URL: 'http://localhost:3000',
  CORS_ORIGINS: 'http://localhost:3000',
  DB_HOST: 'localhost',
  DB_PORT: '5432',
  DB_NAME: 'eblood',
  DB_USER: 'postgres',
  DB_PASSWORD: '',
  JWT_SECRET: 'test-secret',
  SMTP_USER: 'a@b.c',
  SMTP_PASS: 'x',
  MAIL_FROM: 'a@b.c',
  NVIDIA_API_KEY: 'k',
  NVIDIA_MODEL: 'm'
});

jest.mock('../Database/pg.js', () => ({
  initDatabase: jest.fn().mockResolvedValue(undefined),
  closePool: jest.fn().mockResolvedValue(undefined),
  getPool: jest.fn(() => ({
    query: jest.fn().mockResolvedValue({ rows: [{ healthy: new Date().toISOString() }] })
  }))
}));

const request = require('supertest');
const app = require('../src/index.js');

afterAll(() => {
  process.removeAllListeners('SIGTERM');
  process.removeAllListeners('SIGINT');
});

test('GET /health returns 200', async () => {
  const res = await request(app).get('/health');
  expect(res.status).toBe(200);
});

test('inventory requires auth', async () => {
  const res = await request(app).get('/api/inventory/groups');
  expect(res.status).toBe(401);
});

test('unknown route returns 404', async () => {
  const res = await request(app).get('/nope');
  expect(res.status).toBe(404);
});