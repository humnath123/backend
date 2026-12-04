/**
 * PostgreSQL Database Connection Module
 * Replaces Oracle's oracledb with pg (node-postgres)
 * 
 * Supports both local development and Render deployment.
 * Uses environment-based configuration.
 */

const { Pool } = require('pg');

// Database configuration from environment variables.
// Prefer a single DATABASE_URL (Render's standard format); fall back to
// individual DB_* variables for local development.
const useConnectionString = !!process.env.DATABASE_URL;

const dbConfig = useConnectionString
  ? {
      connectionString: process.env.DATABASE_URL,
      // Render's managed Postgres requires SSL. rejectUnauthorized:false
      // avoids CA issues with the managed cert.
      ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false },
    }
  : {
      host: process.env.DB_HOST || 'localhost',
      port: parseInt(process.env.DB_PORT) || 5432,
      database: process.env.DB_NAME || 'eblood',
      user: process.env.DB_USER || 'postgres',
      password: process.env.DB_PASSWORD || '',
    };

// Connection pool with optimal configuration for e-Blood application
const pool = new Pool({
  ...dbConfig,
  max: parseInt(process.env.DB_POOL_MAX) || 20,
  min: parseInt(process.env.DB_POOL_MIN) || 2,
  idleTimeoutMillis: parseInt(process.env.DB_IDLE_TIMEOUT) || 30000,
  connectionTimeoutMillis: parseInt(process.env.DB_CONNECTION_TIMEOUT) || 10000,
  // Enable statement timeout for safety
  statement_timeout: parseInt(process.env.DB_STATEMENT_TIMEOUT) || 0,
  // Track query duration for logging
  max: 20,
});

// Handle pool-level errors to prevent uncaught exceptions from connection timeouts
pool.on('error', (err) => {
  console.error('PostgreSQL pool idle error:', err.message);
});

// Query helper that automatically handles client acquisition and release
async function query(text, params = [], options = {}) {
  const client = await pool.connect();
  try {
    const start = Date.now();
    const result = await client.query(text, params);
    const duration = Date.now() - start;
    
    // Log slow queries in development
    if (process.env.NODE_ENV !== 'production' && duration > 1000) {
      console.log('Slow query (' + duration + 'ms):', text, params);
    }
    
    return result;
  } catch (err) {
    console.error('Query error:', err.message, text);
    throw err;
  } finally {
    client.release();
  }
}

// Initialize the database connection pool
async function initDatabase() {
  try {
    // Test the connection by running a simple query
    await pool.query('SELECT NOW()');
    console.log('PostgreSQL connection pool initialized');
    console.log('Connection config:', useConnectionString
      ? { using: 'DATABASE_URL', ssl: !!dbConfig.ssl }
      : {
          host: dbConfig.host,
          port: dbConfig.port,
          database: dbConfig.database,
          user: dbConfig.user,
        });
  } catch (err) {
    console.error('Failed to initialize PostgreSQL connection pool:', err);
    throw err;
  }
}

// Get a client from the pool (for transactions or complex operations)
async function getConnection() {
  try {
    const client = await pool.connect();
    return client;
  } catch (err) {
    console.error('Error acquiring database connection:', err);
    throw err;
  }
}

// Release a client back to the pool
async function releaseConnection(client) {
  try {
    await client.release();
  } catch (err) {
    console.error('Error releasing database connection:', err);
  }
}

// Close the connection pool
async function closePool() {
  try {
    await pool.end();
    console.log('PostgreSQL connection pool closed');
  } catch (err) {
    console.error('Error closing PostgreSQL connection pool:', err);
    throw err;
  }
}

// Get the underlying pool instance (for advanced use)
function getPool() {
  return pool;
}

// Export all functions
module.exports = {
  initDatabase,
  query,
  getConnection,
  releaseConnection,
  closePool,
  getPool,
  Pool,
};

// Graceful shutdown handler
process.on('SIGTERM', async () => {
  try {
    await closePool();
    console.log('PostgreSQL pool closed via SIGTERM');
    process.exit(0);
  } catch (err) {
    console.error('Error closing pool during SIGTERM:', err);
    process.exit(1);
  }
});

process.on('SIGINT', async () => {
  try {
    await closePool();
    console.log('PostgreSQL pool closed via SIGINT');
    process.exit(0);
  } catch (err) {
    console.error('Error closing pool during SIGINT:', err);
    process.exit(1);
  }
});