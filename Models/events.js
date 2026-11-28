const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'eblood',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
});

const tableName = 'events';

/**
 * Get all events with optional filters
 * @param {Object} filters - Optional filters (org_type, status)
 * @returns {Array} List of events
 */
async function getAll(filters = {}) {
  try {
    let query = `SELECT * FROM events WHERE 1=1`;
    const params = [];
    let paramCount = 0;
    
    if (filters.org_type) {
      paramCount++;
      query += ` AND org_type = $${paramCount}`;
      params.push(filters.org_type);
    }
    
    if (filters.status) {
      paramCount++;
      query += ` AND status = $${paramCount}`;
      params.push(filters.status);
    }
    
    // Add LIMIT for pagination
    paramCount++;
    query += ` LIMIT $${paramCount}`;
    params.push(filters.limit || 100);
    
    const result = await pool.query(query, params);
    return result.rows;
  } catch (err) {
    console.error('Error getting events:', err);
    throw err;
  }
}

/**
 * Get event by ID
 * @param {number} id 
 * @returns {Object} Event or null
 */
async function getById(id) {
  try {
    const result = await pool.query(
      `SELECT * FROM events WHERE event_id = $1`,
      [id]
    );
    
    if (result.rows.length === 0) return null;
    return result.rows[0];
  } catch (err) {
    console.error('Error getting event by ID:', err);
    throw err;
  }
}

/**
 * Create a new event
 * @param {Object} eventData - Event data
 * @returns {Object} Created event
 */
async function create(eventData) {
  try {
    const eventId = eventData.event_id || 0;
    
    const result = await pool.query(
      `INSERT INTO events (
        event_id, title, description, banner, category, date, start_time, end_time, 
        venue, address, province, district, municipality, ward, GPS, contact_person, 
        contact_phone, participating_hospital, target_groups, capacity, registration_deadline, 
        eligibility_info, instructions, organizer, status, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, 
        $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      ) RETURNING *`,
      [
        eventId,
        eventData.title,
        eventData.description,
        eventData.banner,
        eventData.category,
        eventData.date,
        eventData.start_time,
        eventData.end_time,
        eventData.venue,
        eventData.address,
        eventData.province,
        eventData.district,
        eventData.municipality,
        eventData.ward || 0,
        eventData.GPS,
        eventData.contact_person,
        eventData.contact_phone,
        eventData.participating_hospital,
        eventData.target_groups,
        eventData.capacity,
        eventData.registration_deadline,
        eventData.eligibility_info,
        eventData.instructions,
        eventData.organizer,
        eventData.status || 'DRAFT'
      ]
    );
    
    return await getById(eventId);
  } catch (err) {
    console.error('Error creating event:', err);
    throw err;
  }
}

/**
 * Update an event by ID
 * @param {number} id 
 * @param {Object} eventData - Event data to update
 * @returns {Object} Updated event
 */
async function update(id, eventData) {
  try {
    const result = await pool.query(
      `UPDATE events SET 
         title = $1, 
         description = $2, 
         banner = $3, 
         category = $4, 
         date = $5, 
         start_time = $6, 
         end_time = $7, 
         venue = $8, 
         address = $9, 
         province = $10, 
         district = $11, 
         municipality = $12, 
         ward = $13, 
         GPS = $14, 
         contact_person = $15, 
         contact_phone = $16, 
         participating_hospital = $16, 
         target_groups = $17, 
         capacity = $18, 
         registration_deadline = $19, 
         eligibility_info = $20, 
         instructions = $21, 
         organizer = $22, 
         status = $23, 
         updated_at = CURRENT_TIMESTAMP
       WHERE event_id = $24`,
      [
        eventData.title,
        eventData.description,
        eventData.banner,
        eventData.category,
        eventData.date,
        eventData.start_time,
        eventData.end_time,
        eventData.venue,
        eventData.address,
        eventData.province,
        eventData.district,
        eventData.municipality,
        eventData.ward || 0,
        eventData.GPS,
        eventData.contact_person,
        eventData.contact_phone,
        eventData.participating_hospital,
        eventData.target_groups,
        eventData.capacity,
        eventData.registration_deadline,
        eventData.eligibility_info,
        eventData.instructions,
        eventData.organizer,
        eventData.status,
        id
      ]
    );
    
    return await getById(id);
  } catch (err) {
    console.error('Error updating event:', err);
    throw err;
  }
}

/**
 * Delete an event by ID
 * @param {number} id 
 * @returns {Object} Deleted event ID
 */
async function deleteById(id) {
  try {
    await pool.query(
      `DELETE FROM events WHERE event_id = $1`,
      [id]
    );
    return { id };
  } catch (err) {
    console.error('Error deleting event:', err);
    throw err;
  }
}

module.exports = {
  getAll,
  getById,
  create,
  update,
  delete: deleteById
};