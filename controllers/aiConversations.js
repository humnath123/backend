const aiChat = require('../services/aiChat');
const { sendError } = require('../Utils/httpError');

/**
 * Conversation controllers for the AI Help module.
 *
 * The owner is always req.user.id (from the verified JWT). No request body or
 * query value ever decides who owns a conversation.
 */

/**
 * @route   POST /api/ai/conversations
 * @desc    Create an empty conversation for the caller
 * @access  Customer (JWT)
 */
async function createConversation(req, res) {
  try {
    const conversation = await aiChat.createConversation(req.user.id, req.body.title);
    res.status(201).json({
      status: 'success',
      code: 201,
      data: { conversation },
      message: 'Conversation created',
    });
  } catch (err) {
    console.error('ai conversation create error:', err.message);
    sendError(res, err);
  }
}

/**
 * @route   GET /api/ai/conversations
 * @desc    Caller's conversations, latest activity first, with last message preview
 * @access  Customer (JWT)
 */
async function listConversations(req, res) {
  try {
    const { limit, offset, includeArchived } = req.validated.query;
    const data = await aiChat.listConversations(req.user.id, { limit, offset, includeArchived });
    res.json({
      status: 'success',
      code: 200,
      data,
      message: 'Conversations retrieved',
    });
  } catch (err) {
    console.error('ai conversations list error:', err.message);
    sendError(res, err);
  }
}

/**
 * @route   GET /api/ai/conversations/:conversationId
 * @desc    One conversation with a page of messages in chronological order
 * @access  Customer (JWT, owner only)
 */
async function getConversation(req, res) {
  try {
    const { conversationId } = req.validated.params;
    const { limit, before } = req.validated.query;
    const data = await aiChat.getConversation(req.user.id, conversationId, { limit, before });
    res.json({
      status: 'success',
      code: 200,
      data,
      message: 'Conversation retrieved',
    });
  } catch (err) {
    console.error('ai conversation get error:', err.message);
    sendError(res, err);
  }
}

/**
 * @route   PATCH /api/ai/conversations/:conversationId
 * @desc    Rename or archive/restore one of the caller's conversations
 * @access  Customer (JWT, owner only)
 */
async function updateConversation(req, res) {
  try {
    const { conversationId } = req.validated.params;
    const { title, isArchived } = req.body;

    let conversation = null;
    if (title !== undefined) {
      conversation = await aiChat.renameConversation(req.user.id, conversationId, title);
    }
    if (isArchived !== undefined) {
      conversation = await aiChat.setArchived(req.user.id, conversationId, isArchived);
    }

    res.json({
      status: 'success',
      code: 200,
      data: { conversation },
      message: title !== undefined ? 'Conversation renamed' : 'Conversation updated',
    });
  } catch (err) {
    console.error('ai conversation update error:', err.message);
    sendError(res, err);
  }
}

/**
 * @route   DELETE /api/ai/conversations/:conversationId
 * @desc    Delete one of the caller's conversations and its messages
 * @access  Customer (JWT, owner only)
 */
async function deleteConversation(req, res) {
  try {
    const { conversationId } = req.validated.params;
    const data = await aiChat.deleteConversation(req.user.id, conversationId);
    res.json({
      status: 'success',
      code: 200,
      data,
      message: 'Conversation deleted',
    });
  } catch (err) {
    console.error('ai conversation delete error:', err.message);
    sendError(res, err);
  }
}

/**
 * @route   DELETE /api/ai/conversations
 * @desc    Clear the caller's entire AI chat history
 * @access  Customer (JWT)
 */
async function clearHistory(req, res) {
  try {
    const data = await aiChat.clearHistory(req.user.id);
    res.json({
      status: 'success',
      code: 200,
      data,
      message: 'Chat history cleared',
    });
  } catch (err) {
    console.error('ai history clear error:', err.message);
    sendError(res, err);
  }
}

module.exports = {
  createConversation,
  listConversations,
  getConversation,
  updateConversation,
  deleteConversation,
  clearHistory,
};
