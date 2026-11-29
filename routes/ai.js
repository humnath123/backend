const express = require('express');
const router = express.Router();

const ai = require('../services/ai');
const { auth, optionalAuth } = require('../Middleware/auth');
const { validateBody, validateQuery, validateParams } = require('../Middleware/validate');
const schemas = require('../Validators/aiChat');
const { aiChatLimiter, aiHistoryLimiter } = require('../Middleware/rateLimiters');
const chatController = require('../controllers/aiChat');
const conversationController = require('../controllers/aiConversations');

const DISCLAIMER = 'General advice only. Please consult a doctor.';

// @route   GET /api/ai/suggested-questions
// @desc    Suggested starter questions for the chat
// @access  Public
router.get('/suggested-questions', (req, res) => {
  res.json({ status: 'success', data: ai.SUGGESTED_QUESTIONS, disclaimer: DISCLAIMER });
});

// @route   GET /api/ai/tip
// @desc    Small tip card for the home screen
// @access  Public
router.get('/tip', (req, res) => {
  res.json({ status: 'success', data: { tip: ai.randomTip() }, disclaimer: DISCLAIMER });
});

// @route   POST /api/ai/chat
// @desc    Ask eBlood AI.
//          With a Bearer token: { message, conversationId?, language?, retry? }
//          stores the turn and returns the saved message ids.
//          Without a token only the legacy { question } / { messages } shape is
//          answered, and nothing is stored.
// @access  Customer (JWT) for stored history, public for the legacy shape
router.post(
  '/chat',
  optionalAuth,
  aiChatLimiter,
  validateBody(schemas.chatBody),
  chatController.chat
);

// @route   POST /api/ai/conversations
// @desc    Start a new conversation for the authenticated customer
// @access  Customer (JWT)
router.post(
  '/conversations',
  auth,
  aiHistoryLimiter,
  validateBody(schemas.createConversationBody),
  conversationController.createConversation
);

// @route   GET /api/ai/conversations
// @desc    List the caller's conversations, latest activity first
// @access  Customer (JWT)
router.get(
  '/conversations',
  auth,
  aiHistoryLimiter,
  validateQuery(schemas.listConversationsQuery),
  conversationController.listConversations
);

// @route   DELETE /api/ai/conversations
// @desc    Clear the caller's entire chat history
// @access  Customer (JWT)
router.delete(
  '/conversations',
  auth,
  aiHistoryLimiter,
  conversationController.clearHistory
);

// @route   GET /api/ai/conversations/:conversationId
// @desc    Messages of one conversation, chronological, paginated with ?limit&before
// @access  Customer (JWT, owner only)
router.get(
  '/conversations/:conversationId',
  auth,
  aiHistoryLimiter,
  validateParams(schemas.conversationParams),
  validateQuery(schemas.messagePageQuery),
  conversationController.getConversation
);

// @route   PATCH /api/ai/conversations/:conversationId
// @desc    Rename ({ title }) or archive ({ isArchived }) a conversation
// @access  Customer (JWT, owner only)
router.patch(
  '/conversations/:conversationId',
  auth,
  aiHistoryLimiter,
  validateParams(schemas.conversationParams),
  validateBody(schemas.updateConversationBody),
  conversationController.updateConversation
);

// @route   DELETE /api/ai/conversations/:conversationId
// @desc    Delete one conversation; its messages are removed by cascade
// @access  Customer (JWT, owner only)
router.delete(
  '/conversations/:conversationId',
  auth,
  aiHistoryLimiter,
  validateParams(schemas.conversationParams),
  conversationController.deleteConversation
);

module.exports = router;
