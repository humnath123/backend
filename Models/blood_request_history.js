const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'eblood',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
});

/**
 * Blood Request History model - tracks all status changes
 */

async function create(requestId, fromStatus, toStatus, actor, note) {
  try {
    const result = await pool.query(
      `INSERT INTO blood_request_history (
        history_id, request_id, from_status, to_status, actor, change_date, note
      ) VALUES (
        DEFAULT, $1, $2, $3, $4, CURRENT_TIMESTAMP, $5
      ) RETURNING history_id`,
      [requestId, fromStatus, toStatus, actor, note || '']
    );

    return { history_id: result.rows[0].history_id, request_id: requestId, from_status: fromStatus, to_status: toStatus, actor, change_date: new Date(), note };
  } catch (err) {
    console.error('Error creating request history:', err);
    throw err;
  }
}

/**
 * Get history for a request
 * @param {number} requestId 
 * @returns {Array} List of history records
 */
async function getByRequestId(requestId) {
  try {
    const result = await pool.query(
      `SELECT history_id, from_status, to_status, actor, change_date, note
       FROM blood_request_history WHERE request_id = $1
       ORDER BY change_date DESC`,
      [requestId]
    );

    return result.rows || [];
  } catch (err) {
    console.error('Error getting request history:', err);
    throw err;
  }
}

/**
 * Get recent history across all requests (admin)
 * @param {number} limit 
 * @returns {Array} Recent history records
 */
async function getRecent(limit = 10) {
  try {
    const result = await pool.query(
      `SELECT history_id, request_id, from_status, to_status, actor, change_date, note
       FROM blood_request_history
       ORDER BY change_date DESC
       LIMIT $1`,
      [limit]
    );

    return result.rows || [];
  } catch (err) {
    console.error('Error getting recent history:', err);
    throw err;
  }
}

module.exports = {
  create,
  getByRequestId,
  getRecent
};