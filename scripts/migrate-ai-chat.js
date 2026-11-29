/**
 * Safe migration: persistent AI chat history.
 * Idempotent. Run: node scripts/migrate-ai-chat.js
 *
 * Tables
 *  - ai_conversations: one row per customer conversation (owner scoped)
 *  - ai_messages:      every stored user/AI message, cascades with its conversation
 *
 * Naming follows the rest of the schema: <entity>_id primary keys, lowercase
 * snake_case columns, INTEGER foreign keys to users(user_id), TIMESTAMP with
 * CURRENT_TIMESTAMP defaults.
 */
require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false } });

const S = [
  `CREATE TABLE IF NOT EXISTS ai_conversations (
    conversation_id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    title VARCHAR(120) NOT NULL DEFAULT 'New conversation',
    is_archived INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS ai_messages (
    message_id SERIAL PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES ai_conversations(conversation_id) ON DELETE CASCADE,
    sender VARCHAR(10) NOT NULL CHECK (sender IN ('USER', 'AI')),
    message_content TEXT NOT NULL DEFAULT '',
    message_status VARCHAR(10) NOT NULL DEFAULT 'SUCCESS' CHECK (message_status IN ('SUCCESS', 'FAILED')),
    model_name VARCHAR(100),
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  // Conversation list: newest activity first, per owner / archive flag
  `CREATE INDEX IF NOT EXISTS idx_ai_conversations_user_activity ON ai_conversations(user_id, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_ai_conversations_user_archived ON ai_conversations(user_id, is_archived, updated_at DESC)`,
  // Message paging inside a conversation and context window reads
  `CREATE INDEX IF NOT EXISTS idx_ai_messages_conversation ON ai_messages(conversation_id, message_id)`,
  // Status filters (successful history only) and failure markers
  `CREATE INDEX IF NOT EXISTS idx_ai_messages_conversation_status ON ai_messages(conversation_id, message_status, message_id)`,
];

(async () => {
  let ok = 0;
  for (const sql of S) {
    try {
      await pool.query(sql);
      ok++;
    } catch (e) {
      console.error('FAIL', sql.slice(0, 60).replace(/\s+/g, ' '), '-', e.message);
    }
  }

  const counts = await pool.query(`
    SELECT
      (SELECT COUNT(*)::int FROM ai_conversations) AS conversations,
      (SELECT COUNT(*)::int FROM ai_messages) AS messages
  `).catch(() => ({ rows: [{ conversations: '-', messages: '-' }] }));

  console.log(`AI chat migration: ${ok}/${S.length} applied.`);
  console.log(`Existing rows: conversations=${counts.rows[0].conversations}, messages=${counts.rows[0].messages}`);
  await pool.end();
})();
