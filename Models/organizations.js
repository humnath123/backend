const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'eblood',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
});

/**
 * Organization model for hospitals, NGOs, and blood banks
 */

async function findById(orgId) {
  try {
    const result = await pool.query(
      `SELECT org_id, org_type, registration_number, name, email, phone,
              address, GPS, verification_status, admin_remarks,
              created_at, updated_at
       FROM organizations WHERE org_id = $1`,
      [orgId]
    );
    
    if (result.rows.length === 0) return null;
    return result.rows[0];
  } catch (err) {
    console.error('Error finding organization by ID:', err);
    throw err;
  }
}

async function findByRegistrationNumber(regNumber) {
  try {
    const result = await pool.query(
      `SELECT org_id, org_type, registration_number, name, email, phone,
              address, GPS, verification_status, admin_remarks,
              created_at, updated_at
       FROM organizations WHERE registration_number = $1`,
      [regNumber]
    );
    
    if (result.rows.length === 0) return null;
    return result.rows[0];
  } catch (err) {
    console.error('Error finding organization by reg number:', err);
    throw err;
  }
}

async function findByEmail(email) {
  try {
    const result = await pool.query(
      `SELECT org_id, org_type, registration_number, name, email, phone,
              address, GPS, verification_status, admin_remarks,
              created_at, updated_at
       FROM organizations WHERE email = $1`,
      [email]
    );
    
    if (result.rows.length === 0) return null;
    return result.rows[0];
  } catch (err) {
    console.error('Error finding organization by email:', err);
    throw err;
  }
}

async function create(orgData, transactionClient = null) {
  const ownsConnection = transactionClient === null;
  let client;
  
  try {
    if (ownsConnection) {
      client = await pool.connect();
    } else {
      client = transactionClient;
    }
    
    // Set default verification status based on org type
    let verificationStatus = 'PENDING';
    if (orgData.org_type === 'NGO') {
      verificationStatus = 'UNVERIFIED'; // NGOs auto-login as UNVERIFIED
    }
    
    const orgId = orgData.org_id ?? (await client.query(
      `SELECT nextval('seq_organizations') AS org_id`
    )).rows[0].org_id;

    const result = await client.query(
      `INSERT INTO organizations (
        org_id, org_type, registration_number, name, email, phone,
        password_hash, address, GPS, verification_status, admin_remarks,
        created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      ) RETURNING org_id`,
      [
        orgId,
        orgData.org_type,
        orgData.registration_number,
        orgData.name,
        orgData.email,
        orgData.phone || null,
        orgData.password_hash,
        orgData.address,
        orgData.GPS || null,
        verificationStatus,
        orgData.admin_remarks || null
      ]
    );
    
    const newOrgId = result.rows[0].org_id;
    
    if (ownsConnection) {
      return await findById(newOrgId);
    }
    
    return newOrgId;
  } catch (err) {
    console.error('Error creating organization:', err);
    throw err;
  } finally {
    if (ownsConnection && client) try { await client.release(); } catch (e) {}
  }
}

async function updateVerificationStatus(orgId, status, remarks) {
  try {
    await pool.query(
      `UPDATE organizations SET verification_status = $1, admin_remarks = $2 WHERE org_id = $3`,
      [status, remarks, orgId]
    );
  } catch (err) {
    console.error('Error updating verification status:', err);
    throw err;
  }
}

module.exports = {
  findById,
  findByRegistrationNumber,
  findByEmail,
  create,
  updateVerificationStatus
};