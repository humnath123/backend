const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'eblood',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
});

/**
 * Donor Match model - manages donor invitations and responses
 */

async function create(data) {
  try {
    const request_id = data.request_id;
    const user_id = data.user_id;
    const component = data.component;
    const units = data.units;
    const hospital = data.hospital;
    const location = data.location;
    const urgency = data.urgency || 'NORMAL';
    const status = data.status || 'SEARCHING_DONORS';
    const invitation_sent = data.invitation_sent || 0;
    const responded = data.responded || 0;
    const declined = data.declined || 0;
    const created_at = new Date();

    const result = await pool.query(
      `INSERT INTO donor_matches (
        match_id, request_id, user_id, component, units, hospital, location,
        urgency, status, invitation_sent, responded, declined, created_at
      ) VALUES (
        DEFAULT, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, CURRENT_TIMESTAMP
      ) RETURNING match_id, request_id, user_id, component, units, hospital, location,
                urgency, status, invitation_sent, responded, declined, created_at`,
      [
        request_id,
        user_id,
        component,
        units,
        hospital,
        location,
        urgency,
        status,
        invitation_sent,
        responded,
        declined
      ]
    );

    return { match_id: result.rows[0].match_id, ...data };
  } catch (err) {
    console.error('Error creating donor match:', err);
    throw err;
  }
}

async function findById(matchId) {
  try {
    const result = await pool.query(
      `SELECT match_id, request_id, user_id, component, units, hospital, location,
              urgency, status, invitation_sent, responded, declined, created_at
       FROM donor_matches WHERE match_id = $1`,
      [matchId]
    );

    if (result.rows.length === 0) return null;
    return result.rows[0];
  } catch (err) {
    console.error('Error finding donor match by ID:', err);
    throw err;
  }
}

async function updateResponse(matchId, response) {
  try {
    const respondedValue = response === 'accepted' ? 1 : 0;
    const declinedValue = response === 'declined' ? 1 : 0;

    // Update the match response
    await pool.query(
      `UPDATE donor_matches SET 
         status = CASE WHEN $1 = 'accepted' THEN 'DONOR_FOUND' ELSE 'SEARCHING_DONORS' END,
         responded = $2,
         declined = $3
       WHERE match_id = $4`,
      [response, respondedValue, declinedValue, matchId]
    );

    return true;
  } catch (err) {
    console.error('Error updating match response:', err);
    throw err;
  }
}

async function getByRequestId(requestId) {
  try {
    const result = await pool.query(
      `SELECT match_id, user_id, component, units, hospital, location,
              urgency, status, invitation_sent, responded, declined, created_at
       FROM donor_matches WHERE request_id = $1
       ORDER BY created_at DESC`,
      [requestId]
    );

    return result.rows || [];
  } catch (err) {
    console.error('Error getting matches by request:', err);
    throw err;
  }
}

async function getRecent(limit = 10) {
  try {
    const result = await pool.query(
      `SELECT match_id, request_id, user_id, component, units, hospital, location,
              urgency, status, invitation_sent, responded, declined, created_at
       FROM donor_matches
       ORDER BY created_at DESC
       LIMIT $1`,
      [limit]
    );

    return result.rows || [];
  } catch (err) {
    console.error('Error getting recent matches:', err);
    throw err;
  }
}

module.exports = {
  create,
  findById,
  updateResponse,
  getByRequestId,
  getRecent
};