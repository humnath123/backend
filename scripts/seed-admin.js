const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const pool = new Pool(
  process.env.DATABASE_URL
    ? {
        connectionString: process.env.DATABASE_URL,
        ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
      }
    : {
        host: process.env.DB_HOST || 'localhost',
        port: parseInt(process.env.DB_PORT) || 5432,
        database: process.env.DB_NAME || 'eblood',
        user: process.env.DB_USER || 'postgres',
        password: process.env.DB_PASSWORD || '',
      }
);

async function seedAdmin() {
  let client;

  try {
    // Check required environment variables
    for (const variable of ['DB_HOST', 'DB_PASSWORD', 'DB_NAME', 'DB_USER', 'ADMIN_EMAIL', 'ADMIN_PASSWORD']) {
      if (!process.env[variable]) {
        throw new Error(`Missing required environment variable: ${variable}`);
      }
    }

    client = await pool.connect();

    // Check if ADMIN role exists, if not create it
    const roleResult = await client.query(
      `SELECT role_id FROM roles WHERE role_name = 'ADMIN'`
    );
    if (roleResult.rows.length === 0) {
      throw new Error('ADMIN role is missing; apply the auth foundation migration first.');
    }
    const adminRoleId = roleResult.rows[0].role_id;

    // Check if admin user already exists
    const userResult = await client.query(
      `SELECT user_id FROM users WHERE LOWER(email) = LOWER($1)`,
      [process.env.ADMIN_EMAIL]
    );
    if (userResult.rows.length > 0) {
      if (userResult.rows[0].role_id !== adminRoleId) {
        throw new Error('Configured admin email is already assigned to a non-admin account.');
      }
      console.log('Admin account already exists; no changes made.');
      return;
    }

    // Get next user ID from sequence or use DEFAULT
    const sequenceResult = await client.query(
      `SELECT nextval('seq_users')`
    );
    const userId = sequenceResult.rows[0].nextval;
    const passwordHash = await bcrypt.hash(process.env.ADMIN_PASSWORD, 12);
    const username = `admin_${userId}`;

    await client.query(
      `INSERT INTO users (
        user_id, username, org_id, full_name, first_name, last_name,
        email, mobile, phone, password_hash, date_of_birth, blood_group,
        province, district, municipality, ward, gender, photo_url, GPS,
        role, role_id, is_email_verified, last_login, created_at, updated_at
      ) VALUES (
        $1, $2, NULL, $3, $4, $5,
        $6, NULL, NULL, $7, NULL, NULL,
        NULL, NULL, NULL, NULL, NULL, NULL, NULL,
        $8, $9, 1, NULL, NOW(), NOW()
      )`,
      [
        userId,
        username,
        'System Administrator',
        'System',
        'Administrator',
        process.env.ADMIN_EMAIL.trim().toLowerCase(),
        passwordHash,
        'ADMIN',
        adminRoleId
      ]
    );

    await client.query('COMMIT');
    console.log('Admin account created. No password was displayed.');
  } catch (err) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Admin seed rollback failed:', rollbackError);
      }
    }
    console.error('Admin seed failed:', err.message);
    throw err;
  } finally {
    if (client) await client.release();
  }
}

seedAdmin().catch(() => {
  process.exitCode = 1;
});