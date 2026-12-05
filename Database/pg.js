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

// Connection pool with optimal configuration for e-Blood application (cloud/Render resilient)
const pool = new Pool({
  ...dbConfig,
  max: parseInt(process.env.DB_POOL_MAX, 10) || 20,
  min: parseInt(process.env.DB_POOL_MIN, 10) || 0,
  idleTimeoutMillis: parseInt(process.env.DB_IDLE_TIMEOUT, 10) || 10000,
  connectionTimeoutMillis: parseInt(process.env.DB_CONNECTION_TIMEOUT, 10) || 30000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
  // Enable statement timeout for safety (30 seconds)
  statement_timeout: parseInt(process.env.DB_STATEMENT_TIMEOUT, 10) || 30000,
});

const TRANSIENT_CODES = new Set(['ECONNRESET', 'EPIPE', 'ETIMEDOUT', '57P01', '57P02', '57P03']);
function isTransientConnectionError(err) {
  if (!err) return false;
  if (err.code && TRANSIENT_CODES.has(err.code)) return true;
  const msg = String(err.message || '');
  return /ECONNRESET|Connection terminated unexpectedly|socket hang up|read ECONNRESET/i.test(msg);
}

// Handle pool-level errors to prevent uncaught exceptions from idle connection drops
pool.on('error', (err) => {
  if (isTransientConnectionError(err)) {
    console.warn('PostgreSQL idle connection closed by peer (pool will reconnect on demand):', err.message);
  } else {
    console.error('PostgreSQL pool idle error:', err.message);
  }
});

// Query helper that automatically handles client acquisition, transient reconnects, and release
async function query(text, params = [], options = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const client = await pool.connect();
    let destroyClient = false;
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
      if (attempt === 0 && isTransientConnectionError(err)) {
        destroyClient = true;
        console.warn('Retrying query after transient PostgreSQL connection drop:', err.message);
        continue;
      }
      console.error('Query error:', err.message, text);
      throw err;
    } finally {
      client.release(destroyClient);
    }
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