/**
 * eBlood AI chat service
 *
 * Owns the persistence rules for the AI Help module:
 *  - the user's message is stored before the model is called, so it survives
 *    an AI outage;
 *  - a failed AI call stores a FAILED marker (never fabricated answer text);
 *  - retries reuse the unanswered message instead of duplicating it;
 *  - only the current conversation's own messages are sent as context, capped
 *    by message count and character budget;
 *  - ownership is verified against the JWT user id on every call.
 */

const ai = require('./ai');
const aiKnowledge = require('./aiKnowledge');
const conversations = require('../Models/ai_conversations');
const messages = require('../Models/ai_messages');
const { withTransaction } = require('../Utils/transaction');
const { httpError } = require('../Utils/httpError');

const DEFAULT_TITLE = 'New conversation';
const TITLE_MAX_CHARS = 60;

/** @returns {number} Maximum characters accepted for one user message */
function maxMessageChars() {
  return parseInt(process.env.AI_CHAT_MAX_MESSAGE_CHARS, 10) || 2000;
}

/** @returns {number} Maximum number of previous messages sent as context */
function contextMessageLimit() {
  return parseInt(process.env.AI_CHAT_CONTEXT_MESSAGES, 10) || 20;
}

/** @returns {number} Maximum characters of previous messages sent as context */
function contextCharLimit() {
  return parseInt(process.env.AI_CHAT_CONTEXT_CHARS, 10) || 12000;
}

/**
 * Build a short conversation title from the first message.
 * Falls back to "New conversation" when nothing usable is present.
 * @param {string} message
 * @returns {string}
 */
function titleFromMessage(message) {
  const clean = String(message || '').replace(/\s+/g, ' ').trim();
  if (!clean) return DEFAULT_TITLE;

  let title = clean.slice(0, TITLE_MAX_CHARS);
  if (clean.length > TITLE_MAX_CHARS) {
    const lastSpace = title.lastIndexOf(' ');
    if (lastSpace > 20) title = title.slice(0, lastSpace);
  }
  title = title.replace(/[\s,;:.!?\-–—]+$/, '').trim();

  if (!title) return DEFAULT_TITLE;
  return title.charAt(0).toUpperCase() + title.slice(1);
}

/** @param {Date|string|null} value */
function iso(value) {
  return value ? new Date(value).toISOString() : null;
}

/**
 * Map a message row to the API shape.
 * @param {Object} row
 */
function toMessageDto(row) {
  return {
    messageId: row.message_id,
    conversationId: row.conversation_id,
    sender: row.sender,
    content: row.message_content,
    status: row.message_status,
    modelName: row.model_name || null,
    createdAt: iso(row.created_at),
  };
}

/**
 * Map a conversation row to the API shape (without messages).
 * @param {Object} row
 */
function toConversationDto(row) {
  const dto = {
    conversationId: row.conversation_id,
    title: row.title,
    isArchived: !!row.is_archived,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };

  if (row.message_count !== undefined) dto.messageCount = Number(row.message_count);

  if (row.last_message_content !== undefined) {
    dto.lastMessage = row.last_message_content
      ? {
          content: row.last_message_content,
          sender: row.last_message_sender,
          status: row.last_message_status,
          createdAt: iso(row.last_message_at),
        }
      : null;
  }

  return dto;
}

/**
 * Turn stored history into the `messages` array sent to NVIDIA.
 * Keeps the most recent entries that fit the character budget, drops leading
 * assistant-only entries so the payload starts with a user turn, and never
 * exceeds the message cap.
 *
 * @param {Array<{ sender: string, message_content: string }>} rows oldest first
 * @param {number} maxChars
 * @returns {Array<{ role: 'user'|'assistant', content: string }>}
 */
function buildContext(rows, maxChars) {
  const entries = (rows || [])
    .map((row) => ({
      role: row.sender === 'USER' ? 'user' : 'assistant',
      content: String(row.message_content || '').trim(),
    }))
    .filter((entry) => entry.content !== '');

  const picked = [];
  let usedChars = 0;

  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (picked.length > 0 && usedChars + entry.content.length > maxChars) break;
    picked.unshift(entry);
    usedChars += entry.content.length;
  }

  while (picked.length > 0 && picked[0].role !== 'user') picked.shift();

  return picked;
}

/**
 * Return the conversation when it exists and belongs to the user.
 *
 * @param {number} conversationId
 * @param {number} userId
 * @param {import('pg').PoolClient|null} [client]
 * @returns {Promise<Object>}
 * @throws 400 invalid id, 404 missing, 403 owned by someone else
 */
async function requireOwnedConversation(conversationId, userId, client = null) {
  const id = Number(conversationId);
  if (!Number.isInteger(id) || id < 1) {
    throw httpError(400, 'Invalid conversation id.');
  }

  const owned = await conversations.findByIdForUser(id, userId, client);
  if (owned) return owned;

  const existing = await conversations.findById(id, client);
  if (existing) throw httpError(403, 'You do not have access to this conversation.');

  throw httpError(404, 'Conversation not found.');
}

/**
 * Wrap an AI upstream error into a client facing error that still carries the
 * stored conversation and user message so the app can offer a retry.
 *
 * @param {Error} cause
 * @param {Object} data
 * @returns {Error}
 */
function wrapAiFailure(cause, data) {
  const status = cause && cause.status ? cause.status : 502;
  let message = 'The AI assistant is unavailable right now. Please try again.';
  if (status === 503) message = 'AI is not configured on the server.';
  else if (status === 504) message = 'The AI assistant took too long to respond. Please try again.';

  const err = httpError(status, message, data);
  err.expose = true;
  err.cause = cause;
  return err;
}

/**
 * Record that the AI leg of a turn failed. No answer text is invented; the row
 * is an empty FAILED marker so the client can show a retry affordance after a
 * reload. Context building skips these rows.
 *
 * @param {number} conversationId
 * @param {number|null} existingMarkerId
 */
async function recordFailure(conversationId, existingMarkerId) {
  try {
    if (!existingMarkerId) {
      await messages.create({
        conversationId,
        sender: 'AI',
        content: '',
        status: 'FAILED',
        modelName: ai.modelName(),
      });
    }
    await conversations.touch(conversationId);
  } catch (err) {
    console.error('AI failure marker error:', err.message);
  }
}

/**
 * Send one chat turn.
 *
 * @param {Object} params
 * @param {number} params.userId Verified JWT user id (owner)
 * @param {number|null} [params.conversationId] Existing conversation, or null to start one
 * @param {string} [params.message] User message text
 * @param {string} [params.language] Optional language hint for the model
 * @param {boolean} [params.retry] Re-answer the latest unanswered user message
 * @returns {Promise<Object>} { conversationId, title, userMessage, assistantMessage }
 */
async function sendMessage({ userId, conversationId = null, message, language, retry = false }) {
  const limit = maxMessageChars();
  let text = typeof message === 'string' ? message.trim() : '';

  if (text.length > limit) {
    throw httpError(400, `Message is too long. Maximum ${limit} characters.`);
  }
  if (!text && !retry) {
    throw httpError(400, 'Message cannot be empty.');
  }

  let conversation = null;
  if (conversationId !== null && conversationId !== undefined && conversationId !== '') {
    conversation = await requireOwnedConversation(conversationId, userId);
  }

  // Phase 1: store the user's message (and the conversation, if new) before
  // the network call so an AI outage never loses what the customer typed.
  const prepared = await withTransaction(async (client) => {
    let conv = conversation;

    if (!conv) {
      conv = await conversations.create(
        { userId, title: text ? titleFromMessage(text) : DEFAULT_TITLE },
        client
      );
    } else if (conv.is_archived) {
      // New activity restores an archived conversation.
      conv = await conversations.setArchived(conv.conversation_id, userId, false, client);
    }

    const recent = await messages.latestMessages(conv.conversation_id, 2, client);
    const last = recent[0] || null;
    const previous = recent[1] || null;

    let reuse = null;
    let failedMarkerId = null;

    if (retry && !text) {
      if (last && last.sender === 'USER') {
        reuse = last;
      } else if (last && last.sender === 'AI' && last.message_status === 'FAILED' && previous && previous.sender === 'USER') {
        reuse = previous;
        failedMarkerId = last.message_id;
      }
      if (!reuse) throw httpError(400, 'There is no previous message to retry.');
    } else if (last && last.sender === 'USER' && last.message_status === 'SUCCESS' && last.message_content === text) {
      // The previous turn never got an answer: reuse it instead of duplicating.
      reuse = last;
    } else if (
      last && last.sender === 'AI' && last.message_status === 'FAILED' &&
      previous && previous.sender === 'USER' && previous.message_content === text
    ) {
      reuse = previous;
      failedMarkerId = last.message_id;
    }

    const userRow = reuse || await messages.create(
      { conversationId: conv.conversation_id, sender: 'USER', content: text, status: 'SUCCESS' },
      client
    );

    await conversations.touch(conv.conversation_id, client);

    return { conversation: conv, userMessage: userRow, failedMarkerId };
  });

  const convId = prepared.conversation.conversation_id;
  const storedUserId = prepared.userMessage.message_id;

  // Phase 2: build the context window from this conversation only.
  const contextRows = await messages.recentForContext(convId, contextMessageLimit());
  let history = buildContext(contextRows, contextCharLimit());
  if (!history.length) history = [{ role: 'user', content: text }];

  // Inject knowledge base context if relevant
  const detectedIntents = aiKnowledge.detectIntents(text);
  const knowledgeContext = await aiKnowledge.buildKnowledgeContext(text, detectedIntents, language);
  if (knowledgeContext && knowledgeContext.contextText) {
    // Prepend knowledge context as a system message
    history.unshift({
      role: 'system',
      content: `Relevant knowledge base information:\n${knowledgeContext.contextText}\n\nUse this information to answer accurately. Still follow all safety rules.`
    });
  }

  // Phase 3: call NVIDIA, then store the answer (outside any transaction so no
  // pool connection is held for the duration of the request).
  let reply;
  let usedModel = ai.modelName();
  try {
    const completion = await ai.chatWithModel(history, language);
    reply = completion.reply;
    usedModel = completion.model;
  } catch (err) {
    console.error('AI chat failure:', `status=${err.status}`, `message=${err.message}`);
    await recordFailure(convId, prepared.failedMarkerId);
    throw wrapAiFailure(err, {
      conversationId: convId,
      title: prepared.conversation.title,
      userMessage: toMessageDto(prepared.userMessage),
      retryable: true,
    });
  }

  const assistantRow = await withTransaction(async (client) => {
    if (prepared.failedMarkerId) {
      await messages.removeById(prepared.failedMarkerId, client);
    }
    const row = await messages.create(
      {
        conversationId: convId,
        sender: 'AI',
        content: reply,
        status: 'SUCCESS',
        modelName: usedModel,
      },
      client
    );
    await conversations.touch(convId, client);
    return row;
  });

  console.log(`AI chat turn stored: conversation=${convId} userMessage=${storedUserId} aiMessage=${assistantRow.message_id}`);

  return {
    conversationId: convId,
    title: prepared.conversation.title,
    userMessage: toMessageDto(prepared.userMessage),
    assistantMessage: toMessageDto(assistantRow),
  };
}

/**
 * Create an empty conversation for a user.
 * @param {number} userId
 * @param {string} [title]
 */
async function createConversation(userId, title) {
  const cleanTitle = (title || '').trim().slice(0, 120) || DEFAULT_TITLE;
  const row = await conversations.create({ userId, title: cleanTitle });
  return toConversationDto(row);
}

/**
 * List a user's conversations, latest activity first.
 * @param {number} userId
 * @param {{ limit: number, offset: number, includeArchived: boolean }} options
 */
async function listConversations(userId, { limit = 50, offset = 0, includeArchived = false } = {}) {
  const [rows, total] = await Promise.all([
    conversations.listByUser(userId, { limit, offset, includeArchived }),
    conversations.countByUser(userId, { includeArchived }),
  ]);

  return {
    conversations: rows.map(toConversationDto),
    pagination: {
      limit,
      offset,
      total,
      hasMore: offset + rows.length < total,
    },
  };
}

/**
 * Get one conversation with a page of its messages (chronological order).
 * @param {number} userId
 * @param {number} conversationId
 * @param {{ limit: number, before: number|null }} options
 */
async function getConversation(userId, conversationId, { limit = 50, before = null } = {}) {
  const conversation = await requireOwnedConversation(conversationId, userId);
  const cursor = before ? Number(before) : null;

  const [page, total] = await Promise.all([
    messages.listForConversation(conversation.conversation_id, { limit, before: cursor }),
    messages.countForConversation(conversation.conversation_id),
  ]);

  return {
    conversation: toConversationDto({ ...conversation, message_count: total }),
    messages: page.messages.map(toMessageDto),
    pagination: {
      limit,
      before: cursor,
      total,
      hasMore: page.hasMore,
    },
  };
}

/**
 * Rename one of the user's conversations.
 * @param {number} userId
 * @param {number} conversationId
 * @param {string} title
 */
async function renameConversation(userId, conversationId, title) {
  const conversation = await requireOwnedConversation(conversationId, userId);
  const cleanTitle = String(title || '').trim().slice(0, 120);
  if (!cleanTitle) throw httpError(400, 'Title cannot be empty.');

  const row = await conversations.rename(conversation.conversation_id, userId, cleanTitle);
  return toConversationDto(row);
}

/**
 * Archive or restore one of the user's conversations.
 * @param {number} userId
 * @param {number} conversationId
 * @param {boolean} isArchived
 */
async function setArchived(userId, conversationId, isArchived) {
  const conversation = await requireOwnedConversation(conversationId, userId);
  const row = await conversations.setArchived(conversation.conversation_id, userId, isArchived);
  return toConversationDto(row);
}

/**
 * Delete one conversation and, by cascade, its messages.
 * @param {number} userId
 * @param {number} conversationId
 */
async function deleteConversation(userId, conversationId) {
  const conversation = await requireOwnedConversation(conversationId, userId);
  const deleted = await conversations.remove(conversation.conversation_id, userId);
  if (!deleted) throw httpError(404, 'Conversation not found.');
  return { conversationId: conversation.conversation_id, deleted: true };
}

/**
 * Clear the whole chat history of one user.
 * @param {number} userId
 */
async function clearHistory(userId) {
  // Count first, then delete: the cascade removes the messages with the
  // conversations, so counting afterwards would always report zero.
  const deletedMessages = await messages.countForUser(userId);
  const deletedConversations = await conversations.removeAllForUser(userId);
  return { deletedConversations, deletedMessages };
}

module.exports = {
  sendMessage,
  createConversation,
  listConversations,
  getConversation,
  renameConversation,
  setArchived,
  deleteConversation,
  clearHistory,
  requireOwnedConversation,
  // exported for tests and reuse
  titleFromMessage,
  buildContext,
  toMessageDto,
  toConversationDto,
  DEFAULT_TITLE,
};
