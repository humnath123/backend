const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'eblood',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
});

/**
 * Notification Preferences model
 * Stores user notification preferences for in-app and email settings
 */

async function findByUserId(userId) {
  try {
    const result = await pool.query(
      `SELECT preference_id, user_id, ngos_only, hospital_only, 
               blood_group_notifications, event_notifications, 
               reminder_notifications, created_at, updated_at
       FROM notification_preferences WHERE user_id = $1`,
      [userId]
    );
    
    if (result.rows.length === 0) return null;
    return result.rows[0];
  } catch (err) {
    console.error('Error finding notification preferences:', err);
    throw err;
  }
}

async function create(prefsData) {
  try {
    // Check if preferences already exist
    const existing = await findByUserId(prefsData.user_id);
    if (existing) {
      // Update existing
      return await update(prefsData.user_id, prefsData);
    }
    
    const result = await pool.query(
      `INSERT INTO notification_preferences (
        preference_id, user_id, ngos_only, hospital_only, 
        blood_group_notifications, event_notifications, 
        reminder_notifications, created_at, updated_at
      ) VALUES (
        DEFAULT, $1, $2, $3, 
        $4, $5, $6, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      ) RETURNING preference_id, user_id, ngos_only, hospital_only, 
               blood_group_notifications, event_notifications, 
               reminder_notifications, created_at, updated_at`,
      [
        prefsData.user_id,
        prefsData.ngos_only !== undefined ? prefsData.ngos_only : 0,
        prefsData.hospital_only !== undefined ? prefsData.hospital_only : 0,
        prefsData.blood_group_notifications !== undefined ? prefsData.blood_group_notifications : 1,
        prefsData.event_notifications !== undefined ? prefsData.event_notifications : 1,
        prefsData.reminder_notifications !== undefined ? prefsData.reminder_notifications : 1
      ]
    );
    
    const newPrefId = result.rows[0].preference_id;
    return await findByUserId(newPrefId);
  } catch (err) {
    console.error('Error creating notification preferences:', err);
    throw err;
  }
}

async function update(userId, prefsData) {
  try {
    await pool.query(
      `UPDATE notification_preferences 
       SET ngos_only = $1, hospital_only = $2, 
            blood_group_notifications = $3, 
            event_notifications = $4, 
            reminder_notifications = $5, updated_at = CURRENT_TIMESTAMP
       WHERE user_id = $6`,
      [
        prefsData.ngos_only !== undefined ? prefsData.ngos_only : 0,
        prefsData.hospital_only !== undefined ? prefsData.hospital_only : 0,
        prefsData.blood_group_notifications !== undefined ? prefsData.blood_group_notifications : 1,
        prefsData.event_notifications !== undefined ? prefsData.event_notifications : 1,
        prefsData.reminder_notifications !== undefined ? prefsData.reminder_notifications : 1,
        userId
      ]
    );
    
    return await findByUserId(userId);
  } catch (err) {
    console.error('Error updating notification preferences:', err);
    throw err;
  }
}

module.exports = {
  findByUserId,
  create,
  update
};