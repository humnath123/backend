const { query } = require('../Database/pg.js');

/**
 * AI message repository.
 *
 * Messages belong to a conversation; ownership is enforced one level up in
 * services/aiChat.js by verifying the conversation belongs to the JWT user
 * before any of these functions run.
 */

const TABLE = 'ai_messages';
const COLUMNS = 'message_id, conversation_id, sender, message_content, message_status, model_name, created_at';

/**
 * Pick the query runner for a statement.
 * @param {import('pg').PoolClient|null} client
 */
function runner(client) {
  return client || { query };
}

/**
 * Store a message.
 *
 * @param {Object} data
 * @param {number} data.conversationId
 * @param {'USER'|'AI'} data.sender
 * @param {string} data.content
 * @param {'SUCCESS'|'FAILED'} [data.status]
 * @param {string|null} [data.modelName]
 * @param {import('pg').PoolClient|null} [client]
 * @returns {Promise<Object>} Inserted row
 */
async function create({ conversationId, sender, content = '', status = 'SUCCESS', modelName = null }, client = null) {
  const result = await runner(client).query(
    `INSERT INTO ${TABLE} (conversation_id, sender, message_content, message_status, model_name, created_at)
     VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)
     RETURNING ${COLUMNS}`,
    [conversationId, sender, content, status, modelName]
  );
  return result.rows[0];
}

/**
 * Return one page of a conversation's messages in chronological order.
 *
 * Paging is backwards from the newest message: `before` is the message_id the
 * caller already has (exclusive). The returned page is ordered oldest first so
 * the client can append it directly to a chat list.
 *
 * @param {number} conversationId
 * @param {{ limit: number, before: number|null }} options
 * @returns {Promise<{ messages: Array<Object>, hasMore: boolean }>}
 */
async function listForConversation(conversationId, { limit = 50, before = null } = {}) {
  const result = await query(
    `SELECT * FROM (
       SELECT ${COLUMNS}
       FROM ${TABLE}
       WHERE conversation_id = $1
         AND ($2::integer IS NULL OR message_id < $2)
       ORDER BY message_id DESC
       LIMIT $3
     ) page
     ORDER BY message_id ASC`,
    [conversationId, before, limit + 1]
  );

  const rows = result.rows;
  const hasMore = rows.length > limit;
  if (hasMore) rows.shift();

  return { messages: rows, hasMore };
}

/**
 * Total stored messages in a conversation (includes failure markers).
 * @param {number} conversationId
 * @returns {Promise<number>}
 */
async function countForConversation(conversationId) {
  const result = await query(
    `SELECT COUNT(*)::int AS total FROM ${TABLE} WHERE conversation_id = $1`,
    [conversationId]
  );
  return result.rows[0].total;
}

/**
 * Latest messages of a conversation, newest first.
 * Used to detect retries and to avoid duplicating an unanswered question.
 *
 * @param {number} conversationId
 * @param {number} count
 * @param {import('pg').PoolClient|null} [client]
 * @returns {Promise<Array<Object>>} newest first
 */
async function latestMessages(conversationId, count = 2, client = null) {
  const result = await runner(client).query(
    `SELECT ${COLUMNS} FROM ${TABLE}
     WHERE conversation_id = $1
     ORDER BY message_id DESC
     LIMIT $2`,
    [conversationId, count]
  );
  return result.rows;
}

/**
 * Most recent successful messages for the AI context window, oldest first.
 * Failure markers and empty rows are never sent to the model.
 *
 * @param {number} conversationId
 * @param {number} limit Maximum number of messages to consider
 * @returns {Promise<Array<Object>>} chronological
 */
async function recentForContext(conversationId, limit = 20) {
  const result = await query(
    `SELECT sender, message_content FROM (
       SELECT message_id, sender, message_content
       FROM ${TABLE}
       WHERE conversation_id = $1
         AND message_status = 'SUCCESS'
         AND message_content <> ''
       ORDER BY message_id DESC
       LIMIT $2
     ) recent
     ORDER BY message_id ASC`,
    [conversationId, limit]
  );
  return result.rows;
}

/**
 * Delete a single message (used to clear a failure marker once the retry
 * succeeds).
 * @param {number} messageId
 * @param {import('pg').PoolClient|null} [client]
 */
async function removeById(messageId, client = null) {
  await runner(client).query(`DELETE FROM ${TABLE} WHERE message_id = $1`, [messageId]);
}

/**
 * Count all messages the user owns, across their conversations.
 * @param {number} userId
 * @returns {Promise<number>}
 */
async function countForUser(userId) {
  const result = await query(
    `SELECT COUNT(*)::int AS total
     FROM ${TABLE} m
     JOIN ai_conversations c ON c.conversation_id = m.conversation_id
     WHERE c.user_id = $1`,
    [userId]
  );
  return result.rows[0].total;
}

module.exports = {
  create,
  listForConversation,
  countForConversation,
  latestMessages,
  recentForContext,
  removeById,
  countForUser,
};
