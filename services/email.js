/**
 * Email service: HTTPS API (Brevo) with SMTP fallback, queue + retries,
 * daily limit, delivery log, templates and unsubscribe for non-essential mail.
 * Env: BREVO_API_KEY, BREVO_SENDER (verified), EMAIL_DAILY_LIMIT (default 300),
 *      SMTP_* (fallback), MAIL_FROM.
 */
const nodemailer = require('nodemailer');
const pool = require('../Database/pg.js').getPool();

const DAILY_LIMIT = parseInt(process.env.EMAIL_DAILY_LIMIT) || 300;
const MAX_ATTEMPTS = 5;

const smtp = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT) || 587,
  secure: process.env.SMTP_SECURE === 'true',
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
});

function render(template, data = {}) {
  const brand = (inner) => `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto"><h2 style="color:#e53935">eBlood</h2>${inner}<p style="color:#999;font-size:12px">You receive this because it is essential to your eBlood account. <a href="${process.env.APP_BASE_URL}/unsubscribe?email=${encodeURIComponent(data.email || '')}">Unsubscribe</a> from non-essential mail.</p></div>`;
  switch (template) {
    case 'forgot_password':
      return { subject: 'eBlood password reset code', html: brand(`<p>Your code is <b style="font-size:24px">${data.code}</b>. Expires in 10 minutes. Ignore this email if you did not request it.</p>`) };
    case 'donation_result':
      return { subject: 'Your eBlood donation report', html: brand(`<p>Your donation report is ready. <a href="${data.link}">View securely</a>.</p>`) };
    case 'certificate':
      return { subject: 'Your eBlood donation certificate', html: brand(`<p>Certificate ${data.certificateId} issued. <a href="${data.link}">Download</a>.</p>`) };
    default:
      return { subject: data.subject || 'eBlood notification', html: brand(`<p>${data.body || ''}</p>`) };
  }
}

async function sendNow(to, subject, html) {
  if (process.env.BREVO_API_KEY) {
    const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'api-key': process.env.BREVO_API_KEY },
      body: JSON.stringify({
        sender: { email: process.env.BREVO_SENDER || process.env.MAIL_FROM, name: 'eBlood' },
        to: [{ email: to }],
        subject,
        htmlContent: html,
      }),
    });
    if (!resp.ok) throw new Error('Brevo ' + resp.status + ': ' + (await resp.text()).slice(0, 200));
    return 'BREVO';
  }
  await smtp.sendMail({ from: process.env.MAIL_FROM, to, subject, html });
  return 'SMTP';
}

// Enqueue an email. essential=true bypasses unsubscribe.
async function enqueue({ to, subject, template, data, essential }) {
  const { subject: s, html } = render(template, { ...data, subject, email: to });
  await pool.query(
    `INSERT INTO email_queue (to_email, subject, template, data, essential) VALUES ($1,$2,$3,$4,$5)`,
    [to, s, template || null, JSON.stringify({ html }), essential ? 1 : 0]
  );
}

async function isUnsubscribed(email) {
  const r = await pool.query('SELECT 1 FROM email_unsubscribe WHERE email = $1', [email]);
  return r.rows.length > 0;
}

async function sentToday() {
  const r = await pool.query(`SELECT COUNT(*)::int c FROM email_log WHERE status='SENT' AND created_at >= date_trunc('day', CURRENT_TIMESTAMP)`);
  return r.rows[0].c;
}

async function processQueue() {
  if (await sentToday() >= DAILY_LIMIT) return; // hold until tomorrow
  const q = await pool.query(
    `SELECT * FROM email_queue WHERE status='QUEUED' AND available_at <= CURRENT_TIMESTAMP ORDER BY id ASC LIMIT 20`
  );
  for (const job of q.rows) {
    if (!job.essential && await isUnsubscribed(job.to_email)) {
      await pool.query(`UPDATE email_queue SET status='SKIPPED' WHERE id=$1`, [job.id]);
      continue;
    }
    try {
      const provider = await sendNow(job.to_email, job.subject, (job.data || {}).html || '');
      await pool.query(`UPDATE email_queue SET status='SENT', attempts=attempts+1 WHERE id=$1`, [job.id]);
      await pool.query(`INSERT INTO email_log (to_email, subject, template, status, provider) VALUES ($1,$2,$3,'SENT',$4)`, [job.to_email, job.subject, job.template, provider]);
    } catch (e) {
      const attempts = job.attempts + 1;
      const status = attempts >= MAX_ATTEMPTS ? 'FAILED' : 'QUEUED';
      const backoff = new Date(Date.now() + Math.min(60000 * attempts, 3600000));
      await pool.query(`UPDATE email_queue SET status=$1, attempts=$2, available_at=$3, last_error=$4 WHERE id=$5`, [status, attempts, backoff, e.message.slice(0, 300), job.id]);
      await pool.query(`INSERT INTO email_log (to_email, subject, template, status, provider, error) VALUES ($1,$2,$3,$4,'ERROR',$5)`, [job.to_email, job.subject, job.template, status, e.message.slice(0, 300)]);
    }
  }
}

let started = false;
function startWorker() {
  if (started) return;
  started = true;
  processQueue().catch((e) => console.error('email worker error:', e.message));
  setInterval(() => processQueue().catch((e) => console.error('email worker error:', e.message)), 15000);
}

module.exports = { enqueue, sendNow, processQueue, startWorker, isUnsubscribed, render, DAILY_LIMIT };