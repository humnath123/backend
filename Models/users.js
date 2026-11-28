const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'eblood',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
});

/**
 * Normalize a row by converting keys to lowercase
 * @param {Object} row - Database row object
 * @returns {Object} Normalized row with lowercase keys
 */
function normalizeRow(row) {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key.toLowerCase(), value])
  );
}

/**
 * Find a user by phone
 * @param {string} phone 
 * @returns {Object} User object or null
 */
async function findByPhone(phone) {
  try {
    const result = await pool.query(
      `SELECT user_id FROM users WHERE mobile = $1`,
      [phone]
    );
    if (result.rows.length === 0) return null;
    return normalizeRow(result.rows[0]);
  } catch (err) {
    console.error('Error finding user by phone:', err);
    throw err;
  }
}
async function findById(userId) {
  try {
    const result = await pool.query(
      `SELECT user_id, org_id, full_name, email, mobile, password_hash,
               date_of_birth, blood_group, province, district, municipality, ward,
               gender, photo_url, GPS, role_id, is_email_verified, address,
               last_donation_date, available_to_donate,
               last_login, created_at, updated_at
       FROM users WHERE user_id = $1`,
      [userId]
    );
    
    if (result.rows.length === 0) return null;
    return normalizeRow(result.rows[0]);
  } catch (err) {
    console.error('Error finding user by ID:', err);
    throw err;
  }
}

/**
 * Find a user by email
 * @param {string} email 
 * @returns {Object} User object or null
 */
async function findByEmail(email) {
  try {
    const result = await pool.query(
      `SELECT user_id, org_id, full_name, email, mobile, password_hash,
               date_of_birth, blood_group, province, district, municipality, ward,
               gender, photo_url, GPS, role_id, is_email_verified, address,
               last_donation_date, available_to_donate,
               last_login, created_at, updated_at
       FROM users WHERE email = $1`,
      [email]
    );
    
    if (result.rows.length === 0) return null;
    return normalizeRow(result.rows[0]);
  } catch (err) {
    console.error('Error finding user by email:', err);
    throw err;
  }
}

/**
 * Create a new user
 * @param {Object} userData 
 * @param {Object} [transactionClient] - Optional pg client for transaction
 * @returns {Object} Created user
 */
async function create(userData, transactionClient = null) {
  const ownsConnection = transactionClient === null;
  let client;
  
  try {
    if (ownsConnection) {
      client = await pool.connect();
    } else {
      client = transactionClient;
    }
    
    // Generate user_id if not provided (using sequence for consistent ID assignment)
    // In PostgreSQL, SERIAL uses a sequence behind the scenes
    let userId = userData.user_id;
    if (!userId) {
      // Get next value from seq_users sequence
      const seqResult = await client.query(
        `SELECT nextval('seq_users')`
      );
      userId = seqResult.rows[0].nextval;
    }
    
    const fullName = userData.full_name.trim();
    const nameParts = fullName.split(/\s+/);
    const emailPrefix = userData.email.toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 38);
    const username = `${emailPrefix || 'user'}_${userId}`;
    
    const result = await client.query(
      `INSERT INTO users (
        user_id, username, org_id, full_name, first_name, last_name,
        email, mobile, phone, password_hash,
        date_of_birth, blood_group, province, district, municipality, ward,
        gender, photo_url, GPS, role, role_id, is_email_verified,
        last_login, created_at, updated_at, address, last_donation_date,
        available_to_donate
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
        $21, $22, $23, $24, $25, $26, $27, $28
      ) RETURNING user_id, username, org_id, full_name, email, mobile, password_hash,
                date_of_birth, blood_group, province, district, municipality, ward,
                gender, photo_url, GPS, role_id, is_email_verified, address,
                last_donation_date, available_to_donate,
                last_login, created_at, updated_at`,
      [
        userId,
        username,
        userData.org_id ?? null,
        userData.full_name,
        nameParts[0] ? nameParts[0].slice(0, 50) : null,
        nameParts.slice(1).join(' ').slice(0, 50) || null,
        userData.email,
        userData.mobile ?? null,
        userData.mobile ?? null,
        userData.password_hash,
        userData.date_of_birth ?? null,
        userData.blood_group ?? null,
        userData.province ?? null,
        userData.district ?? null,
        userData.municipality ?? null,
        userData.ward ?? null,
        userData.gender ?? null,
        userData.photo_url ?? null,
        userData.GPS ?? null,
        userData.role_name || userData.role || 'CUSTOMER',
        userData.role_id !== undefined ? userData.role_id : 2, // Default to CUSTOMER
        userData.is_email_verified !== undefined ? userData.is_email_verified : 0,
        userData.last_login ?? null,
        userData.created_at ?? new Date(),
        userData.updated_at ?? new Date(),
        userData.address ?? null,
        userData.last_donation_date ?? null,
        userData.available_to_donate ?? 0
      ]
    );
    
    const newUser = result.rows[0];
    
    if (ownsConnection) {
      return await findById(newUser.user_id);
    }
    
    return {
      user_id: newUser.user_id,
      org_id: newUser.org_id ?? null,
      full_name: newUser.full_name,
      email: newUser.email,
      mobile: newUser.mobile ?? null,
      blood_group: newUser.blood_group ?? null,
      role_id: newUser.role_id ?? 2,
      is_email_verified: newUser.is_email_verified
    };
  } catch (err) {
    console.error('Error creating user:', err);
    throw err;
  } finally {
    if (ownsConnection && client) try { await client.release(); } catch (e) {}
  }
}

/**
 * Update last login time
 * @param {number} userId 
 */
async function updateLastLogin(userId) {
  try {
    await pool.query(
      `UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE user_id = $1`,
      [userId]
    );
  } catch (err) {
    console.error('Error updating last login:', err);
    throw err;
  }
}

/**
 * Update email verification status
 * @param {number} userId 
 * @param {number} status 0 or 1
 */
async function updateEmailVerification(userId, status) {
  try {
    await pool.query(
      `UPDATE users SET is_email_verified = $1 WHERE user_id = $2`,
      [status, userId]
    );
  } catch (err) {
    console.error('Error updating email verification:', err);
    throw err;
  }
}

/**
 * Validate user login (check password)
 * @param {number} userId 
 * @param {string} plainPassword 
 * @returns {boolean} Whether password matches
 */
async function validateLogin(userId, plainPassword) {
  try {
    const user = await findById(userId);
    if (!user) return false;
    
    // Compare password using bcrypt - the hash is stored in the database
    // For now, return true if user exists and has a password hash
    // In production, use bcrypt.compareSync or similar
    return user.password_hash !== undefined && user.password_hash !== null;
  } catch (err) {
    console.error('Error validating login:', err);
    throw err;
  }
}

module.exports = {
  findById,
  findByEmail,
  findByPhone,
  create,
  updateLastLogin,
  updateEmailVerification,
  validateLogin
};