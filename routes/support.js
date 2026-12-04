const express = require('express');
const router = express.Router();

const { auth } = require('../Middleware/auth');
const { validateQuery, validateBody, validateParams } = require('../Middleware/validate');
const V = require('../Validators/dashboards');
const Support = require('../Models/support');
const { ok, paged, parsePaging, handle } = require('../Utils/responses');

/**
 * Support centre, feedback and FAQ.
 * Mounted at /api. Tickets are always filtered by the caller's user id.
 */

router.get(
  '/support/tickets',
  auth,
  validateQuery(V.pagingQuery),
  handle(async (req, res) => {
    const page = parsePaging(req);
    const result = await Support.listTickets(req.user.id, {
      ...page,
      status: (req.validated.query || {}).status,
    });

    paged(res, result.rows.map((row) => ({
      id: row.id,
      category: row.category,
      subject: row.subject,
      status: row.status,
      priority: row.priority,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    })), { ...page, total: result.total }, 'Tickets retrieved');
  })
);

router.post(
  '/support/tickets',
  auth,
  validateBody(V.ticketBody),
  handle(async (req, res) => {
    const row = await Support.createTicket(req.user.id, req.body);
    ok(res, row, 'Ticket created', 201);
  })
);

router.get(
  '/support/tickets/:id',
  auth,
  validateParams(V.idParam),
  handle(async (req, res) => {
    const ticket = await Support.getTicket(req.user.id, req.validated.params.id);
    ok(res, ticket, 'Ticket retrieved');
  })
);

router.post(
  '/support/tickets/:id/messages',
  auth,
  validateParams(V.idParam),
  validateBody(V.ticketMessageBody),
  handle(async (req, res) => {
    const row = await Support.addMessage(req.user.id, req.validated.params.id, req.body.body);
    ok(res, row, 'Reply added', 201);
  })
);

/**
 * Close your own ticket. Status changes to IN_PROGRESS/RESOLVED belong to staff.
 */
router.patch(
  '/support/tickets/:id',
  auth,
  validateParams(V.idParam),
  validateBody(V.ticketStatusBody),
  handle(async (req, res) => {
    if (req.body.status !== 'CLOSED') {
      return res.status(403).json({
        status: 'error',
        code: 403,
        message: 'You can close your own ticket. Staff move it through the other statuses.',
      });
    }
    const row = await Support.setStatus(req.user.id, req.validated.params.id, { status: 'CLOSED' });
    ok(res, row, 'Ticket closed');
  })
);

router.post(
  '/feedback',
  auth,
  validateBody(V.feedbackBody),
  handle(async (req, res) => {
    const row = await Support.createFeedback(req.user.id, req.body);
    ok(res, row, 'Thanks for the feedback', 201);
  })
);

router.get(
  '/faq',
  validateQuery(V.faqQuery),
  handle(async (req, res) => {
    const query = req.validated.query || {};
    const rows = await Support.listFaq({ locale: query.locale, category: query.category });
    ok(res, rows, 'FAQ retrieved');
  })
);

module.exports = router;
