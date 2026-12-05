const rateLimit = require('express-rate-limit');

/**
 * Rate limiters for the AI Help module.
 *
 * The AI chat limiter keys on the authenticated user when a verified token is
 * present (auth middleware runs first) and falls back to the client IP for
 * legacy one-off requests. Responses use the API's standard error shape.
 */

/**
 * @param {Object} options
 * @param {number} options.windowMs
 * @param {number} options.max
 * @param {string} options.message
 */
function buildLimiter({ windowMs, max, message }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => (req.user && req.user.id ? `user:${req.user.id}` : req.ip),
    handler: (req, res) => res.status(429).json({ status: 'error', code: 429, message }),
  });
}

const chatWindowMs = parseInt(process.env.AI_CHAT_RATE_WINDOW_MS, 10) || 60 * 1000;
const chatMax = parseInt(process.env.AI_CHAT_RATE_MAX, 10) || 20;
const readMax = parseInt(process.env.AI_HISTORY_RATE_MAX, 10) || 120;

/** Limits how often a customer can call the AI (each call costs upstream tokens). */
const aiChatLimiter = buildLimiter({
  windowMs: chatWindowMs,
  max: chatMax,
  message: 'Too many AI messages. Please wait a moment and try again.',
});

/** Limits history reads/writes; generous, only stops abusive loops. */
const aiHistoryLimiter = buildLimiter({
  windowMs: chatWindowMs,
  max: readMax,
  message: 'Too many requests. Please slow down.',
});

/** Strict rate limiter for OTP send/resend and email verification resend endpoints. */
const otpRequestLimiter = buildLimiter({
  windowMs: parseInt(process.env.OTP_RATE_WINDOW_MS, 10) || 15 * 60 * 1000,
  max: parseInt(process.env.OTP_REQUEST_RATE_MAX, 10) || 15,
  message: 'Too many OTP requests. Please try again later.',
});

/** Strict rate limiter for OTP verification attempts. */
const otpVerifyLimiter = buildLimiter({
  windowMs: parseInt(process.env.OTP_RATE_WINDOW_MS, 10) || 15 * 60 * 1000,
  max: parseInt(process.env.OTP_VERIFY_RATE_MAX, 10) || 20,
  message: 'Too many verification attempts. Please try again later.',
});

module.exports = {
  aiChatLimiter,
  aiHistoryLimiter,
  otpRequestLimiter,
  otpVerifyLimiter,
};
