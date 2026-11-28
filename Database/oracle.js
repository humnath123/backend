const oracledb = require('oracledb');

// Set oracle client path if needed (Windows)
if (process.platform === 'win32') {
  // oracledb will look for InstantClient in common places
  // or set ORACLE_HOME environment variable
}

let pool;

async function initDatabase() {
  try {
    pool = await oracledb.createPool({
      user: process.env.ORACLE_USER,
      password: process.env.ORACLE_PASSWORD,
      connectString: process.env.ORACLE_CONNECT_STRING,
      // pool parameters
      poolMin: 2,
      poolMax: 10,
      poolIncrement: 1,
      // timeout for acquiring a connection from the pool (ms)
      timeout: 60000,
      // enable OCI tracing for debugging
      // enableStatistics: true
    });
    console.log('Oracle connection pool initialized');
  } catch (err) {
    console.error('Failed to initialize Oracle connection pool:', err);
    throw err;
  }
}

async function getConnection() {
  let connection;
  try {
    connection = await pool.getConnection();
    return connection;
  } catch (err) {
    console.error('Error acquiring database connection:', err);
    throw err;
  }
}

async function releaseConnection(connection) {
  try {
    await connection.close();
  } catch (err) {
    console.error('Error releasing database connection:', err);
  }
}

async function closePool() {
  try {
    await pool.close();
    console.log('Oracle connection pool closed');
  } catch (err) {
    console.error('Error closing Oracle connection pool:', err);
  }
}

module.exports = {
  initDatabase,
  getConnection,
  releaseConnection,
  closePool,
  oracledb
};