const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'eblood',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
});

/**
 * Blood Request model - manages the complete request state machine
 * Statuses: PENDING, UNDER_REVIEW, APPROVED, REJECTED, 
 *           SEARCHING_INVENTORY, SEARCHING_DONORS, DONOR_FOUND,
 *           DONATION_SCHEDULED, DONATION_COMPLETED, BLOOD_RESERVED,
 *           IN_TRANSIT, DELIVERED, COMPLETED, CANCELLED, EXPIRED
 */

/**
 * Status transitions map (enforced in backend service)
 * PENDING -> UNDER_REVIEW -> APPROVED | REJECTED
 * APPROVED -> SEARCHING_INVENTORY -> BLOOD_RESERVED | SEARCHING_DONORS
 * SEARCHING_DONORS -> DONOR_FOUND -> DONATION_SCHEDULED -> DONATION_COMPLETED
 * DONATION_COMPLETED -> BLOOD_RESERVED (only after testing and crossmatch pass)
 * BLOOD_RESERVED -> IN_TRANSIT -> DELIVERED -> COMPLETED
 * BLOOD_RESERVED -> DELIVERED (collected directly, no transport)
 * Any status up to BLOOD_RESERVED -> CANCELLED (release reservations; customers only while PENDING)
 * Past required date and unfulfilled -> EXPIRED
 * Donor withdraws, or failed screening or tests -> SEARCHING_DONORS
 * Failed transport -> BLOOD_RESERVED if stock still usable, else SEARCHING_INVENTORY
 */

const validStatuses = [
  'PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED',
  'SEARCHING_INVENTORY', 'SEARCHING_DONORS', 'DONOR_FOUND',
  'DONATION_SCHEDULED', 'DONATION_COMPLETED',
  'BLOOD_RESERVED', 'IN_TRANSIT', 'DELIVERED', 'COMPLETED',
  'CANCELLED', 'EXPIRED'
];

/**
 * Check if a status transition is valid
 * @param {string} from 
 * @param {string} to 
 * @returns {boolean}
 */
function isValidTransition(from, to) {
  // PENDING can go to UNDER_REVIEW or be CANCELLED (while PENDING)
  if (from === 'PENDING') {
    return to === 'UNDER_REVIEW' || to === 'CANCELLED';
  }

  // UNDER_REVIEW can go to APPROVED or REJECTED
  if (from === 'UNDER_REVIEW') {
    return to === 'APPROVED' || to === 'REJECTED';
  }

  // APPROVED can go to SEARCHING_INVENTORY or SEARCHING_DONORS
  if (from === 'APPROVED') {
    return to === 'SEARCHING_INVENTORY' || to === 'SEARCHING_DONORS';
  }

  // SEARCHING_INVENTORY can go to BLOOD_RESERVED or continue searching
  if (from === 'SEARCHING_INVENTORY') {
    return to === 'BLOOD_RESERVED' || to === 'SEARCHING_DONORS';
  }

  // SEARCHING_DONORS can go to DONOR_FOUND or back if donor withdraws
  if (from === 'SEARCHING_DONORS') {
    return to === 'DONOR_FOUND' || to === 'SEARCHING_DONORS'; // can stay or return
  }

  // DONOR_FOUND goes to DONATION_SCHEDULED
  if (from === 'DONOR_FOUND') {
    return to === 'DONATION_SCHEDULED';
  }

  // DONATION_COMPLETED goes to BLOOD_RESERVED (after testing/crossmatch)
  if (from === 'DONATION_COMPLETED') {
    return to === 'BLOOD_RESERVED';
  }

  // BLOOD_RESERVED can go to IN_TRANSIT or DELIVERED (direct)
  if (from === 'BLOOD_RESERVED') {
    return to === 'IN_TRANSIT' || to === 'DELIVERED';
  }

  // IN_TRANSIT goes to DELIVERED
  if (from === 'IN_TRANSIT') {
    return to === 'DELIVERED';
  }

  // COMPLETED, CANCELLED, REJECTED, EXPIRED are terminal states
  return validStatuses.includes(to);
}

/**
 * Blood Request model for PostgreSQL database
 */
const tableName = 'blood_requests';

/**
 * Create a new blood request
 * @param {Object} data - request data
 * @returns {Object} Created request
 */
async function create(data) {
  try {
    const patient_name = data.patient_name;
    const blood_group = data.blood_group;
    const component = data.component;
    const units_requested = data.units_requested;
    const hospital_id = data.hospital_id;
    const requested_by_role = data.requested_by_role;
    const location_latitude = data.location_latitude;
    const location_longitude = data.location_longitude;
    const required_date = data.required_date;
    const priority = data.priority || 'NORMAL';
    const contact = data.contact;
    const notes = data.notes || '';
    const created_by = data.created_by;

    // Status transitions validation
    const initialStatus = 'PENDING';

    const result = await pool.query(
      `INSERT INTO blood_requests (
        request_id, patient_name, blood_group, component, units_requested,
        hospital_id, requested_by_role, location_latitude, location_longitude,
        required_date, priority, contact, notes, status, created_by, created_at, updated_at
      ) VALUES (
        DEFAULT, $1, $2, $3, $4, $5, $6, $7, $8,
        $9, $10, $11, $12, $13, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      ) RETURNING request_id, patient_name, blood_group, component, units_requested,
                hospital_id, requested_by_role, location_latitude, location_longitude,
                required_date, priority, contact, notes, status,
                created_by, created_at, updated_at`,
      [
        patient_name,
        blood_group,
        component,
        units_requested,
        hospital_id,
        requested_by_role,
        location_latitude,
        location_longitude,
        required_date,
        priority,
        contact,
        notes,
        initialStatus,
        created_by
      ]
    );

    return await findById(result.rows[0].request_id);
  } catch (err) {
    console.error('Error creating blood request:', err);
    throw err;
  }
}

/**
 * Find blood request by ID
 * @param {number} requestId 
 * @returns {Object} Request or null
 */
async function findById(requestId) {
  try {
    const result = await pool.query(
      `SELECT request_id, patient_name, blood_group, component, units_requested,
              hospital_id, requested_by_role, location_latitude, location_longitude,
              required_date, priority, contact, notes, status,
              created_by, created_at, updated_at
       FROM blood_requests WHERE request_id = $1`,
      [requestId]
    );

    if (result.rows.length === 0) return null;
    return result.rows[0];
  } catch (err) {
    console.error('Error finding blood request by ID:', err);
    throw err;
  }
}

/**
 * Update request status with transition validation
 * @param {number} requestId 
 * @param {string} newStatus 
 * @param {string} actor 
 * @param {string} note 
 * @returns {boolean}
 */
async function updateStatus(requestId, newStatus, actor, note) {
  try {
    // Find current request
    const currentRequest = await findById(requestId);
    if (!currentRequest) throw new Error('Request not found');

    // Validate transition
    if (!isValidTransition(currentRequest.status, newStatus)) {
      throw new Error(`Invalid status transition: ${currentRequest.status} -> ${newStatus}`);
    }

    // Update status
    await pool.query(
      `UPDATE blood_requests SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE request_id = $2`,
      [newStatus, requestId]
    );

    // Add to history
    await BloodRequestHistory.create(requestId, currentRequest.status, newStatus, actor, note);

    return true;
  } catch (err) {
    console.error('Error updating request status:', err);
    throw err;
  }
}

/**
 * Add history record for a request
 * @param {number} requestId 
 * @param {string} fromStatus 
 * @param {string} toStatus 
 * @param {number} actor 
 * @param {string} note 
 * @returns {boolean}
 */
async function createHistory(requestId, fromStatus, toStatus, actor, note) {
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
 * Cancel a request (release reservations)
 * Only allowed while PENDING or up to BLOOD_RESERVED
 * @param {number} requestId 
 * @param {string} actor 
 * @param {string} note 
 * @returns {boolean}
 */
async function cancelRequest(requestId, actor, note) {
  try {
    const currentRequest = await findById(requestId);
    if (!currentRequest) throw new Error('Request not found');

    // Check if cancellation is allowed
    const allowedStatuses = ['PENDING', 'UNDER_REVIEW', 'APPROVED', 'SEARCHING_INVENTORY', 'SEARCHING_DONORS', 'DONOR_FOUND', 'DONATION_SCHEDULED', 'DONATION_COMPLETED', 'BLOOD_RESERVED'];
    if (!allowedStatuses.includes(currentRequest.status)) {
      throw new Error(`Cannot cancel request in status: ${currentRequest.status}`);
    }

    // Update status to CANCELLED
    await pool.query(
      `UPDATE blood_requests SET status = 'CANCELLED', updated_at = CURRENT_TIMESTAMP WHERE request_id = $1`,
      [requestId]
    );

    // Add history
    await BloodRequestHistory.create(requestId, currentRequest.status, 'CANCELLED', actor, note);

    return true;
  } catch (err) {
    console.error('Error cancelling request:', err);
    throw err;
  }
}

/**
 * Expire a request (past required date and unfulfilled)
 * @param {number} requestId 
 * @param {string} actor 
 * @param {string} note 
 * @returns {boolean}
 */
async function expireRequest(requestId, actor, note) {
  try {
    const currentRequest = await findById(requestId);
    if (!currentRequest) throw new Error('Request not found');

    // Check if required date has passed
    const requiredDate = new Date(currentRequest.required_date);
    const now = new Date();

    if (now <= requiredDate) {
      throw new Error('Cannot expire request: required date has not passed');
    }

    // Update status to EXPIRED
    await pool.query(
      `UPDATE blood_requests SET status = 'EXPIRED', updated_at = CURRENT_TIMESTAMP WHERE request_id = $1`,
      [requestId]
    );

    // Add history
    await BloodRequestHistory.create(requestId, currentRequest.status, 'EXPIRED', actor, note);

    return true;
  } catch (err) {
    console.error('Error expiring request:', err);
    throw err;
  }
}

module.exports = {
  create,
  findById,
  updateStatus,
  createHistory,
  cancelRequest,
  expireRequest,
  isValidTransition
};