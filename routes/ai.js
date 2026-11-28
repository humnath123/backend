const express = require('express');
const router = express.Router();
const ai = require('../services/ai');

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
// @desc    Ask eBlood AI. Body: { messages: [{role, content}], language? }
//         or { question, language? }
// @access  Public
router.post('/chat', async (req, res) => {
  try {
    const { messages, question, language } = req.body || {};

    let history;
    if (Array.isArray(messages) && messages.length > 0) {
      history = messages
        .filter((m) => m && ['user', 'assistant'].includes(m.role) && m.content)
        .slice(-10)
        .map((m) => ({ role: m.role, content: String(m.content).slice(0, 2000) }));
    } else if (question) {
      history = [{ role: 'user', content: String(question).slice(0, 2000) }];
    } else {
      return res.status(400).json({ status: 'error', message: 'Provide "question" or "messages".' });
    }

    const reply = await ai.chat(history, language);
    res.json({ status: 'success', data: { reply }, disclaimer: DISCLAIMER });
  } catch (err) {
    console.error('AI chat error:', err.message);
    const status = err.status || 500;
    res.status(status).json({
      status: 'error',
      message: status === 503
        ? 'AI is not configured on the server.'
        : 'The AI assistant is unavailable right now. Please try again.',
    });
  }
});

module.exports = router;