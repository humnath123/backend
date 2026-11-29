/**
 * Transaction helper for the shared PostgreSQL pool.
 *
 * Uses the single application pool (Database/pg.js) so no second connection
 * is created. The callback receives a pg client and must run all of its
 * queries through it; resolving commits, throwing rolls back.
 *
 * @param {(client: import('pg').PoolClient) => Promise<any>} fn
 * @returns {Promise<any>} Whatever the callback resolved with
 */
const { getConnection, releaseConnection } = require('../Database/pg.js');

async function withTransaction(fn) {
  const client = await getConnection();

  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      console.error('Transaction rollback error:', rollbackErr.message);
    }
    throw err;
  } finally {
    await releaseConnection(client);
  }
}

module.exports = { withTransaction };
