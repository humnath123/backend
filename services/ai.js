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
 * Model name currently configured for NVIDIA calls.
 * Stored on each AI message so history records which model produced it.
 * @returns {string}
 */
function modelName() {
  return process.env.NVIDIA_MODEL || 'mistralai/mistral-large-4-1t-a52b';
}

async function chat(messages, language) {
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) {
    const err = new Error('AI service is not configured');
    err.status = 503;
    throw err;
  }

  const baseUrl = process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1';
  const model = modelName();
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

function randomTip() {
  return TIPS[Math.floor(Math.random() * TIPS.length)];
}

module.exports = { chat, randomTip, SUGGESTED_QUESTIONS, modelName };