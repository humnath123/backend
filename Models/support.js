const { query } = require('../Database/pg.js');
const { httpError } = require('../Utils/httpError');

/**
 * Support centre, feedback and FAQ data access.
 *
 * Tickets are always read and written through a user_id filter, except for the
 * admin queue which is used by the admin router (role checked there).
 */

const TICKET_SELECT = `
  SELECT t.id, t.user_id, t.category, t.subject, t.description, t.status, t.priority,
         t.assigned_to, t.created_at, t.updated_at,
         u.full_name AS user_name, u.email AS user_email
  FROM support_tickets t
  LEFT JOIN users u ON u.user_id = t.user_id
`;

async function createTicket(userId, { category, subject, description, priority }) {
  const r = await query(
    `INSERT INTO support_tickets (user_id, category, subject, description, priority)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, category, subject, description, status, priority, created_at`,
    [userId, category, subject, description, priority]
  );
  return r.rows[0];
}

async function listTickets(userId, { limit, offset, status }) {
  const params = [userId];
  let where = 'WHERE t.user_id = $1';
  if (status) {
    params.push(status);
    where += ` AND t.status = $${params.length}`;
  }

  const total = await query(`SELECT COUNT(*)::int AS total FROM support_tickets t ${where}`, params);
  params.push(limit, offset);
  const rows = await query(
    `${TICKET_SELECT} ${where} ORDER BY t.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

async function getTicket(userId, ticketId) {
  const r = await query(`${TICKET_SELECT} WHERE t.id = $1 AND t.user_id = $2`, [ticketId, userId]);
  if (!r.rows.length) throw httpError(404, 'Ticket not found.');

  const messages = await query(
    `SELECT m.id, m.sender_user_id, m.body, m.is_staff_reply, m.created_at, u.full_name AS sender_name
     FROM support_ticket_messages m
     LEFT JOIN users u ON u.user_id = m.sender_user_id
     WHERE m.ticket_id = $1
     ORDER BY m.created_at`,
    [ticketId]
  );

  return { ...r.rows[0], messages: messages.rows };
}

async function addMessage(userId, ticketId, body, { isStaff = false } = {}) {
  const owned = await query('SELECT id, status FROM support_tickets WHERE id = $1 AND user_id = $2', [ticketId, userId]);
  if (!owned.rows.length) throw httpError(404, 'Ticket not found.');

  const ticket = owned.rows[0];
  if (ticket.status === 'CLOSED') throw httpError(409, 'This ticket is closed. Open a new one if you still need help.');

  const r = await query(
    `INSERT INTO support_ticket_messages (ticket_id, sender_user_id, body, is_staff_reply)
     VALUES ($1, $2, $3, $4)
     RETURNING id, ticket_id, sender_user_id, body, is_staff_reply, created_at`,
    [ticketId, userId, body, isStaff]
  );

  // A user reply reopens a resolved ticket, because they clearly still need help.
  await query(
    `UPDATE support_tickets
     SET updated_at = CURRENT_TIMESTAMP,
         status = CASE WHEN status = 'RESOLVED' AND $2::boolean = false THEN 'OPEN' ELSE status END
     WHERE id = $1`,
    [ticketId, isStaff]
  );

  return r.rows[0];
}

async function setStatus(userId, ticketId, { status, assignedTo }) {
  const params = [status, ticketId, userId];
  let extra = '';
  if (assignedTo !== undefined) {
    params.push(assignedTo);
    extra = `, assigned_to = $${params.length}`;
  }

  const r = await query(
    `UPDATE support_tickets
     SET status = $1, updated_at = CURRENT_TIMESTAMP${extra}
     WHERE id = $2 AND user_id = $3
     RETURNING id, status, assigned_to, updated_at`,
    params
  );
  if (!r.rowCount) throw httpError(404, 'Ticket not found.');
  return r.rows[0];
}

async function addStaffMessage(ticketId, staffUserId, body) {
  const ticket = await query('SELECT id, status FROM support_tickets WHERE id = $1', [ticketId]);
  if (!ticket.rows.length) throw httpError(404, 'Ticket not found.');
  if (ticket.rows[0].status === 'CLOSED') throw httpError(409, 'This ticket is closed.');

  const r = await query(
    `INSERT INTO support_ticket_messages (ticket_id, sender_user_id, body, is_staff_reply)
     VALUES ($1, $2, $3, TRUE)
     RETURNING id, ticket_id, sender_user_id, body, is_staff_reply, created_at`,
    [ticketId, staffUserId, body]
  );

  await query(
    `UPDATE support_tickets
     SET status = CASE WHEN status = 'OPEN' THEN 'IN_PROGRESS' ELSE status END,
         assigned_to = COALESCE(assigned_to, $2),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1`,
    [ticketId, staffUserId]
  );

  return r.rows[0];
}

// ------------------------------------------------------------------ admin ---

async function adminQueue({ limit, offset, status }) {
  const params = [];
  let where = 'WHERE 1 = 1';
  if (status) {
    params.push(status);
    where += ` AND t.status = $${params.length}`;
  }

  const total = await query(`SELECT COUNT(*)::int AS total FROM support_tickets t ${where}`, params);
  params.push(limit, offset);
  const rows = await query(
    `${TICKET_SELECT} ${where}
     ORDER BY CASE t.priority WHEN 'URGENT' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'NORMAL' THEN 2 ELSE 3 END,
              t.created_at
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: rows.rows, total: total.rows[0].total };
}

async function escalate(ticketId, adminId, reason) {
  const ticket = await query('SELECT id FROM support_tickets WHERE id = $1', [ticketId]);
  if (!ticket.rows.length) throw httpError(404, 'Ticket not found.');

  const r = await query(
    `INSERT INTO complaint_escalations (ticket_id, escalated_by, reason)
     VALUES ($1, $2, $3)
     RETURNING id, ticket_id, reason, created_at`,
    [ticketId, adminId, reason]
  );

  await query(
    `UPDATE support_tickets SET priority = 'URGENT', status = 'IN_PROGRESS', updated_at = CURRENT_TIMESTAMP
     WHERE id = $1`,
    [ticketId]
  );

  return r.rows[0];
}

// --------------------------------------------------------------- feedback ---

async function createFeedback(userId, { rating, comment, screen }) {
  const r = await query(
    `INSERT INTO feedback_entries (user_id, rating, comment, screen)
     VALUES ($1, $2, $3, $4)
     RETURNING id, rating, comment, screen, created_at`,
    [userId, rating, comment || null, screen || null]
  );
  return r.rows[0];
}

async function feedbackSummary() {
  const r = await query(
    `SELECT COUNT(*)::int AS responses,
            ROUND(AVG(rating)::numeric, 2) AS average_rating,
            COUNT(*) FILTER (WHERE rating <= 2)::int AS low_ratings
     FROM feedback_entries`
  );
  return r.rows[0];
}

// -------------------------------------------------------------------- faq ---

async function listFaq({ locale = 'en', category }) {
  const params = [locale];
  let where = 'WHERE is_active = TRUE AND locale = $1';
  if (category) {
    params.push(category);
    where += ` AND category = $${params.length}`;
  }

  const r = await query(
    `SELECT id, category, question, answer, display_order
     FROM faq_entries ${where}
     ORDER BY display_order, id`,
    params
  );
  return r.rows;
}

module.exports = {
  createTicket,
  listTickets,
  getTicket,
  addMessage,
  addStaffMessage,
  setStatus,
  adminQueue,
  escalate,
  createFeedback,
  feedbackSummary,
  listFaq,
};
