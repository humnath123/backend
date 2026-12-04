/**
 * Response and paging helpers shared by the dashboard routers.
 *
 * Every endpoint in this codebase answers with the same envelope:
 *   success -> { status: 'success', code: 200, data, message }
 *   error   -> { status: 'error', code, message }   (see Utils/httpError.js)
 *
 * Keeping the shape in one place stops the newer routers from drifting.
 */

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 200;

/**
 * Send a success envelope.
 * @param {import('express').Response} res
 * @param {*} data
 * @param {string} [message]
 * @param {number} [status]
 */
function ok(res, data, message = 'OK', status = 200) {
  return res.status(status).json({ status: 'success', code: status, data, message });
}

/**
 * Send a success envelope carrying a page of rows.
 * @param {import('express').Response} res
 * @param {Array} rows
 * @param {{ limit: number, offset: number, total: number }} page
 * @param {string} [message]
 */
function paged(res, rows, page, message = 'OK') {
  const limit = page.limit;
  const offset = page.offset;
  const total = Number(page.total) || 0;

  return ok(res, {
    items: rows,
    pagination: { limit, offset, total, hasMore: offset + rows.length < total },
  }, message);
}

/**
 * Read limit/offset from a validated query object.
 * @param {import('express').Request} req
 * @param {number} [defaultLimit]
 * @returns {{ limit: number, offset: number }}
 */
function parsePaging(req, defaultLimit = DEFAULT_LIMIT) {
  const source = (req.validated && req.validated.query) || req.query || {};
  const rawLimit = parseInt(source.limit, 10);
  const rawOffset = parseInt(source.offset, 10);

  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(rawLimit, MAX_LIMIT)
    : defaultLimit;
  const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? rawOffset : 0;

  return { limit, offset };
}

/**
 * Wrap an async route handler so a rejected promise reaches the error
 * middleware instead of becoming an unhandled rejection.
 * @param {Function} handler
 */
function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

/**
 * Route helper used by the dashboard routers: turns a thrown httpError into the
 * standard error envelope and logs only genuinely unexpected failures.
 * @param {Function} handler
 */
function handle(handler) {
  const { sendError } = require('./httpError');

  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch((err) => {
      if (!err.status || err.status >= 500) {
        console.error(`${req.method} ${req.originalUrl} failed:`, err.message);
      }
      sendError(res, err);
    });
  };
}

/**
 * ISO-8601 string or null, for every timestamp we return.
 * @param {Date|string|null|undefined} value
 */
function iso(value) {
  return value ? new Date(value).toISOString() : null;
}

/**
 * Numeric helper: pg returns NUMERIC as a string, clients expect a number.
 * @param {*} value
 */
function num(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

module.exports = { ok, paged, parsePaging, asyncRoute, handle, iso, num, DEFAULT_LIMIT, MAX_LIMIT };
