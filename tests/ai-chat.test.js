process.env = Object.assign({}, process.env, {
  PORT: '0',
  NODE_ENV: 'test',
  APP_BASE_URL: 'http://localhost:3000',
  CORS_ORIGINS: 'http://localhost:3000',
  DB_HOST: 'localhost',
  DB_PORT: '5432',
  DB_NAME: 'eblood',
  DB_USER: 'postgres',
  DB_PASSWORD: 'unused-in-tests',
  JWT_SECRET: 'test-secret',
  SMTP_USER: 'a@b.c',
  SMTP_PASS: 'x',
  MAIL_FROM: 'a@b.c',
  NVIDIA_API_KEY: 'k',
  NVIDIA_MODEL: 'm',
});

// firebase-admin ships ESM-only dependencies that Jest cannot parse, and these
// tests never touch Firebase, so the module is stubbed out.
jest.mock('../src/firebase', () => ({
  initializeFirebase: jest.fn(),
}));

// The email queue worker runs on setInterval at startup and would keep Jest
// alive after the tests finish.
jest.mock('../services/email', () => ({
  startWorker: jest.fn(),
  enqueue: jest.fn().mockResolvedValue(undefined),
}));

// The pool is mocked: these tests cover routing, JWT enforcement and request
// validation, not the SQL itself (scripts/test-ai-chat.js does that live).
jest.mock('../Database/pg.js', () => ({
  initDatabase: jest.fn().mockResolvedValue(undefined),
  closePool: jest.fn().mockResolvedValue(undefined),
  query: jest.fn(async (sql) => {
    if (/COUNT\(\*\)::int AS total/.test(String(sql))) {
      return { rows: [{ total: 0 }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  }),
  getPool: jest.fn(() => ({
    query: jest.fn(async (sql) => {
      if (/FROM users WHERE user_id/.test(String(sql))) {
        return { rows: [{ token_version: 0, is_active: 1 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }),
  })),
  getConnection: jest.fn(),
  releaseConnection: jest.fn().mockResolvedValue(undefined),
}));

const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../src/index.js');

const token = jwt.sign({ id: 7, roleId: 2, type: 'access', tv: 0 }, 'test-secret');

afterAll(() => {
  process.removeAllListeners('SIGTERM');
  process.removeAllListeners('SIGINT');
});

describe('AI chat history - authentication', () => {
  test('chat with a message requires a token', async () => {
    const res = await request(app).post('/api/ai/chat').send({ message: 'hello' });
    expect(res.status).toBe(401);
    expect(res.body.status).toBe('error');
  });

  test('starting from an existing conversation requires a token', async () => {
    const res = await request(app).post('/api/ai/chat').send({ conversationId: 3, message: 'hello' });
    expect(res.status).toBe(401);
  });

  test('listing conversations requires a token', async () => {
    const res = await request(app).get('/api/ai/conversations');
    expect(res.status).toBe(401);
  });

  test('reading a conversation requires a token', async () => {
    const res = await request(app).get('/api/ai/conversations/1');
    expect(res.status).toBe(401);
  });

  test('clearing history requires a token', async () => {
    const res = await request(app).delete('/api/ai/conversations');
    expect(res.status).toBe(401);
  });
});

describe('AI chat history - validation', () => {
  test('legacy chat without question or messages is rejected', async () => {
    const res = await request(app).post('/api/ai/chat').send({});
    expect(res.status).toBe(400);
  });

  test('empty message is rejected once authenticated', async () => {
    const res = await request(app)
      .post('/api/ai/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ message: '   ' });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Message cannot be empty.');
  });

  test('over-long message is rejected by the schema', async () => {
    const res = await request(app)
      .post('/api/ai/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ message: 'x'.repeat(2001) });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toBeDefined();
  });

  test('non numeric conversation id is rejected', async () => {
    const res = await request(app)
      .get('/api/ai/conversations/abc')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
  });

  test('bad pagination values are rejected', async () => {
    const res = await request(app)
      .get('/api/ai/conversations/5?limit=500')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
  });

  test('patch without title or isArchived is rejected', async () => {
    const res = await request(app)
      .patch('/api/ai/conversations/5')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(res.status).toBe(400);
  });
});

describe('AI chat history - happy path shape', () => {
  test('a new customer gets an empty conversation list', async () => {
    const res = await request(app)
      .get('/api/ai/conversations')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data.conversations)).toBe(true);
    expect(res.body.data.conversations).toHaveLength(0);
    expect(res.body.data.pagination.total).toBe(0);
  });
});
