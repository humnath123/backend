const pool = require('../Database/pg.js').getPool();

/**
 * Blood Inventory model - manages blood bank inventory
 * Groups: A+, A-, B+, B-, AB+, AB-, O+, O-
 * Components: Whole Blood, PRBC, Platelets, FFP
 */

async function findByGroup(group) {
  try {
    const result = await pool.query(
      `SELECT inventory_id, batch_reference, group_name, component_type, 
               quantity, available_quantity, reserved_quantity, quarantined_quantity,
               damaged_quantity, collected_date, expiry_date, status, last_updated
       FROM blood_inventory WHERE group_name = $1`,
      [group]
    );
    
    if (result.rows.length === 0) return null;
    return result.rows[0];
  } catch (err) {
    console.error('Error finding inventory by group:', err);
    throw err;
  }
}

async function findById(inventoryId) {
  try {
    const result = await pool.query(
      `SELECT inventory_id, batch_reference, group_name, component_type, 
               quantity, available_quantity, reserved_quantity, quarantined_quantity,
               damaged_quantity, collected_date, expiry_date, status, last_updated
       FROM blood_inventory WHERE inventory_id = $1`,
      [inventoryId]
    );
    
    if (result.rows.length === 0) return null;
    return result.rows[0];
  } catch (err) {
    console.error('Error finding inventory by ID:', err);
    throw err;
  }
}

async function create(data) {
  try {
    const group = data.group;
    const component_type = data.component_type;
    const batch_reference = data.batch_reference;
    const quantity = Number(data.quantity);
    const collected_date = data.collected_date;
    const expiry_date = data.expiry_date;
    const blood_bank_id = data.blood_bank_id || null;
    const available_quantity = data.available_quantity ?? quantity;
    const reserved_quantity = data.reserved_quantity ?? 0;
    const quarantined_quantity = data.quarantined_quantity ?? 0;
    const damaged_quantity = data.damaged_quantity ?? 0;

    const status = data.status || 'QUARANTINED';

    const result = await pool.query(
      `INSERT INTO blood_inventory (
        blood_bank_id, batch_reference, group_name, component_type,
        quantity, available_quantity, reserved_quantity, quarantined_quantity,
        damaged_quantity, collected_date, expiry_date, status, last_updated
      ) VALUES (
        $1, $2, $3, $4,
        $5, $6, $7, $8, $9,
        $10, $11, $12, CURRENT_TIMESTAMP
      ) RETURNING inventory_id`,
      [
        blood_bank_id,
        batch_reference,
        group,
        component_type,
        quantity,
        available_quantity,
        reserved_quantity,
        quarantined_quantity,
        damaged_quantity,
        collected_date,
        expiry_date,
        status
      ]
    );

    return await findById(result.rows[0].inventory_id);
  } catch (err) {
    console.error('Error creating inventory:', err);
    throw err;
  }
}

async function updateStatus(inventoryId, newStatus) {
  try {
    await pool.query(
      `UPDATE blood_inventory SET status = $1, last_updated = CURRENT_TIMESTAMP WHERE inventory_id = $2`,
      [newStatus, inventoryId]
    );
    return true;
  } catch (err) {
    console.error('Error updating inventory status:', err);
    throw err;
  }
}

async function updateAvailableQuantity(inventoryId, newAvailable) {
  try {
    await pool.query(
      `UPDATE blood_inventory SET available_quantity = $1, last_updated = CURRENT_TIMESTAMP WHERE inventory_id = $2`,
      [newAvailable, inventoryId]
    );
    return true;
  } catch (err) {
    console.error('Error updating available quantity:', err);
    throw err;
  }
}

async function reserveStock(inventoryId, units) {
  try {
    // Check current available quantity
    const inventory = await findById(inventoryId);
    if (!inventory) throw new Error('Inventory not found');
    
    if (inventory.available_quantity < units) {
      throw new Error(`Insufficient available stock. Available: ${inventory.available_quantity}, Requested: ${units}`);
    }
    
    // Reserve the stock - decrement available, increment reserved
    await pool.query(
      `UPDATE blood_inventory SET 
         available_quantity = available_quantity - $1,
         reserved_quantity = reserved_quantity + $1,
         last_updated = CURRENT_TIMESTAMP 
       WHERE inventory_id = $2`,
      [units, inventoryId]
    );
    
    return true;
  } catch (err) {
    console.error('Error reserving stock:', err);
    throw err;
  }
}

async function releaseReservation(inventoryId) {
  try {
    // Release some reservation - increment available, decrement reserved
    // For now, release 1 unit or all depending on context
    await pool.query(
      `UPDATE blood_inventory SET 
         available_quantity = available_quantity + 1,
         reserved_quantity = reserved_quantity - 1,
         last_updated = CURRENT_TIMESTAMP 
       WHERE inventory_id = $1`,
      [inventoryId]
    );
    
    return true;
  } catch (err) {
    console.error('Error releasing reservation:', err);
    throw err;
  }
}

async function discardStock(inventoryId, reason) {
  try {
    // Mark stock as discarded - set status to WASTED, increment damaged
    await pool.query(
      `UPDATE blood_inventory SET 
         status = 'WASTED',
         damaged_quantity = damaged_quantity + 1,
         last_updated = CURRENT_TIMESTAMP 
       WHERE inventory_id = $1`,
      [inventoryId]
    );
    
    return true;
  } catch (err) {
    console.error('Error discarding stock:', err);
    throw err;
  }
}

module.exports = {
  findByGroup,
  findById,
  create,
  updateStatus,
  updateAvailableQuantity,
  reserveStock,
  releaseReservation,
  discardStock
};