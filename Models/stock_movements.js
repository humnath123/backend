const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'eblood',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
});

/**
 * Stock Movement model - tracks all stock movements/transactions
 */

async function create(data) {
  try {
    const inventoryId = data.inventory_id;
    const movementType = data.movement_type;
    const quantity = data.quantity;
    const notes = data.notes || '';
    const movedBy = data.moved_by || null;
    const moveDate = data.move_date || new Date();
    
    const result = await pool.query(
      `INSERT INTO stock_movements (
        movement_id, inventory_id, movement_type, quantity, previous_quantity, new_quantity, moved_by, move_date, notes
      ) VALUES (
        DEFAULT, $1, $2, $3, $4, $5, $6, $7, $8
      ) RETURNING movement_id, inventory_id, movement_type, quantity, previous_quantity, new_quantity, moved_by, move_date, notes`,
      [
        inventoryId,
        movementType,
        quantity,
        data.prevQuantity || 0,
        data.newQuantity || 0,
        movedBy,
        moveDate,
        notes
      ]
    );
    
    return { movement_id: result.rows[0].movement_id, ...data };
  } catch (err) {
    console.error('Error creating stock movement:', err);
    throw err;
  }
}

async function getByInventoryId(inventoryId) {
  try {
    const result = await pool.query(
      `SELECT movement_id, movement_type, quantity, previous_quantity, new_quantity, moved_by, move_date, notes
       FROM stock_movements WHERE inventory_id = $1
       ORDER BY move_date DESC`,
      [inventoryId]
    );
    
    return result.rows || [];
  } catch (err) {
    console.error('Error getting stock movements:', err);
    throw err;
  }
}

async function getRecent(limit = 10) {
  try {
    const result = await pool.query(
      `SELECT movement_id, inventory_id, movement_type, quantity, moved_by, move_date, notes
       FROM stock_movements
       ORDER BY move_date DESC
       LIMIT $1`,
      [limit]
    );
    
    return result.rows || [];
  } catch (err) {
    console.error('Error getting recent movements:', err);
    throw err;
  }
}

module.exports = {
  create,
  getByInventoryId,
  getRecent
};