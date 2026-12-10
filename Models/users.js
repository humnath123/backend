const pool = require('../Database/pg.js').getPool();
const bcrypt = require('bcryptjs');
const { getEligibilitySqlFragment, DEFAULT_DONATION_INTERVAL_DAYS } = require('../Utils/donorEligibility');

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
      `SELECT user_id, org_id, full_name, email, mobile, password_hash,
               date_of_birth, blood_group, province, district, municipality, ward,
               gender, photo_url, GPS, gps_lat, gps_lng, role_id, is_email_verified, address,
               last_donation_date, available_to_donate, token_version, firebase_uid, provider, is_active,
               last_login, created_at, updated_at
        FROM users WHERE mobile = $1`,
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
               gender, photo_url, GPS, gps_lat, gps_lng, role_id, is_email_verified, address,
               last_donation_date, available_to_donate, token_version, firebase_uid, provider, is_active,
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
                gender, photo_url, GPS, gps_lat, gps_lng, role_id, is_email_verified, address,
                last_donation_date, available_to_donate, token_version, firebase_uid, provider, is_active,
                last_login, created_at, updated_at
       FROM users WHERE LOWER(email) = LOWER($1)`,
      [String(email || '').trim()]
    );
    
    if (result.rows.length === 0) return null;
    return normalizeRow(result.rows[0]);
  } catch (err) {
    console.error('Error finding user by email:', err);
    throw err;
  }
}

/**
 * Find a user by Firebase UID
 * @param {string} firebaseUid 
 * @returns {Object} User object or null
 */
async function findByFirebaseUid(firebaseUid) {
  try {
    const result = await pool.query(
      `SELECT user_id, org_id, full_name, email, mobile, password_hash,
               date_of_birth, blood_group, province, district, municipality, ward,
               gender, photo_url, GPS, gps_lat, gps_lng, role_id, is_email_verified, address,
               last_donation_date, available_to_donate, token_version, firebase_uid, provider, is_active,
               last_login, created_at, updated_at
       FROM users WHERE firebase_uid = $1`,
      [firebaseUid]
    );
    
    if (result.rows.length === 0) return null;
    return normalizeRow(result.rows[0]);
  } catch (err) {
    console.error('Error finding user by Firebase UID:', err);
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
    
    // Let the table's default sequence assign user_id (avoids seq_users drift).
    const fullName = userData.full_name?.trim() || userData.fullName?.trim() || 'User';
    const nameParts = fullName.split(/\s+/);
    const emailPrefix = (userData.email || '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 30);
    const username = `${emailPrefix || 'user'}_${Date.now()}`;

    const result = await client.query(
      `INSERT INTO users (
        username, org_id, full_name, first_name, last_name,
        email, mobile, phone, password_hash,
        date_of_birth, blood_group, province, district, municipality, ward,
        gender, photo_url, GPS, gps_lat, gps_lng, role, role_id, is_email_verified,
        last_login, created_at, updated_at, address, last_donation_date,
        available_to_donate, token_version, firebase_uid, provider, is_active
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23,
        $24, $25, $26, $27, $28, $29, $30, $31, $32, $33
      ) RETURNING user_id, username, org_id, full_name, email, mobile, password_hash,
                date_of_birth, blood_group, province, district, municipality, ward,
                gender, photo_url, GPS, gps_lat, gps_lng, role_id, is_email_verified, address,
                last_donation_date, available_to_donate, token_version, firebase_uid, provider, is_active,
                last_login, created_at, updated_at`,
      [
        username,
        userData.org_id ?? null,
        userData.full_name || userData.fullName,
        nameParts[0] ? nameParts[0].slice(0, 50) : null,
        nameParts.slice(1).join(' ').slice(0, 50) || null,
        userData.email,
        userData.mobile ?? userData.phone ?? null,
        userData.mobile ?? userData.phone ?? null,
        userData.password_hash,
        userData.date_of_birth ?? userData.dateOfBirth ?? null,
        userData.blood_group ?? userData.bloodGroup ?? null,
        userData.province ?? null,
        userData.district ?? null,
        userData.municipality ?? null,
        userData.ward ?? null,
        userData.gender ?? null,
        userData.photo_url ?? userData.photoUrl ?? null,
        userData.GPS ?? userData.gps ?? null,
        userData.gps_lat ?? null,
        userData.gps_lng ?? null,
        userData.role_name || userData.role || 'CUSTOMER',
        userData.role_id !== undefined ? userData.role_id : 2,
        userData.is_email_verified !== undefined ? userData.is_email_verified : (userData.isEmailVerified ? 1 : 0),
        userData.last_login ?? null,
        userData.created_at ?? new Date(),
        userData.updated_at ?? new Date(),
        userData.address ?? null,
        userData.last_donation_date ?? userData.lastDonationDate ?? null,
        userData.available_to_donate !== undefined ? userData.available_to_donate : (userData.availableToDonate ? 1 : 0),
        userData.token_version ?? 0,
        userData.firebase_uid ?? userData.firebaseUid ?? null,
        userData.provider ?? 'local',
        userData.is_active !== undefined ? userData.is_active : 1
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
      is_email_verified: newUser.is_email_verified,
      token_version: newUser.token_version ?? 0,
      firebase_uid: newUser.firebase_uid ?? null,
      provider: newUser.provider ?? 'local',
      is_active: newUser.is_active ?? 1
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
 * Validate user login (check password using bcrypt)
 * @param {number} userId 
 * @param {string} plainPassword 
 * @returns {boolean} Whether password matches
 */
async function validateLogin(userId, plainPassword) {
  try {
    const user = await findById(userId);
    if (!user || !user.password_hash) return false;
    
    // Compare password using bcrypt
    return await bcrypt.compare(plainPassword, user.password_hash);
  } catch (err) {
    console.error('Error validating login:', err);
    throw err;
  }
}

/**
 * Increment token version (invalidates all existing JWT tokens)
 * @param {number} userId 
 */
async function incrementTokenVersion(userId) {
  try {
    await pool.query(
      `UPDATE users SET token_version = token_version + 1 WHERE user_id = $1`,
      [userId]
    );
  } catch (err) {
    console.error('Error incrementing token version:', err);
    throw err;
  }
}

/**
 * Update user's Firebase UID and provider
 * @param {number} userId 
 * @param {string} firebaseUid 
 * @param {string} provider 
 */
async function linkFirebaseAccount(userId, firebaseUid, provider = 'google') {
  try {
    await pool.query(
      `UPDATE users SET firebase_uid = $1, provider = $2, updated_at = CURRENT_TIMESTAMP WHERE user_id = $3`,
      [firebaseUid, provider, userId]
    );
  } catch (err) {
    console.error('Error linking Firebase account:', err);
    throw err;
  }
}

/**
 * Update user's GPS coordinates
 * @param {number} userId 
 * @param {number} lat 
 * @param {number} lng 
 */
async function updateGps(userId, lat, lng) {
  try {
    await pool.query(
      `UPDATE users SET gps_lat = $1, gps_lng = $2, GPS = $3, updated_at = CURRENT_TIMESTAMP WHERE user_id = $4`,
      [lat, lng, `${lat},${lng}`, userId]
    );
  } catch (err) {
    console.error('Error updating GPS:', err);
    throw err;
  }
}

/**
 * Deactivate user account (suspend)
 * @param {number} userId 
 * @param {number} deactivatedBy 
 * @param {string} reason 
 */
async function deactivateUser(userId, deactivatedBy, reason = null) {
  try {
    const userIdInt = parseInt(userId, 10);
    const deactivatedByInt = Number.isInteger(parseInt(deactivatedBy, 10)) ? parseInt(deactivatedBy, 10) : null;
    await pool.query(
      `UPDATE users
       SET is_active = 0,
           suspended_at = CURRENT_TIMESTAMP,
           suspended_by = $1,
           suspension_reason = $2,
           token_version = COALESCE(token_version, 0) + 1,
           updated_at = CURRENT_TIMESTAMP
       WHERE user_id = $3`,
      [deactivatedByInt, reason || null, userIdInt]
    );
    await pool.query(
      `UPDATE refresh_tokens SET revoked = 1, revoked_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND revoked = 0`,
      [userIdInt]
    );
  } catch (err) {
    console.error('Error deactivating user:', err);
    throw err;
  }
}

/**
 * Reactivate user account
 * @param {number} userId 
 */
async function reactivateUser(userId) {
  try {
    const userIdInt = parseInt(userId, 10);
    await pool.query(
      `UPDATE users SET is_active = 1, suspended_at = NULL, suspended_by = NULL, suspension_reason = NULL, updated_at = CURRENT_TIMESTAMP WHERE user_id = $1`,
      [userIdInt]
    );
  } catch (err) {
    console.error('Error reactivating user:', err);
    throw err;
  }
}

/**
 * Update user profile fields
 * @param {number} userId 
 * @param {Object} data 
 */
async function updateProfile(userId, data) {
  try {
    const fieldMap = {
      full_name: 'full_name',
      fullName: 'full_name',
      mobile: 'mobile',
      phone: 'mobile',
      date_of_birth: 'date_of_birth',
      dateOfBirth: 'date_of_birth',
      blood_group: 'blood_group',
      bloodGroup: 'blood_group',
      province: 'province',
      district: 'district',
      municipality: 'municipality',
      ward: 'ward',
      gender: 'gender',
      photo_url: 'photo_url',
      photoUrl: 'photo_url',
      GPS: 'gps',
      gps: 'gps',
      gps_lat: 'gps_lat',
      gpsLat: 'gps_lat',
      gps_lng: 'gps_lng',
      gpsLng: 'gps_lng',
      address: 'address',
      last_donation_date: 'last_donation_date',
      lastDonationDate: 'last_donation_date',
      available_to_donate: 'available_to_donate',
      availableToDonate: 'available_to_donate',
    };
    
    const updates = [];
    const values = [];
    const seenCols = new Set();
    let paramIndex = 1;
    
    for (const [key, value] of Object.entries(data || {})) {
      if (value === undefined) continue;
      const column = fieldMap[key];
      if (column && !seenCols.has(column)) {
        seenCols.add(column);
        updates.push(`${column} = $${paramIndex}`);
        values.push(value);
        paramIndex++;
      }
    }
    
    if (updates.length === 0) return await findById(userId);
    
    updates.push(`updated_at = CURRENT_TIMESTAMP`);
    values.push(userId);
    
    await pool.query(
      `UPDATE users SET ${updates.join(', ')} WHERE user_id = $${paramIndex}`,
      values
    );
    
    return await findById(userId);
  } catch (err) {
    console.error('Error updating profile:', err);
    throw err;
  }
}

function sanitizeUserRecord(user) {
  if (!user) return null;
  const copy = { ...user };
  delete copy.password_hash;
  delete copy.token_version;
  delete copy.firebase_uid;
  return copy;
}

/**
 * Admin profile edit for a target user:
 * - Maps camelCase & snake_case editable fields safely
 * - Checks email uniqueness (throws 409 on conflict)
 * - Skips unchanged fields so nothing is unnecessarily overwritten
 * - Never writes protected security/role/suspension columns
 */
async function adminUpdateProfile(userId, data) {
  const userIdInt = parseInt(userId, 10);
  const existing = await findByIdWithSuspension(userIdInt);
  if (!existing) return null;

  const editableMap = {
    full_name: 'full_name',
    fullName: 'full_name',
    name: 'full_name',
    email: 'email',
    mobile: 'mobile',
    phone: 'mobile',
    phoneNumber: 'mobile',
    phone_number: 'mobile',
    blood_group: 'blood_group',
    bloodGroup: 'blood_group',
    date_of_birth: 'date_of_birth',
    dateOfBirth: 'date_of_birth',
    province: 'province',
    district: 'district',
    municipality: 'municipality',
    ward: 'ward',
    gender: 'gender',
    address: 'address',
    photo_url: 'photo_url',
    photoUrl: 'photo_url',
    last_donation_date: 'last_donation_date',
    lastDonationDate: 'last_donation_date',
    available_to_donate: 'available_to_donate',
    availableToDonate: 'available_to_donate',
  };

  const normalizedIncoming = {};
  for (const [key, rawVal] of Object.entries(data || {})) {
    if (rawVal === undefined) continue;
    const col = editableMap[key];
    if (!col) continue;
    // Prefer canonical field if both aliases exist
    if (normalizedIncoming[col] !== undefined && (key === 'phone' || key === 'name')) continue;

    if (col === 'email') {
      normalizedIncoming[col] = String(rawVal).trim().toLowerCase();
    } else if (col === 'available_to_donate') {
      normalizedIncoming[col] = rawVal === true || rawVal === 1 || rawVal === '1' || rawVal === 'true' ? 1 : 0;
    } else if (col === 'date_of_birth' || col === 'last_donation_date') {
      normalizedIncoming[col] = rawVal === '' || rawVal === null ? null : String(rawVal).trim();
    } else if (rawVal === null) {
      normalizedIncoming[col] = null;
    } else {
      normalizedIncoming[col] = String(rawVal).trim();
    }
  }

  if (normalizedIncoming.email !== undefined && normalizedIncoming.email !== String(existing.email || '').toLowerCase()) {
    const dup = await pool.query(
      'SELECT user_id FROM users WHERE LOWER(email) = LOWER($1) AND user_id <> $2 LIMIT 1',
      [normalizedIncoming.email, userIdInt]
    );
    if (dup.rows.length > 0) {
      const err = new Error('Email address is already in use by another account.');
      err.status = 409;
      throw err;
    }
  }

  const updates = [];
  const values = [];
  const oldValues = {};
  const newValues = {};
  let paramIndex = 1;

  for (const [col, newVal] of Object.entries(normalizedIncoming)) {
    const currentRaw = existing[col];
    let currentComparable = currentRaw;
    if ((col === 'date_of_birth' || col === 'last_donation_date') && currentRaw instanceof Date) {
      currentComparable = currentRaw.toISOString().slice(0, 10);
    } else if (col === 'email' && currentRaw != null) {
      currentComparable = String(currentRaw).toLowerCase();
    } else if (col === 'available_to_donate' && currentRaw != null) {
      currentComparable = currentRaw ? 1 : 0;
    } else if (currentRaw != null) {
      currentComparable = String(currentRaw);
    }

    const newComparable = newVal === null ? null : (col === 'available_to_donate' ? Number(newVal) : String(newVal));
    if (currentComparable === newComparable) continue;

    oldValues[col] = currentRaw ?? null;
    newValues[col] = newVal;
    updates.push(`${col} = $${paramIndex}`);
    values.push(newVal);
    paramIndex++;
  }

  if (updates.length === 0) {
    return {
      user: sanitizeUserRecord(existing),
      changed: false,
      oldValues: {},
      newValues: {},
    };
  }

  updates.push('updated_at = CURRENT_TIMESTAMP');
  values.push(userIdInt);

  try {
    await pool.query(
      `UPDATE users SET ${updates.join(', ')} WHERE user_id = $${paramIndex}`,
      values
    );
  } catch (err) {
    if (err.code === '23505') {
      const conflictErr = new Error('Email address is already in use by another account.');
      conflictErr.status = 409;
      throw conflictErr;
    }
    throw err;
  }

  const updated = await findByIdWithSuspension(userIdInt);
  return {
    user: sanitizeUserRecord(updated),
    changed: true,
    oldValues,
    newValues,
  };
}

/**
 * Find users by blood group and availability (for donor matching)
 * @param {string} bloodGroup 
 * @param {Object} options 
 * @returns {Array} List of matching users
 */
async function findAvailableDonors(bloodGroup, options = {}) {
  try {
    const { latitude, longitude, maxDistanceKm = 10, limit = 50 } = options;
    
    let inner = `
      SELECT u.user_id, u.full_name, u.email, u.mobile, u.blood_group,
             u.district, u.available_to_donate, u.last_donation_date,
             u.gps_lat, u.gps_lng,
             (6371 * acos(
               cos(radians($1)) * cos(radians(u.gps_lat)) * cos(radians(u.gps_lng) - radians($2)) +
               sin(radians($1)) * sin(radians(u.gps_lat))
             )) AS distance_km
      FROM users u
      WHERE u.role_id = 2
        AND u.available_to_donate = 1
        AND u.is_active = 1
        AND u.gps_lat IS NOT NULL
        AND u.gps_lng IS NOT NULL
    `;
    
    const params = [latitude || 27.7172, longitude || 85.3240];
    let paramIndex = 3;
    
    if (bloodGroup) {
      inner += ` AND u.blood_group = $${paramIndex}`;
      params.push(bloodGroup);
      paramIndex++;
    }
    
    // Filter by next eligible donation date
    inner += ` AND ${getEligibilitySqlFragment('u', DEFAULT_DONATION_INTERVAL_DAYS)}`;
    
    // distance_km is a computed column: PostgreSQL does not accept a SELECT
    // alias in WHERE/HAVING, so the radius filter wraps the inner query.
    params.push(maxDistanceKm, limit);
    const sql = `
      SELECT * FROM (${inner}) candidates
      WHERE distance_km <= $${paramIndex}
      ORDER BY distance_km ASC
      LIMIT $${paramIndex + 1}
    `;
    
    const result = await pool.query(sql, params);
    return result.rows || [];
  } catch (err) {
    console.error('Error finding available donors:', err);
    throw err;
  }
}

/**
 * Log admin action to audit_logs
 * @param {number} actorId - Admin user ID
 * @param {string} action - Action performed
 * @param {string} entityType - Type of entity (e.g., 'USER')
 * @param {number} entityId - Entity ID
 * @param {Object} oldValues - Previous values
 * @param {Object} newValues - New values
 * @param {string} ipAddress - Request IP
 */
async function logAdminAction(actorId, action, entityType, entityId, oldValues, newValues, ipAddress = null) {
  try {
    await pool.query(
      `INSERT INTO audit_logs (action, entity_type, entity_id, changed_by, old_values, new_values, ip_address, severity)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'INFO')`,
      [action, entityType, entityId, actorId, JSON.stringify(oldValues), JSON.stringify(newValues), ipAddress]
    );
  } catch (err) {
    console.error('Error logging admin action:', err);
  }
}

/**
 * Get user with suspension details
 * @param {number} userId 
 * @returns {Object} User object with suspension info
 */
async function findByIdWithSuspension(userId) {
  try {
    const result = await pool.query(
      `SELECT user_id, org_id, full_name, email, mobile, password_hash,
               date_of_birth, blood_group, province, district, municipality, ward,
               gender, photo_url, GPS, gps_lat, gps_lng, role_id, is_email_verified, address,
               last_donation_date, available_to_donate, token_version, firebase_uid, provider, is_active,
               suspended_at, suspended_by, suspension_reason,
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

module.exports = {
  findById,
  findByEmail,
  findByPhone,
  findByFirebaseUid,
  create,
  updateLastLogin,
  updateEmailVerification,
  validateLogin,
  incrementTokenVersion,
  linkFirebaseAccount,
  updateGps,
  deactivateUser,
  reactivateUser,
  updateProfile,
  adminUpdateProfile,
  findAvailableDonors,
  logAdminAction,
  findByIdWithSuspension
};