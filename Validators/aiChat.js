const Joi = require('joi');

/**
 * Request schemas for the AI Help module.
 *
 * Message length and page size limits are configurable; the defaults match the
 * previous public chat behaviour (2000 characters per message, 10 turns).
 */

const MAX_MESSAGE_CHARS = parseInt(process.env.AI_CHAT_MAX_MESSAGE_CHARS, 10) || 2000;
const MAX_PAGE_SIZE = parseInt(process.env.AI_CHAT_MAX_PAGE_SIZE, 10) || 200;
const DEFAULT_PAGE_SIZE = parseInt(process.env.AI_CHAT_HISTORY_PAGE_SIZE, 10) || 50;
const MAX_TITLE_CHARS = 120;

const conversationId = Joi.number().integer().min(1);

const messageText = Joi.string()
  .trim()
  .max(MAX_MESSAGE_CHARS)
  .messages({
    'string.max': `Message must be at most ${MAX_MESSAGE_CHARS} characters.`,
    'string.base': 'Message must be text.',
  });

// Legacy fields are still truncated to MAX_MESSAGE_CHARS by the controller,
// so older app builds that send longer text keep working instead of getting a
// 400. Only the hard body-size guard applies here.
const LEGACY_MAX_CHARS = Math.max(MAX_MESSAGE_CHARS, 10000);

/**
 * Body for POST /api/ai/chat.
 * New persistent flow: { message, conversationId?, language?, retry? }
 * Legacy one-off flow kept for older app builds: { question } / { messages }
 */
const chatBody = Joi.object({
  conversationId,
  message: messageText.allow(''),
  retry: Joi.boolean(),
  language: Joi.string().trim().max(20),
  question: Joi.string().trim().max(LEGACY_MAX_CHARS),
  messages: Joi.array()
    .items(
      Joi.object({
        role: Joi.string().valid('system', 'user', 'assistant').required(),
        content: Joi.string().max(LEGACY_MAX_CHARS).required(),
      }).unknown(true)
    )
    .min(1)
    .max(50),
})
  .or('message', 'question', 'messages', 'retry')
  .messages({
    'object.missing': 'Provide "message" to chat, or "question"/"messages" for a one-off answer.',
  });

/** Body for POST /api/ai/conversations */
const createConversationBody = Joi.object({
  title: Joi.string().trim().max(MAX_TITLE_CHARS).allow('', null),
});

/** Body for PATCH /api/ai/conversations/:conversationId */
const updateConversationBody = Joi.object({
  title: Joi.string().trim().min(1).max(MAX_TITLE_CHARS),
  isArchived: Joi.boolean(),
})
  .min(1)
  .messages({
    'object.min': 'Provide "title" or "isArchived".',
    'string.empty': 'Title cannot be empty.',
    'string.max': `Title must be at most ${MAX_TITLE_CHARS} characters.`,
  });

/** Route params for a single conversation */
const conversationParams = Joi.object({
  conversationId: conversationId.required().messages({
    'number.base': 'Invalid conversation id.',
    'number.integer': 'Invalid conversation id.',
    'number.min': 'Invalid conversation id.',
    'any.required': 'Conversation id is required.',
  }),
});

/** Query for GET /api/ai/conversations */
const listConversationsQuery = Joi.object({
  limit: Joi.number().integer().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  offset: Joi.number().integer().min(0).default(0),
  includeArchived: Joi.boolean().default(false),
});

/** Query for GET /api/ai/conversations/:conversationId (message paging) */
const messagePageQuery = Joi.object({
  limit: Joi.number().integer().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  before: Joi.number().integer().min(1).allow(null, ''),
});

module.exports = {
  chatBody,
  createConversationBody,
  updateConversationBody,
  conversationParams,
  listConversationsQuery,
  messagePageQuery,
  limits: {
    MAX_MESSAGE_CHARS,
    MAX_PAGE_SIZE,
    DEFAULT_PAGE_SIZE,
    MAX_TITLE_CHARS,
  },
};
