/**
 * Email service: HTTPS API (Brevo) with SMTP fallback, queue + retries,
 * daily limit, delivery log, templates and unsubscribe for non-essential mail.
 * Env: BREVO_API_KEY, BREVO_SENDER (verified), EMAIL_DAILY_LIMIT (default 300),
 *      SMTP_* (fallback), MAIL_FROM.
 */
const nodemailer = require('nodemailer');
const pool = require('../Database/pg.js').getPool();
const { renderEmail, FROM } = require('../Utils/emailTemplate');

const DAILY_LIMIT = parseInt(process.env.EMAIL_DAILY_LIMIT) || 300;
const MAX_ATTEMPTS = 5;

const smtp = require('../Utils/transporter');

function render(template, data = {}) {
  const base = { label: 'E-BLOOD', heading: 'eBlood Notification', name: data.name || '', message: data.body || '' };
  switch (template) {
    case 'event': {
      const color = data.color || '#1976d2';
      const details = [
        ['Registered name', data.userName], ['Event', data.eventName], ['Organizer', data.organizer],
        ['Day & date', data.dayDate], ['Time (Nepal)', data.time], ['Venue', data.venue],
        ['Contact', data.contact], ['What to bring', data.bring],
      ];
      const oldNew = data.oldDetails ? `Change: ${data.oldDetails} → ${data.newDetails}` : '';
      const message = [data.reason ? 'Reason: ' + data.reason : '', oldNew].filter(Boolean).join(' ');
      const button = data.viewLink ? { href: data.viewLink, text: 'View Event' } : null;
      const highlight = data.feedback ? 'Feedback requested' : '';
      return { subject: data.subject, ...renderEmail({ label: data.label || 'EVENT', heading: data.eventName || 'Event Update', name: data.userName, message, details, button, highlight, highlightKind: 'success' }) };
    }
    case 'forgot_password':
      return { subject: 'eBlood password reset code', ...renderEmail({ label: 'PASSWORD RESET', heading: 'Reset Your Password', message: `Your code is ${data.code}. It expires in 10 minutes. Ignore this email if you did not request it.`, highlight: `Code: ${data.code}`, highlightKind: 'success' }) };
    case 'donation_result':
      return { subject: 'Your eBlood donation report', ...renderEmail({ label: 'DONATION REPORT', heading: 'Your Donation Report Is Ready', message: 'Your donation report is ready. View it securely below.', button: data.link ? { href: data.link, text: 'View Report' } : null, highlight: 'Verified by eBlood medical staff', highlightKind: 'success' }) };
    case 'certificate':
      return { subject: 'Your eBlood donation certificate', ...renderEmail({ label: 'DONOR CERTIFICATE', heading: 'Your Donation Certificate', name: data.name, message: `Certificate ${data.certificateId} has been officially issued. Download it below. Thank you for saving lives.`, details: [
        ['Certificate No', data.certificateId],
        ['Blood Group & Units', `${data.bloodGroup || ''} • ${data.units || 1} Unit (${data.component || 'Whole Blood'})`],
        ['Donation Date', data.donationDate],
        ['Verification ID', data.verificationCode || data.certificateId],
      ], button: data.link ? { href: data.link, text: 'Download Certificate' } : null, highlight: 'Thank you for saving lives', highlightKind: 'success' }) };
    default:
      return { subject: data.subject || 'eBlood notification', ...renderEmail({ label: 'NOTIFICATION', heading: data.heading || 'eBlood Notification', name: data.name, message: data.body || '', button: data.link ? { href: data.link, text: data.buttonText || 'View' } : null }) };
  }
}

function logoDataUri() {
  try {
    const b = require('fs').readFileSync(require('path').join(__dirname, '..', 'assets', 'eblood-logo.png'));
    return 'data:image/png;base64,' + b.toString('base64');
  } catch { return ''; }
}

function logoDataUri() {
  try {
    const b = require('fs').readFileSync(require('path').join(__dirname, '..', 'assets', 'eblood-logo.png'));
    return 'data:image/png;base64,' + b.toString('base64');
  } catch { return ''; }
}

async function sendNow(to, subject, html, text, attachments) {
  if (process.env.BREVO_API_KEY) {
    const inlineHtml = html.replace(/cid:eblood-logo/g, logoDataUri());
    const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'api-key': process.env.BREVO_API_KEY },
      body: JSON.stringify({
        sender: { email: process.env.BREVO_SENDER || process.env.MAIL_FROM, name: 'eBlood' },
        to: [{ email: to }],
        subject,
        htmlContent: inlineHtml,
        textContent: text || undefined,
      }),
    });
    if (!resp.ok) throw new Error('Brevo ' + resp.status + ': ' + (await resp.text()).slice(0, 200));
    return 'BREVO';
  }
  await smtp.sendMail({ from: FROM, to, subject, html, text, attachments });
  return 'SMTP';
}

// Enqueue an email. essential=true bypasses unsubscribe.
async function enqueue({ to, subject, template, data, essential, dedupeKey }) {
  const r = render(template, { ...data, subject, email: to });
  await pool.query(
    `INSERT INTO email_queue (to_email, subject, template, data, essential, dedupe_key)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
    [to, r.subject, template || null, JSON.stringify({ html: r.html, text: r.text }), essential ? 1 : 0, dedupeKey || null]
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
      const provider = await sendNow(job.to_email, job.subject, (job.data || {}).html || '', (job.data || {}).text || '');
      await pool.query(`UPDATE email_queue SET status='SENT', attempts=attempts+1 WHERE id=$1`, [job.id]);
      await pool.query(`INSERT INTO email_log (to_email, subject, template, status, provider, dedupe_key) VALUES ($1,$2,$3,'SENT',$4,$5) ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`, [job.to_email, job.subject, job.template, provider, job.dedupe_key]);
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
  processReminders().catch((e) => console.error('reminder worker error:', e.message));
  setInterval(() => {
    processQueue().catch((e) => console.error('email worker error:', e.message));
    processReminders().catch((e) => console.error('reminder worker error:', e.message));
  }, 15000);
}

// Send due event reminders; skip/cancel for cancelled events or registrations.
async function processReminders() {
  const due = await pool.query(
    `SELECT * FROM event_reminders WHERE status='SCHEDULED' AND remind_at <= CURRENT_TIMESTAMP ORDER BY id LIMIT 50`
  );
  for (const rem of due.rows) {
    const ev = await pool.query('SELECT title, date, start_time, end_time, venue, organizer, status FROM events WHERE event_id=$1', [rem.event_id]);
    const reg = await pool.query('SELECT status FROM camp_registrations WHERE event_id=$1 AND user_id=$2', [rem.event_id, rem.user_id]);
    const cancelled = !ev.rows.length || ev.rows[0].status === 'CANCELLED' || (reg.rows.length && reg.rows[0].status === 'CANCELLED');
    if (cancelled) {
      await pool.query(`UPDATE event_reminders SET status='CANCELLED' WHERE id=$1`, [rem.id]);
      continue;
    }
    const e = ev.rows[0];
    const data = {
      color: '#1976d2', label: 'REMINDER', subject: 'Reminder: ' + e.title,
      userName: rem.email, eventName: e.title, organizer: e.organizer,
      dayDate: new Date(e.date).toISOString().slice(0, 10), time: `${e.start_time || ''} - ${e.end_time || ''}`,
      venue: e.venue, viewLink: `${process.env.APP_BASE_URL}/events/${rem.event_id}`, mapLink: '#',
    };
    await enqueue({ to: rem.email, template: 'event', data, essential: true, dedupeKey: `rem:${rem.event_id}:${rem.user_id}:${rem.kind}` });
    await pool.query(`UPDATE event_reminders SET status='SENT' WHERE id=$1`, [rem.id]);
  }
}

module.exports = { enqueue, sendNow, processQueue, processReminders, startWorker, isUnsubscribed, render, DAILY_LIMIT };