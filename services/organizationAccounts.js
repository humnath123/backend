const { Pool } = require('pg');
const Organization = require('../Models/organizations');
const User = require('../Models/users');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'eblood',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
});

async function createOrganizationAccount(organizationData, userData) {
  let client;
  try {
    client = await pool.connect();
    
    // Start a transaction
    await client.query('BEGIN');
    
    // Create the organization
    const orgResult = await Organization.create(organizationData, client);
    const orgId = orgResult.org_id || orgResult;
    
    // Create the user associated with the organization
    const user = await User.create({ ...userData, org_id: orgId }, client);
    
    // Commit the transaction
    await client.query('COMMIT');
    
    return { orgId, user };
  } catch (error) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Organization account rollback failed:', rollbackError);
      }
    }
    throw error;
  } finally {
    if (client) {
      try {
        await client.release();
      } catch (e) {
        console.error('Error releasing client:', e);
      }
    }
  }
}

module.exports = { createOrganizationAccount };