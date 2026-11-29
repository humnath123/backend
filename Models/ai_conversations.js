const { query } = require('../Database/pg.js');

/**
 * AI conversation repository.
 *
 * Every read/write that serves a customer is scoped by user_id: the owner is
 * always the id taken from the verified JWT, never a value sent by the client.
 *
 * Functions accept an optional pg client so callers can run several statements
 * in one transaction (see Utils/transaction.js).
 */

const TABLE = 'ai_conversations';
const COLUMNS = 'conversation_id, user_id, title, is_archived, created_at, updated_at';

/**
 * Pick the query runner for a statement.
 * @param {import('pg').PoolClient|null} client
 */
function runner(client) {
  return client || { query };
}

/**
 * Create a conversation for a user.
 * @param {{ userId: number, title?: string }} data
 * @param {import('pg').PoolClient|null} [client]
 * @returns {Promise<Object>} Created conversation row
 */
async function create({ userId, title = 'New conversation' }, client = null) {
  const result = await runner(client).query(
    `INSERT INTO ${TABLE} (user_id, title, is_archived, created_at, updated_at)
     VALUES ($1, $2, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
     RETURNING ${COLUMNS}`,
    [userId, title]
  );
  return result.rows[0];
}

/**
 * Find a conversation by id, without any ownership filter (internal use).
 * @param {number} conversationId
 * @param {import('pg').PoolClient|null} [client]
 * @returns {Promise<Object|null>}
 */
async function findById(conversationId, client = null) {
  const result = await runner(client).query(
    `SELECT ${COLUMNS} FROM ${TABLE} WHERE conversation_id = $1`,
    [conversationId]
  );
  return result.rows.length ? result.rows[0] : null;
}

/**
 * Find a conversation owned by a specific user.
 * @param {number} conversationId
 * @param {number} userId
 * @param {import('pg').PoolClient|null} [client]
 * @returns {Promise<Object|null>}
 */
async function findByIdForUser(conversationId, userId, client = null) {
  const result = await runner(client).query(
    `SELECT ${COLUMNS} FROM ${TABLE} WHERE conversation_id = $1 AND user_id = $2`,
    [conversationId, userId]
  );
  return result.rows.length ? result.rows[0] : null;
}

/**
 * List a user's conversations, newest activity first, with a last message
 * preview and a count of stored (successful) messages.
 *
 * @param {number} userId
 * @param {{ limit: number, offset: number, includeArchived: boolean }} options
 * @returns {Promise<Array<Object>>}
 */
async function listByUser(userId, { limit = 50, offset = 0, includeArchived = false } = {}) {
  const result = await query(
    `SELECT c.conversation_id, c.user_id, c.title, c.is_archived, c.created_at, c.updated_at,
            preview.message_content AS last_message_content,
            preview.sender AS last_message_sender,
            preview.message_status AS last_message_status,
            preview.created_at AS last_message_at,
            COALESCE(stats.message_count, 0) AS message_count
     FROM ${TABLE} c
     LEFT JOIN LATERAL (
       SELECT message_content, sender, message_status, created_at
       FROM ai_messages
       WHERE conversation_id = c.conversation_id
       ORDER BY message_id DESC
       LIMIT 1
     ) preview ON TRUE
     LEFT JOIN LATERAL (
       SELECT COUNT(*)::int AS message_count
       FROM ai_messages
       WHERE conversation_id = c.conversation_id AND message_status = 'SUCCESS'
     ) stats ON TRUE
     WHERE c.user_id = $1
       AND ($2::boolean = true OR c.is_archived = 0)
     ORDER BY c.updated_at DESC, c.conversation_id DESC
     LIMIT $3 OFFSET $4`,
    [userId, includeArchived, limit, offset]
  );
  return result.rows;
}

/**
 * Count a user's conversations.
 * @param {number} userId
 * @param {{ includeArchived: boolean }} options
 * @returns {Promise<number>}
 */
async function countByUser(userId, { includeArchived = false } = {}) {
  const result = await query(
    `SELECT COUNT(*)::int AS total FROM ${TABLE}
     WHERE user_id = $1 AND ($2::boolean = true OR is_archived = 0)`,
    [userId, includeArchived]
  );
  return result.rows[0].total;
}

/**
 * Rename one of the user's conversations.
 * @param {number} conversationId
 * @param {number} userId
 * @param {string} title
 * @param {import('pg').PoolClient|null} [client]
 * @returns {Promise<Object|null>} Updated row, or null when not owned/found
 */
async function rename(conversationId, userId, title, client = null) {
  const result = await runner(client).query(
    `UPDATE ${TABLE} SET title = $1
     WHERE conversation_id = $2 AND user_id = $3
     RETURNING ${COLUMNS}`,
    [title, conversationId, userId]
  );
  return result.rows.length ? result.rows[0] : null;
}

/**
 * Archive or restore one of the user's conversations.
 * @param {number} conversationId
 * @param {number} userId
 * @param {boolean} isArchived
 * @param {import('pg').PoolClient|null} [client]
 * @returns {Promise<Object|null>}
 */
async function setArchived(conversationId, userId, isArchived, client = null) {
  const result = await runner(client).query(
    `UPDATE ${TABLE} SET is_archived = $1
     WHERE conversation_id = $2 AND user_id = $3
     RETURNING ${COLUMNS}`,
    [isArchived ? 1 : 0, conversationId, userId]
  );
  return result.rows.length ? result.rows[0] : null;
}

/**
 * Mark activity on a conversation (drives "latest activity first" ordering).
 * @param {number} conversationId
 * @param {import('pg').PoolClient|null} [client]
 */
async function touch(conversationId, client = null) {
  await runner(client).query(
    `UPDATE ${TABLE} SET updated_at = CURRENT_TIMESTAMP WHERE conversation_id = $1`,
    [conversationId]
  );
}

/**
 * Delete one conversation of a user. Messages are removed by the
 * ON DELETE CASCADE foreign key.
 * @param {number} conversationId
 * @param {number} userId
 * @returns {Promise<boolean>} true when a row was deleted
 */
async function remove(conversationId, userId) {
  const result = await query(
    `DELETE FROM ${TABLE} WHERE conversation_id = $1 AND user_id = $2`,
    [conversationId, userId]
  );
  return result.rowCount > 0;
}

/**
 * Delete every conversation of a user (messages cascade).
 * @param {number} userId
 * @returns {Promise<number>} Number of deleted conversations
 */
async function removeAllForUser(userId) {
  const result = await query(`DELETE FROM ${TABLE} WHERE user_id = $1`, [userId]);
  return result.rowCount;
}

module.exports = {
  create,
  findById,
  findByIdForUser,
  listByUser,
  countByUser,
  rename,
  setArchived,
  touch,
  remove,
  removeAllForUser,
};
