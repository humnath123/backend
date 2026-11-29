/**
 * Small helpers for building errors with an HTTP status and sending them in
 * the API's standard `{ status, code, message }` shape.
 */

/**
 * Build an Error carrying an HTTP status code and optional response payload.
 * Messages for 5xx errors are hidden by sendError unless expose is set.
 *
 * @param {number} status HTTP status code
 * @param {string} message Client facing message
 * @param {Object} [data] Optional payload returned alongside the error
 * @returns {Error}
 */
function httpError(status, message, data) {
  const err = new Error(message);
  err.status = status;
  err.expose = status < 500;
  if (data !== undefined) err.data = data;
  return err;
}

/**
 * Send an error response using the standard body shape.
 *
 * @param {import('express').Response} res
 * @param {Error} err
 * @param {string} [fallbackMessage] Message used for unexpected 5xx errors
 */
function sendError(res, err, fallbackMessage = 'Server error') {
  const status = Number(err && err.status) || 500;
  const payload = { status: 'error', code: status };

  if (status >= 500) {
    payload.message = err && err.expose && err.message ? err.message : fallbackMessage;
  } else {
    payload.message = (err && err.message) || fallbackMessage;
  }

  if (err && err.data) payload.data = err.data;

  res.status(status).json(payload);
}

module.exports = { httpError, sendError };
