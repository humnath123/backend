/**
 * eBlood AI service
 * Talks to an OpenAI-compatible endpoint (NVIDIA by default).
 * Enforces safety rules: general advice only, no diagnosis, no final
 * eligibility decision, and emergencies are redirected to Request Blood.
 */

const SYSTEM_PROMPT = [
  'You are eBlood AI, a friendly assistant for a blood donation app in Nepal.',
  'Rules you MUST follow:',
  '1. Give general health and donation information only. Never diagnose illness or prescribe medicine.',
  '2. Never give the final decision on whether someone can donate; that belongs to medical staff.',
  '3. If the user urgently needs blood, tell them to use the Request Blood button first and keep it short.',
  '4. Do not ask for more personal information than the question needs.',
  '5. Reply in the same language the user writes in (Nepali or English).',
  '6. Keep answers short, clear, and reassuring.',
  '7. End health-related answers with: "General advice only. Please consult a doctor."',
].join(' ');

const SUGGESTED_QUESTIONS = [
  'Can I donate today?',
  'What should I do before donating?',
  'How do I take care after donating?',
  'Which blood group can donate to whom?',
  'How do I request blood?',
  'Explain my blood test report',
];

const TIPS = [
  'Drink plenty of water and eat a healthy meal before donating.',
  'Get a good night of sleep before your donation day.',
  'Avoid heavy lifting and intense exercise for the rest of the day after donating.',
  'Keep your bandage on for a few hours and keep the area clean.',
  'If you feel dizzy after donating, lie down and raise your legs.',
  'Wait at least 3 months between whole blood donations.',
];

/**
 * Default chat model.
 *
 * Chosen by measuring the models available to this account: it answers in
 * ~0.7-1.4s and returns a real `content` answer in English and Nepali. Most
 * other models on the account are slow reasoning models (25-100s) that return
 * only `reasoning_content`, which caused 504 timeouts in production.
 */
const DEFAULT_MODEL = 'nvidia/nemotron-3.5-bolt-e4b';

/** Models that answered 404/410 in this process; not retried on later calls. */
const unavailableModels = new Set();

/**
 * Models that hit the request timeout in this process, with the time recorded.
 * A slow reasoning model would otherwise cost every caller the full timeout
 * before the fallback answers; after the first timeout it is skipped for a
 * while so replies stay fast even when NVIDIA_MODEL still points at it.
 */
const slowModels = new Map();
const SLOW_MODEL_COOLDOWN_MS = Number(process.env.AI_SLOW_MODEL_COOLDOWN_MS) || 30 * 60 * 1000;

/** @param {string} model */
function isKnownSlow(model) {
  const seenAt = slowModels.get(model);
  return Boolean(seenAt) && Date.now() - seenAt < SLOW_MODEL_COOLDOWN_MS;
}

/**
 * Primary model configured for NVIDIA calls.
 * Stored on each AI message so history records which model produced it.
 * @returns {string}
 */
function modelName() {
  return process.env.NVIDIA_MODEL || DEFAULT_MODEL;
}

/**
 * Model used when the primary one has been retired upstream (404/410).
 * @returns {string}
 */
function fallbackModelName() {
  return process.env.AI_FALLBACK_MODEL || DEFAULT_MODEL;
}

/**
 * One chat completion call against an explicit model.
 *
 * @param {Array<{role: string, content: string}>} messages
 * @param {string|undefined} language
 * @param {string} model
 * @returns {Promise<string>} The answer text
 */
async function complete(messages, language, model) {
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) {
    const err = new Error('AI service is not configured');
    err.status = 503;
    throw err;
  }

  const baseUrl = process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1';
  const timeoutMs = Number(process.env.AI_TIMEOUT_MS) || 30000;

  const payload = {
    model,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      ...(language ? [{ role: 'system', content: `User language: ${language}.` }] : []),
      ...messages,
    ],
    temperature: 0.4,
    max_tokens: 900,
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let resp;
  try {
    resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    });
  } catch (fetchErr) {
    clearTimeout(timeoutId);
    if (fetchErr.name === 'AbortError') {
      const err = new Error('AI upstream request timed out');
      err.status = 504;
      throw err;
    }
    const err = new Error(`AI upstream request failed: ${fetchErr.message}`);
    err.status = 502;
    throw err;
  }

  clearTimeout(timeoutId);

  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    const err = new Error(`AI upstream error ${resp.status}: ${text.slice(0, 300)}`);
    err.status = 502;
    err.upstreamStatus = resp.status;
    // 404/410 means the model itself is gone (retired / not enabled).
    if (resp.status === 404 || resp.status === 410) err.modelUnavailable = true;
    throw err;
  }

  const data = await resp.json();
  const msg = data?.choices?.[0]?.message;
  // Some NVIDIA models are "reasoning" models: the answer may be in
  // content, or (when content is null) in reasoning_content.
  const reply = (msg?.content && msg.content.trim()) || (msg?.reasoning_content && msg.reasoning_content.trim());
  if (!reply) {
    const err = new Error('Empty AI response');
    err.status = 502;
    throw err;
  }
  return reply;
}

/**
 * Chat completion that survives a retired model.
 *
 * NVIDIA answers 404/410 when a model reaches end of life (as happened with
 * meta/llama-3.1-70b-instruct). In that case the configured fallback is used
 * once, and the dead model is skipped for the rest of the process so later
 * calls do not pay for a failing round-trip.
 *
 * @param {Array<{role: string, content: string}>} messages
 * @param {string|undefined} language
 * @returns {Promise<{ reply: string, model: string }>}
 */
async function chatWithModel(messages, language) {
  const configured = modelName();
  const fallback = fallbackModelName();
  let primary = configured;

  if ((unavailableModels.has(configured) || isKnownSlow(configured)) && fallback && fallback !== configured) {
    console.warn(`AI model "${configured}" is retired or was too slow earlier; using "${fallback}". Set NVIDIA_MODEL to "${fallback}".`);
    primary = fallback;
  }

  try {
    const reply = await complete(messages, language, primary);
    return { reply, model: primary };
  } catch (err) {
    // Fail over when the model is gone (404/410) or too slow (504 timeout,
    // which happens with reasoning models that take 25-100s per answer).
    const timedOut = err.status === 504;
    if ((!err.modelUnavailable && !timedOut) || !fallback || fallback === primary) throw err;

    if (err.modelUnavailable) unavailableModels.add(configured);
    if (timedOut) slowModels.set(configured, Date.now());

    console.warn(
      `AI model "${configured}" failed (${err.modelUnavailable ? `unavailable ${err.upstreamStatus}` : 'timed out'}); ` +
      `retrying with "${fallback}". Set NVIDIA_MODEL to "${fallback}" to skip this hop.`
    );

    const reply = await complete(messages, language, fallback);
    return { reply, model: fallback };
  }
}

/**
 * Chat completion returning only the answer text.
 * @param {Array<{role: string, content: string}>} messages
 * @param {string|undefined} language
 * @returns {Promise<string>}
 */
async function chat(messages, language) {
  const { reply } = await chatWithModel(messages, language);
  return reply;
}

function randomTip() {
  return TIPS[Math.floor(Math.random() * TIPS.length)];
}

module.exports = {
  chat,
  chatWithModel,
  randomTip,
  SUGGESTED_QUESTIONS,
  modelName,
  fallbackModelName,
  DEFAULT_MODEL,
};