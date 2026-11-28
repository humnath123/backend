const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'eblood',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
});

/**
 * Role model - manages user roles (ADMIN, CUSTOMER, HOSPITAL, NGO, BLOOD_BANK)
 */

function normalizeRow(row) {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key.toLowerCase(), value])
  );
}

/**
 * Get all roles
 * @returns {Array} List of roles
 */
async function getAll() {
  try {
    const result = await pool.query(
      `SELECT role_id, role_name, description, created_at 
       FROM roles ORDER BY role_id`
    );
    return result.rows.map(normalizeRow);
  } catch (err) {
    console.error('Error getting all roles:', err);
    throw err;
  }
}

/**
 * Get role by ID
 * @param {number} roleId 
 * @returns {Object} Role object or null
 */
async function getById(roleId) {
  try {
    const result = await pool.query(
      `SELECT role_id, role_name, description, created_at 
       FROM roles WHERE role_id = $1`,
      [roleId]
    );
    
    if (result.rows.length === 0) return null;
    return normalizeRow(result.rows[0]);
  } catch (err) {
    console.error('Error getting role by ID:', err);
    throw err;
  }
}

/**
 * Find role by name
 * @param {string} roleName 
 * @returns {Object} Role object or null
 */
async function findByName(roleName) {
  try {
    const result = await pool.query(
      `SELECT role_id, role_name, description, created_at 
       FROM roles WHERE role_name = $1`,
      [roleName]
    );
    
    if (result.rows.length === 0) return null;
    return normalizeRow(result.rows[0]);
  } catch (err) {
    console.error('Error finding role by name:', err);
    throw err;
  }
}

module.exports = {
  getAll,
  getById,
  findByName
};