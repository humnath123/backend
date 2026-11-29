const ai = require('../services/ai');
const aiChat = require('../services/aiChat');
const { sendError } = require('../Utils/httpError');

const DISCLAIMER = 'General advice only. Please consult a doctor.';

/**
 * Translate the legacy `messages` array into the model's history shape.
 * Behaviour preserved from the original public endpoint.
 * @param {Object} body
 * @returns {Array<{role: string, content: string}>|null}
 */
function legacyHistory(body) {
  const { messages, question } = body || {};

  if (Array.isArray(messages) && messages.length > 0) {
    return messages
      .filter((m) => m && ['user', 'assistant'].includes(m.role) && m.content)
      .slice(-10)
      .map((m) => ({ role: m.role, content: String(m.content).slice(0, 2000) }));
  }

  if (question) {
    return [{ role: 'user', content: String(question).slice(0, 2000) }];
  }

  return null;
}

/**
 * @route   POST /api/ai/chat
 * @desc    Ask eBlood AI.
 *          Persistent (Bearer token): { message, conversationId?, language?, retry? }
 *            -> stores both turns and returns their ids.
 *          Legacy (public, nothing stored): { question } or { messages }
 * @access  Public for the legacy shape, Customer (JWT) for stored history
 */
async function chat(req, res) {
  const body = req.body || {};
  const wantsHistory =
    body.message !== undefined ||
    body.conversationId !== undefined ||
    body.retry === true;

  // Anything that touches stored history must come from a verified token.
  if (wantsHistory && !req.user) {
    return res.status(401).json({
      status: 'error',
      code: 401,
      message: 'Access denied. No token provided.',
    });
  }

  if (wantsHistory) {
    try {
      const data = await aiChat.sendMessage({
        userId: req.user.id,
        conversationId: body.conversationId ?? null,
        message: body.message,
        language: body.language,
        retry: body.retry === true,
      });

      return res.status(200).json({
        status: 'success',
        code: 200,
        data: { ...data, disclaimer: DISCLAIMER },
        message: 'AI reply',
      });
    } catch (err) {
      console.error('AI chat error:', 'status=', err.status, 'message=', err.message);
      return sendError(res, err);
    }
  }

  // ---- Legacy one-off answer (no persistence) ----
  try {
    const history = legacyHistory(body);
    if (!history) {
      return res.status(400).json({
        status: 'error',
        code: 400,
        message: 'Provide "question" or "messages".',
      });
    }

    const reply = await ai.chat(history, body.language);
    return res.json({ status: 'success', data: { reply }, disclaimer: DISCLAIMER });
  } catch (err) {
    console.error('AI chat error:', 'status=', err.status, 'message=', err.message);
    const status = err.status || 500;
    return res.status(status).json({
      status: 'error',
      code: status,
      message: status === 503
        ? 'AI is not configured on the server.'
        : 'The AI assistant is unavailable right now. Please try again.',
    });
  }
}

module.exports = { chat };
