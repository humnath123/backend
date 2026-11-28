const pool = require('../Database/pg.js').getPool();
const email = require('./email');

const COLORS = {
  APPLICATION_RECEIVED: '#1976d2', EVENT_CONFIRMED: '#2e7d32', APPLICATION_NOT_APPROVED: '#c62828',
  WAITLIST: '#f9a825', SPOT_AVAILABLE: '#2e7d32', NEW_APPLICANT: '#1976d2',
  REGISTRATION_CANCELLED: '#f9a825', EVENT_PUBLISHED: '#1976d2', EVENT_UPDATED: '#f9a825',
  EVENT_CANCELLED: '#c62828', REMINDER: '#1976d2', THANK_YOU: '#2e7d32', WE_MISSED_YOU: '#1976d2',
  CERTIFICATE_READY: '#2e7d32', PARTNER_REQUEST: '#1976d2', EVENT_REVIEW: '#c62828', EVENT_SUMMARY: '#2e7d32',
};

async function notify(userId, title, body) {
  try { await pool.query(`INSERT INTO notifications (user_id, type, title, body) VALUES ($1,'EVENT',$2,$3)`, [userId, title, body]); } catch (_) {}
}

function eventData(event, userName, extra = {}) {
  return {
    color: COLORS[extra.type] || '#1976d2',
    label: extra.type,
    subject: extra.subject || `${extra.type}: ${event.title}`,
    userName, eventName: event.title, organizer: event.organizer,
    dayDate: event.date ? new Date(event.date).toISOString().slice(0, 10) : '',
    time: `${event.start_time || ''} - ${event.end_time || ''}`,
    venue: event.venue, contact: event.contact_phone,
    viewLink: `${process.env.APP_BASE_URL}/events/${event.event_id}`,
    mapLink: event.GPS ? `https://maps.google.com/?q=${event.GPS}` : '#',
    qr: extra.qr, reason: extra.reason, oldDetails: extra.oldDetails, newDetails: extra.newDetails,
    feedback: `${process.env.APP_BASE_URL}/events/${event.event_id}/feedback`,
  };
}

async function send(type, event, user, extra = {}) {
  const data = eventData(event, user.email || user.full_name, { type, ...extra });
  const dedupeKey = `${type}:${event.event_id}:${user.user_id || user.email}`;
  await email.enqueue({ to: user.email, template: 'event', data, essential: ['EVENT_CONFIRMED','EVENT_CANCELLED','EVENT_UPDATED','REMINDER'].includes(type), dedupeKey });
  await notify(user.user_id, data.subject, `${event.title} on ${data.dayDate} at ${data.venue || ''}`);
}

async function scheduleReminders(event, user) {
  const base = new Date(event.date);
  const dayBefore = new Date(base.getTime() - 24 * 3600 * 1000);
  const morning = new Date(base); morning.setUTCHours(0, 0, 0, 0); // ~ morning NPT approx
  for (const [kind, at] of [['DAY_BEFORE', dayBefore], ['MORNING', morning]]) {
    await pool.query(
      `INSERT INTO event_reminders (event_id, user_id, email, remind_at, kind) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (event_id, user_id, kind) DO NOTHING`,
      [event.event_id, user.user_id, user.email, at, kind]
    );
  }
}

async function cancelReminders(eventId, userId) {
  await pool.query(`UPDATE event_reminders SET status='CANCELLED' WHERE event_id=$1 AND user_id=$2 AND status='SCHEDULED'`, [eventId, userId]);
}

module.exports = { send, scheduleReminders, cancelReminders, COLORS };