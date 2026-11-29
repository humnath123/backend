/**
 * End-to-end check of the persistent AI chat history.
 *
 * Flow: register -> send message -> message stored -> NVIDIA answers ->
 * answer stored -> reload history -> paginate -> rename -> ownership blocked
 * -> delete (cascade) -> clear all.
 *
 * Run against a running server:  npm run test:ai
 * Override the target with API_BASE_URL (default http://localhost:3001).
 *
 * Creates two throwaway customers and removes them again at the end.
 */
require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false },
});

const BASE = process.env.API_BASE_URL || `http://localhost:${process.env.PORT || 3001}`;
const R = Math.floor(Math.random() * 1e9);

let passed = 0;
let failed = 0;

function check(name, ok, detail) {
  if (ok) {
    passed++;
    console.log('PASS', name);
  } else {
    failed++;
    console.error('FAIL', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 400));
  }
}

async function call(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(BASE + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  let json;
  try { json = await r.json(); } catch { json = null; }
  return { status: r.status, json };
}

async function newCustomer(tag) {
  const email = `${tag}${R}@eblood.test`;
  // users.mobile is unique, so every throwaway customer needs its own number.
  const phone = '98' + String(Math.floor(10000000 + Math.random() * 89999999));

  const reg = await call('POST', '/api/auth/register-customer', {
    fullName: 'AI Test ' + tag,
    email,
    password: 'password123',
    phone,
    dateOfBirth: '1998-04-12',
    gender: 'MALE',
    bloodGroup: 'O+',
    district: 'Bhaktapur',
    address: 'Test street',
  });

  const login = await call('POST', '/api/auth/login', { email, password: 'password123' });
  const loginData = (login.json && login.json.data) || {};
  return {
    email,
    // The login route returns accessToken; data.token was the older field name.
    token: loginData.accessToken || loginData.token || null,
    userId: loginData.user ? loginData.user.userId : null,
    registerStatus: reg.status,
    loginStatus: login.status,
  };
}

(async () => {
  console.log('Testing against', BASE);

  const owner = await newCustomer('aiowner');
  const other = await newCustomer('aiother');
  check('test customer can log in', !!owner.token, { registerStatus: owner.registerStatus, loginStatus: owner.loginStatus });
  check('second customer can log in', !!other.token, { registerStatus: other.registerStatus, loginStatus: other.loginStatus });
  if (!owner.token || !other.token) throw new Error('login failed, cannot continue');

  // --- validation and auth guards -------------------------------------------
  const noToken = await call('POST', '/api/ai/chat', { message: 'hi' });
  check('chat without token -> 401', noToken.status === 401, noToken);

  const emptyList = await call('GET', '/api/ai/conversations', null, owner.token);
  check('new customer has no conversations', emptyList.status === 200 && emptyList.json.data.conversations.length === 0, emptyList);

  const emptyMessage = await call('POST', '/api/ai/chat', { message: '   ' }, owner.token);
  check('empty message -> 400', emptyMessage.status === 400, emptyMessage);

  const badId = await call('GET', '/api/ai/conversations/not-a-number', null, owner.token);
  check('invalid conversation id -> 400', badId.status === 400, badId);

  const badPage = await call('GET', '/api/ai/conversations/1?limit=0', null, owner.token);
  check('invalid pagination -> 400', badPage.status === 400, badPage);

  const emptyConversation = await call('POST', '/api/ai/conversations', {}, owner.token);
  check('create conversation -> 201 with fallback title', emptyConversation.status === 201 && emptyConversation.json.data.conversation.title === 'New conversation', emptyConversation);
  const emptyConversationId = emptyConversation.json.data.conversation.conversationId;

  const retryNothing = await call('POST', '/api/ai/chat', { conversationId: emptyConversationId, retry: true }, owner.token);
  check('retry with nothing to retry -> 400', retryNothing.status === 400, retryNothing);

  // --- first turn: message saved, AI answered, answer saved -----------------
  const firstMessage = 'Can I donate blood a week after having a fever?';
  const turn1 = await call('POST', '/api/ai/chat', { message: firstMessage, language: 'English' }, owner.token);
  check('first turn -> 200', turn1.status === 200, turn1);

  const data1 = turn1.json && turn1.json.data ? turn1.json.data : {};
  const conversationId = data1.conversationId;
  check('first turn returns a conversationId', Number.isInteger(conversationId), data1);
  check('first turn returns the saved user message', !!data1.userMessage && data1.userMessage.sender === 'USER' && data1.userMessage.content === firstMessage, data1.userMessage);
  check('first turn stores a successful AI answer', !!data1.assistantMessage && data1.assistantMessage.sender === 'AI' && data1.assistantMessage.status === 'SUCCESS' && data1.assistantMessage.content.length > 0, data1.assistantMessage);
  check('AI answer records the model name', !!data1.assistantMessage && !!data1.assistantMessage.modelName, data1.assistantMessage);
  check('conversation title derived from first message', typeof data1.title === 'string' && data1.title.toLowerCase().startsWith('can i donate'), data1.title);

  // --- second turn keeps the same conversation ------------------------------
  const turn2 = await call('POST', '/api/ai/chat', {
    conversationId,
    message: 'What should I eat before donating?',
  }, owner.token);
  check('follow-up -> 200 in the same conversation', turn2.status === 200 && turn2.json.data.conversationId === conversationId, turn2.status === 200 ? turn2.json.data.conversationId : turn2);

  // --- reload: history survives like a fresh app start ----------------------
  const list = await call('GET', '/api/ai/conversations', null, owner.token);
  const listed = (list.json && list.json.data ? list.json.data.conversations : []).find((c) => c.conversationId === conversationId);
  check('conversation appears in history', !!listed, list.json && list.json.data);
  check('history shows a last message preview', !!listed && !!listed.lastMessage && !!listed.lastMessage.content, listed && listed.lastMessage);
  check('history shows 4 stored messages', !!listed && listed.messageCount === 4, listed && listed.messageCount);
  check('conversations sorted by latest activity', !!list.json && list.json.data.conversations[0] && list.json.data.conversations[0].conversationId === conversationId, list.json && list.json.data.conversations.map((c) => c.conversationId));

  const detail = await call('GET', `/api/ai/conversations/${conversationId}?limit=10`, null, owner.token);
  const storedMessages = detail.json && detail.json.data ? detail.json.data.messages : [];
  check('conversation detail -> 200', detail.status === 200, detail);
  check('all four messages returned in chronological order', storedMessages.length === 4 && storedMessages[0].sender === 'USER' && storedMessages[3].sender === 'AI', storedMessages.map((m) => m.sender));
  check('messages carry sender, content, timestamp and status', storedMessages.every((m) => m.sender && typeof m.content === 'string' && m.createdAt && m.status), storedMessages[0]);
  check('first stored message matches what was sent', storedMessages[0] && storedMessages[0].content === firstMessage, storedMessages[0]);

  // --- pagination -----------------------------------------------------------
  const page1 = await call('GET', `/api/ai/conversations/${conversationId}?limit=2`, null, owner.token);
  const page1Messages = page1.json.data.messages;
  check('page of 2 returns 2 newest messages oldest-first', page1Messages.length === 2 && page1Messages[1].sender === 'AI', page1Messages.map((m) => m.sender));
  check('page reports hasMore', page1.json.data.pagination.hasMore === true, page1.json.data.pagination);

  const page2 = await call('GET', `/api/ai/conversations/${conversationId}?limit=2&before=${page1Messages[0].messageId}`, null, owner.token);
  check('older page returns the remaining messages', page2.json.data.messages.length === 2 && page2.json.data.pagination.hasMore === false, page2.json.data.pagination);

  // --- ownership ------------------------------------------------------------
  const foreignRead = await call('GET', `/api/ai/conversations/${conversationId}`, null, other.token);
  check('other customer cannot read the conversation -> 403', foreignRead.status === 403, foreignRead);

  const foreignPatch = await call('PATCH', `/api/ai/conversations/${conversationId}`, { title: 'hijacked' }, other.token);
  check('other customer cannot rename the conversation -> 403', foreignPatch.status === 403, foreignPatch);

  const foreignDelete = await call('DELETE', `/api/ai/conversations/${conversationId}`, null, other.token);
  check('other customer cannot delete the conversation -> 403', foreignDelete.status === 403, foreignDelete);

  const foreignList = await call('GET', '/api/ai/conversations', null, other.token);
  check('other customer sees none of it', foreignList.json.data.conversations.length === 0, foreignList.json.data);

  // --- rename ---------------------------------------------------------------
  const renamed = await call('PATCH', `/api/ai/conversations/${conversationId}`, { title: 'Fever and donation timing' }, owner.token);
  check('owner can rename the conversation', renamed.status === 200 && renamed.json.data.conversation.title === 'Fever and donation timing', renamed);
  check('rename keeps the stored messages', (await call('GET', `/api/ai/conversations/${conversationId}`, null, owner.token)).json.data.messages.length === 4);

  // --- database sanity ------------------------------------------------------
  const rowCounts = await pool.query(
    `SELECT
       (SELECT COUNT(*)::int FROM ai_messages WHERE conversation_id = $1) AS messages,
       (SELECT COUNT(*)::int FROM ai_conversations WHERE conversation_id = $1 AND user_id = $2) AS owned`,
    [conversationId, owner.userId]
  );
  check('messages persisted in the database', rowCounts.rows[0].messages === 4, rowCounts.rows[0]);
  check('conversation is owned by the JWT user', rowCounts.rows[0].owned === 1, rowCounts.rows[0]);

  // --- delete one conversation cascades ------------------------------------
  const deleted = await call('DELETE', `/api/ai/conversations/${conversationId}`, null, owner.token);
  check('owner can delete the conversation', deleted.status === 200 && deleted.json.data.deleted === true, deleted);

  const gone = await call('GET', `/api/ai/conversations/${conversationId}`, null, owner.token);
  check('deleted conversation -> 404', gone.status === 404, gone);

  const orphanMessages = await pool.query('SELECT COUNT(*)::int AS total FROM ai_messages WHERE conversation_id = $1', [conversationId]);
  check('deleting a conversation removed its messages', orphanMessages.rows[0].total === 0, orphanMessages.rows[0]);

  // --- clear all history ----------------------------------------------------
  await call('POST', '/api/ai/chat', { message: 'How long between donations?' }, owner.token);
  await call('POST', '/api/ai/chat', { message: 'Which blood group can donate to whom?' }, owner.token);

  const cleared = await call('DELETE', '/api/ai/conversations', null, owner.token);
  check('clear history -> 200 with counts', cleared.status === 200 && cleared.json.data.deletedConversations >= 2, cleared);

  const afterClear = await call('GET', '/api/ai/conversations', null, owner.token);
  check('history empty after clear', afterClear.json.data.conversations.length === 0, afterClear.json.data);

  // --- cleanup --------------------------------------------------------------
  await pool.query('DELETE FROM users WHERE email = ANY($1)', [[owner.email, other.email]]).catch(() => {});
  await pool.end();

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed === 0 ? 0 : 1;
})().catch(async (e) => {
  console.error('ERR', e.message);
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = 1;
  await pool.end().catch(() => {});
});
