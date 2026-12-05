/**
 * Email service: HTTPS API (Brevo) with SMTP fallback, queue + retries,
 * daily limit, delivery log, templates and unsubscribe for non-essential mail.
 * Env: BREVO_API_KEY, BREVO_SENDER (verified), EMAIL_DAILY_LIMIT (default 300),
 *      SMTP_* (fallback), MAIL_FROM.
 */
const nodemailer = require('nodemailer');
const pool = require('../Database/pg.js').getPool();
const { renderEmail, renderCertificateEmail, FROM } = require('../Utils/emailTemplate');

const DAILY_LIMIT = parseInt(process.env.EMAIL_DAILY_LIMIT) || 300;
const MAX_ATTEMPTS = 5;

const smtp = require('../Utils/transporter');

function render(template, data = {}) {
  const base = { label: 'E-BLOOD', heading: 'eBlood Notification', name: data.name || '', message: data.body || '' };
  switch (template) {
    case 'welcome':
      return { subject: 'Welcome to eBlood – One Drop. One Hope.', ...renderEmail({ label: 'WELCOME', heading: 'Welcome to eBlood – One Drop. One Hope.', name: data.name, message: data.message || `Welcome to eBlood!\n\nThank you for joining a community committed to saving lives.\n\nThrough eBlood, you can connect with blood donors, discover donation camps, request blood and contribute to a stronger blood donation network.\n\nEvery drop matters. Your willingness to help could give someone another chance at life.\n\nOne Drop. One Hope.\n\nThe eBlood Team.`, highlight: 'Start your journey by verifying your email.', highlightKind: 'success', button: data.verificationUrl ? { href: data.verificationUrl, text: 'Verify Email' } : null }) };
    case 'email_verification':
      return { subject: 'Verify Your Email - eBlood', ...renderEmail({ label: 'EMAIL VERIFICATION', heading: 'Verify Your Email Address', name: data.name, message: 'Please click the button below to verify your email address and activate your account.', button: data.verificationUrl ? { href: data.verificationUrl, text: 'Verify Email' } : null, highlight: 'This link will expire in 24 hours', highlightKind: 'success' }) };
    case 'password_reset':
      return { subject: 'Password Reset - eBlood', ...renderEmail({ label: 'PASSWORD RESET', heading: 'Reset Your Password', name: data.name, message: 'We received a request to reset your password. Click the button below to create a new password.', button: data.resetUrl ? { href: data.resetUrl, text: 'Reset Password' } : null, highlight: 'This link will expire in 1 hour', highlightKind: 'success' }) };
    case 'event':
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
    case 'forgot_password':
      return { subject: 'eBlood password reset code', ...renderEmail({ label: 'PASSWORD RESET', heading: 'Reset Your Password', message: `Your code is ${data.code}. It expires in 10 minutes. Ignore this email if you did not request it.`, highlight: `Code: ${data.code}`, highlightKind: 'success' }) };
    case 'donation_result':
      return { subject: 'Your eBlood donation report', ...renderEmail({ label: 'DONATION REPORT', heading: 'Your Donation Report Is Ready', message: 'Your donation report is ready. View it securely below.', button: data.link ? { href: data.link, text: 'View Report' } : null, highlight: 'Verified by eBlood medical staff', highlightKind: 'success' }) };
    case 'certificate':
      return { subject: 'Your eBlood donation certificate', ...renderCertificateEmail(data) };
    case 'pickup_confirmed':
      return { subject: 'eBlood – Blood Delivery Pickup Confirmed', ...renderEmail({ label: 'PICKUP CONFIRMED', heading: 'Blood Delivery Pickup Confirmed', name: data.recipientName, message: `The blood delivery for request ${data.requestId} has been picked up and is now in transit.`, details: [
        ['Delivery ID', data.deliveryId],
        ['Blood Request ID', data.requestId],
        ['Blood Group', data.bloodGroup],
        ['Component', data.component],
        ['Quantity', `${data.quantity} unit(s)`],
        ['Pickup Location', data.pickupLocation],
        ['Destination', data.destination],
        ['Pickup Date & Time', data.pickupDateTime],
        ['Driver', data.driverName || 'Assigned'],
        ['Current Status', data.status]
      ], highlight: 'Delivery is in progress', highlightKind: 'success' }) };
    case 'blood_dispatched':
      return { subject: 'eBlood – Blood Dispatched', ...renderEmail({ label: 'BLOOD DISPATCHED', heading: 'Blood Dispatched for Delivery', name: data.recipientName, message: `The blood units for request ${data.requestId} have been dispatched from the blood bank.`, details: [
        ['Delivery ID', data.deliveryId],
        ['Blood Request ID', data.requestId],
        ['Blood Group', data.bloodGroup],
        ['Component', data.component],
        ['Quantity', `${data.quantity} unit(s)`],
        ['Blood Bank', data.bloodBankName],
        ['Destination', data.destination],
        ['Estimated Delivery', data.eta]
      ], highlight: 'Track delivery in the app', highlightKind: 'success' }) };
    case 'blood_delivered':
      return { subject: 'eBlood – Blood Delivered', ...renderEmail({ label: 'BLOOD DELIVERED', heading: 'Blood Successfully Delivered', name: data.recipientName, message: `The blood delivery for request ${data.requestId} has been successfully delivered.`, details: [
        ['Delivery ID', data.deliveryId],
        ['Blood Request ID', data.requestId],
        ['Blood Group', data.bloodGroup],
        ['Component', data.component],
        ['Quantity', `${data.quantity} unit(s)`],
        ['Delivered To', data.destination],
        ['Delivery Date & Time', data.deliveryDateTime],
        ['Received By', data.receivedBy]
      ], highlight: 'Request completed successfully', highlightKind: 'success' }) };
    case 'request_completed':
      return { subject: 'eBlood – Blood Request Completed', ...renderEmail({ label: 'REQUEST COMPLETED', heading: 'Blood Request Completed', name: data.recipientName, message: `Your blood request ${data.requestId} has been completed.`, details: [
        ['Request ID', data.requestId],
        ['Patient Name', data.patientName],
        ['Blood Group', data.bloodGroup],
        ['Component', data.component],
        ['Units', `${data.quantity} unit(s)`],
        ['Completed Date', data.completedDate]
      ], highlight: 'Thank you for using eBlood', highlightKind: 'success' }) };
    case 'camp_registration':
      return { subject: 'eBlood – Camp Registration Confirmed', ...renderEmail({ label: 'CAMP REGISTRATION', heading: 'Camp Registration Confirmed', name: data.name, message: `You have successfully registered for the donation camp "${data.campTitle}".`, details: [
        ['Camp', data.campTitle],
        ['Date', data.campDate],
        ['Time', data.campTime],
        ['Venue', data.campVenue],
        ['Registration ID', data.registrationId]
      ], button: data.viewLink ? { href: data.viewLink, text: 'View Camp Details' } : null, highlight: 'We look forward to seeing you there!', highlightKind: 'success' }) };
    case 'camp_reminder':
      return { subject: 'eBlood – Donation Camp Reminder', ...renderEmail({ label: 'CAMP REMINDER', heading: 'Upcoming Donation Camp Reminder', name: data.name, message: `This is a reminder for the donation camp "${data.campTitle}" you registered for.`, details: [
        ['Camp', data.campTitle],
        ['Date', data.campDate],
        ['Time', data.campTime],
        ['Venue', data.campVenue]
      ], button: data.viewLink ? { href: data.viewLink, text: 'View Camp Details' } : null, highlight: 'Please arrive on time and bring your ID', highlightKind: 'success' }) };
    case 'org_approval':
      return { subject: `eBlood – ${data.orgType} ${data.action}`, ...renderEmail({ label: data.action === 'APPROVED' ? 'APPROVAL' : 'REJECTION', heading: `${data.orgType} ${data.action}`, name: data.contactPerson, message: data.action === 'APPROVED' ? `Congratulations! Your ${data.orgType.toLowerCase()} registration has been approved. You can now log in and access all features.` : `We regret to inform you that your ${data.orgType.toLowerCase()} registration has been rejected.`, details: [
        ['Organization', data.orgName],
        ['Registration Number', data.regNumber],
        ['Status', data.action],
        ['Reason', data.reason || 'N/A']
      ], highlight: data.action === 'APPROVED' ? 'You can now log in to your account' : 'You may resubmit with corrections', highlightKind: data.action === 'APPROVED' ? 'success' : 'error' }) };
    case 'donor_invite':
      return { subject: 'eBlood – Urgent Blood Donation Request', ...renderEmail({ label: 'DONOR INVITATION', heading: 'Urgent Blood Donation Request', name: data.donorName, message: `A patient urgently needs ${data.bloodGroup} ${data.component}. You have been identified as a compatible donor.`, details: [
        ['Blood Group', data.bloodGroup],
        ['Component', data.component],
        ['Units Needed', data.units],
        ['Hospital', data.hospital],
        ['Location', data.location],
        ['Urgency', data.urgency],
        ['Response Deadline', data.responseDeadline]
      ], button: data.responseLink ? { href: data.responseLink, text: 'Respond Now' } : null, highlight: 'Your donation could save a life', highlightKind: 'success' }) };
    case 'donor_match':
      return { subject: 'eBlood – Compatible Donor Found', ...renderEmail({ label: 'DONOR MATCH', heading: 'Compatible Donor Found', name: data.requesterName, message: `A compatible donor has been found for blood request ${data.requestId}.`, details: [
        ['Request ID', data.requestId],
        ['Blood Group', data.bloodGroup],
        ['Component', data.component],
        ['Units Needed', data.units],
        ['Donor Name', data.donorName],
        ['Donor Contact', data.donorContact]
      ], highlight: 'Contact the donor to schedule donation', highlightKind: 'success' }) };
    case 'certificate_issued':
      return { subject: 'eBlood – Donation Certificate Issued', ...renderEmail({ label: 'CERTIFICATE', heading: 'Donation Certificate Issued', name: data.donorName, message: `Your donation certificate has been issued for your recent donation.`, details: [
        ['Certificate ID', data.certificateId],
        ['Blood Group', data.bloodGroup],
        ['Component', data.component],
        ['Units', data.units],
        ['Donation Date', data.donationDate]
      ], button: data.downloadLink ? { href: data.downloadLink, text: 'Download Certificate' } : null, highlight: 'Thank you for saving lives!', highlightKind: 'success' }) };
    case 'security_alert':
      return { subject: 'eBlood – Security Alert', ...renderEmail({ label: 'SECURITY ALERT', heading: 'Account Security Alert', name: data.name, message: data.message, details: [
        ['Time', data.time],
        ['IP Address', data.ip],
        ['Location', data.location],
        ['Device', data.device]
      ], highlight: 'If this was not you, please secure your account immediately', highlightKind: 'error' }) };
    case 'admin_otp':
      return { subject: 'eBlood – Admin Login OTP', ...renderEmail({ label: 'ADMIN OTP', heading: 'Admin Login Verification Code', name: data.name, message: `Your one-time verification code for admin login is:`, details: [
        ['Verification Code', data.code],
        ['Expires In', '5 minutes'],
        ['Login Time', data.time],
        ['IP Address', data.ip]
      ], highlight: 'Do not share this code with anyone. eBlood will never ask for your OTP.', highlightKind: 'success' }) };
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
  const fs = require('fs');
  const path = require('path');
  const logoPath = path.join(__dirname, '..', 'assets', 'eblood-logo.png');
  const atts = (attachments || []).slice();
  if (fs.existsSync(logoPath) && !atts.some((a) => a.cid === 'eblood-logo')) atts.push({ filename: 'eblood-logo.png', path: logoPath, cid: 'eblood-logo' });
  await smtp.sendMail({ from: FROM, to, subject, html, text, attachments: atts });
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

// Send email immediately (bypass queue)
async function sendImmediate({ to, subject, template, data }) {
  const r = render(template, { ...data, subject, email: to });
  const provider = await sendNow(to, r.subject, r.html, r.text);
  await pool.query(`INSERT INTO email_log (to_email, subject, template, status, provider) VALUES ($1,$2,$3,'SENT',$4)`, [to, r.subject, template, provider]);
  return { provider };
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
  try {
    if (await sentToday() >= DAILY_LIMIT) return;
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
  } catch (e) {
    console.error('processQueue DB error:', e.message);
  }
}

async function processReminders() {
  let client;
  try {
    client = await pool.connect();
    const due = await client.query(
      `SELECT * FROM event_reminders WHERE status='SCHEDULED' AND remind_at <= CURRENT_TIMESTAMP ORDER BY id LIMIT 50`
    );
    
    if (due.rows.length === 0) return;

    // Get all camp details in one query
    const campIds = due.rows.map(r => r.event_id);
    const campPlaceholders = campIds.map((_, i) => `$${i + 1}`).join(',');
    const campsResult = await client.query(
      `SELECT c.camp_id, c.title, c.camp_date as date, c.start_time, c.end_time, c.venue, 
              c.status, u.full_name as organizer
       FROM donation_camps c
       LEFT JOIN users u ON u.user_id = c.organizer_id
       WHERE c.camp_id IN (${campPlaceholders})`,
      campIds
    );
    const campsById = new Map(campsResult.rows.map(c => [c.camp_id, c]));

    // Get all registration statuses in one query
    const regConditions = due.rows.map((r, i) => `($${i * 2 + 1}, $${i * 2 + 2})`).join(' OR ');
    const regParams = due.rows.flatMap(r => [r.event_id, r.user_id]);
    const regResult = await client.query(
      `SELECT event_id, user_id, status FROM camp_registrations WHERE (event_id, user_id) IN (${regConditions})`,
      regParams
    );
    const regMap = new Map(regResult.rows.map(r => [`${r.event_id}:${r.user_id}`, r.status]));

    // Process reminders
    for (const rem of due.rows) {
      const camp = campsById.get(rem.event_id);
      const regStatus = regMap.get(`${rem.event_id}:${rem.user_id}`);
      const cancelled = !camp || camp.status === 'CANCELLED' || regStatus === 'CANCELLED';
      
      if (cancelled) {
        await client.query(`UPDATE event_reminders SET status='CANCELLED' WHERE id=$1`, [rem.id]);
        continue;
      }

      const e = camp;
      const data = {
        color: '#1976d2', label: 'REMINDER', subject: 'Reminder: ' + e.title,
        userName: rem.email, eventName: e.title, organizer: e.organizer,
        dayDate: new Date(e.date).toISOString().slice(0, 10), time: `${e.start_time || ''} - ${e.end_time || ''}`,
         venue: e.venue, viewLink: `${process.env.APP_BASE_URL}/camps/${rem.event_id}`, mapLink: '#',
      };
      
      // Release client before enqueue (which does its own DB operations)
      client.release();
      client = null;
      
      await enqueue({ to: rem.email, template: 'event', data, essential: true, dedupeKey: `rem:${rem.event_id}:${rem.user_id}:${rem.kind}` });
      
      // Re-acquire client for update
      client = await pool.connect();
      await client.query(`UPDATE event_reminders SET status='SENT' WHERE id=$1`, [rem.id]);
    }
  } catch (e) {
    console.error('processReminders DB error:', e.message);
  } finally {
    if (client) {
      try { await client.release(); } catch (err) {}
    }
  }
}

let started = false;
function startWorker() {
  if (started) return;
  started = true;
  processQueue().catch((e) => console.error('email worker init error:', e.message));
  processReminders().catch((e) => console.error('reminder worker init error:', e.message));
  setInterval(() => {
    processQueue().catch((e) => console.error('email worker error:', e.message));
    processReminders().catch((e) => console.error('reminder worker error:', e.message));
  }, 15000);
}

module.exports = {
  enqueue,
  sendImmediate,
  sendNow,
  processQueue,
  processReminders,
  startWorker,
  isUnsubscribed,
  render,
  sentToday,
  DAILY_LIMIT,
};