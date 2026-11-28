/**
 * Health check endpoint
 * Verifies database connectivity and basic service health
 */

const { getPool } = require('../Database/pg');

exports.healthCheck = async (req, res) => {
  try {
    const pool = getPool();
    // Simple query to verify connectivity
    const result = await pool.query('SELECT NOW() AS healthy');
    res.json({
      status: 'success',
      message: 'Service is healthy',
      database: 'connected',
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    console.error('Health check failed:', err);
    res.status(503).json({
      status: 'error',
      message: 'Service unavailable - database connection failed',
      timestamp: new Date().toISOString()
    });
  }
};