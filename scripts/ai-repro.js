require('dotenv').config();
const base = process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1';
const model = process.env.NVIDIA_MODEL;
const payload = {
  model,
  messages: [
    { role: 'system', content: 'You are eBlood AI. Give general advice only.' },
    { role: 'user', content: 'Can I donate today?' },
  ],
  temperature: 0.4,
  max_tokens: 900,
};
fetch(`${base}/chat/completions`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.NVIDIA_API_KEY}` },
  body: JSON.stringify(payload),
})
  .then(async (r) => {
    console.log('STATUS', r.status, 'model', model);
    const d = await r.json();
    const m = d.choices && d.choices[0] && d.choices[0].message;
    console.log('content:', JSON.stringify(m && m.content));
    console.log('reasoning:', JSON.stringify((m && m.reasoning_content || '').slice(0, 120)));
    console.log('finish:', d.choices && d.choices[0] && d.choices[0].finish_reason);
  })
  .catch((e) => console.error('ERR', e.message));