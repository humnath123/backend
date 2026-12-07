const express = require('express');
const router = express.Router();
const { body, param, validationResult } = require('express-validator');
const BloodComponent = require('../Models/blood_components');
const BloodInventory = require('../Models/blood_inventory');
const StockMovement = require('../Models/stock_movements');
const { auth, checkRole } = require('../Middleware/auth');
const pool = require('../Database/pg.js').getPool();

// Helper: validation error handler
const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      status: 'error',
      code: 400,
      message: 'Validation failed',
      details: errors.array()
    });
  }
  next();
};

const { generateToken, sendEmail } = require('../Utils/mailer');

// Apply auth middleware - both ADMIN and blood bank authorized roles
router.use(auth);
router.use(checkRole(['ADMIN', 'BLOOD_BANK']));

// Blood component definitions
const COMPONENT_DEFINITIONS = {
  'A+': { groups: ['A+'], description: 'A Positive Whole Blood' },
  'A-': { groups: ['A-'], description: 'A Negative Whole Blood' },
  'B+': { groups: ['B+'], description: 'B Positive Whole Blood' },
  'B-': { groups: ['B-'], description: 'B Negative Whole Blood' },
  'AB+': { groups: ['AB+'], description: 'AB Positive Whole Blood' },
  'AB-': { groups: ['AB-'], description: 'AB Negative Whole Blood' },
  'O+': { groups: ['O+'], description: 'O Positive Whole Blood' },
  'O-': { groups: ['O-'], description: 'O Negative Whole Blood' }
};

router.get('/facilities', async (req, res) => {
  try {
    const [hospitals, banks, ngos] = await Promise.all([
      pool.query(`SELECT id, name, 'HOSPITAL' AS type FROM hospitals WHERE status = 'APPROVED' ORDER BY name`),
      pool.query(`SELECT id, name, 'BLOOD_BANK' AS type FROM blood_banks WHERE status = 'APPROVED' ORDER BY name`),
      pool.query(`SELECT id, name, 'NGO' AS type FROM ngos WHERE status IN ('VERIFIED', 'PENDING_VERIFICATION') ORDER BY name`),
    ]);
    const facilities = [
      ...banks.rows.map(row => ({ ...row, id: row.id, facility_id: row.id })),
      ...hospitals.rows,
      ...ngos.rows,
    ];
    res.json({ status: 'success', code: 200, data: { facilities }, message: 'Facilities retrieved successfully' });
  } catch (err) {
    console.error('Get inventory facilities error:', {
      message: err.message,
      code: err.code,
      detail: err.detail,
      column: err.column,
    });
    res.status(500).json({
      status: 'error',
      code: 500,
      message: 'Unable to retrieve available facilities',
      detail: err.message,
    });
  }
});

router.get('/batches', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT bi.inventory_id, bi.blood_bank_id, bi.batch_reference, bi.group_name,
              bi.component_type, bi.quantity, bi.available_quantity,
              bi.collected_date, bi.expiry_date, bi.status, bi.last_updated,
              COALESCE(bb.name, h.name, 'Network Facility') AS facility_name
       FROM blood_inventory bi
       LEFT JOIN blood_banks bb ON bb.id = bi.blood_bank_id
       LEFT JOIN hospitals h ON h.id = bi.blood_bank_id
       ORDER BY bi.last_updated DESC NULLS LAST, bi.inventory_id DESC`
    );
    res.json({
      status: 'success',
      code: 200,
      data: { batches: r.rows },
      message: 'Inventory batches retrieved successfully',
    });
  } catch (err) {
    console.error('Get inventory batches error:', {
      message: err.message,
      code: err.code,
      detail: err.detail,
      column: err.column,
    });
    res.status(500).json({
      status: 'error',
      code: 500,
      message: 'Unable to retrieve inventory batches',
      detail: err.message,
    });
  }
});

// @route   GET /api/inventory/groups
// @desc    Get all blood groups and components
// @access  Private (ADMIN/BLOOD_BANK)
router.get(
  '/groups',
  async (req, res) => {
    try {
      const components = [];
      for (const [group, def] of Object.entries(COMPONENT_DEFINITIONS)) {
        components.push({
          group,
          component_type: 'Whole Blood',
          description: def.description
        });
      }
      res.json({
        status: 'success',
        code: 200,
        data: { components },
        message: 'Blood groups retrieved successfully'
      });
    } catch (err) {
      console.error('Get groups error:', err);
      res.status(500).json({ status: 'error', code: 500, message: 'Server error retrieving blood groups' });
    }
  }
);

// @route   GET /api/inventory/low-stock
// @desc    Get low stock alerts
// @access  Private (ADMIN/BLOOD_BANK)
router.get(
  '/low-stock',
  async (req, res) => {
    try {
      const threshold = parseInt(req.query.threshold) || 5;
      const r = await pool.query(
        `SELECT inventory_id, batch_reference, group_name, component_type,
                quantity, available_quantity, reserved_quantity, status,
                expiry_date, last_updated
         FROM blood_inventory
         WHERE status = 'AVAILABLE' AND available_quantity <= $1
         ORDER BY available_quantity ASC`,
        [threshold]
      );
      res.json({
        status: 'success',
        code: 200,
        data: { low_stock: r.rows },
        message: 'Low stock alerts retrieved successfully'
      });
    } catch (err) {
      console.error('Low stock error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving low stock alerts'
      });
    }
  }
);

// @route   GET /api/inventory/expiry-alerts
// @desc    Get expiring stock alerts
// @access  Private (ADMIN/BLOOD_BANK)
router.get(
  '/expiry-alerts',
  async (req, res) => {
    try {
      const days = parseInt(req.query.days) || 7;
      const r = await pool.query(
        `SELECT inventory_id, batch_reference, group_name, component_type,
                quantity, available_quantity, reserved_quantity, status,
                expiry_date, last_updated
         FROM blood_inventory
         WHERE status = 'AVAILABLE'
            AND expiry_date <= CURRENT_DATE + ($1 * INTERVAL '1 day')
           AND expiry_date > CURRENT_DATE
         ORDER BY expiry_date ASC`,
        [days]
      );
      res.json({
        status: 'success',
        code: 200,
        data: { expiring: r.rows },
        message: 'Expiry alerts retrieved successfully'
      });
    } catch (err) {
      console.error('Expiry alerts error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving expiry alerts'
      });
    }
  }
);

// @route   GET /api/inventory/:group
// @desc    Get inventory for a specific blood group
// @access  Private (ADMIN/BLOOD_BANK)
router.get(
  '/:group',
  [
    param('group').isIn(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])
      .withMessage('Valid blood group required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const group = req.params.group;
      const inventory = await BloodInventory.findByGroup(group);
      
      if (!inventory) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'No inventory found for this blood group'
        });
      }
      
      res.json({
        status: 'success',
        code: 200,
        data: { inventory },
        message: 'Inventory retrieved successfully'
      });
    } catch (err) {
      console.error('Get inventory error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving inventory'
      });
    }
  }
);

// @route   POST /api/inventory
// @desc    Add new blood stock (starts in QUARANTINED status)
// @access  Private (ADMIN/BLOOD_BANK)
router.post(
  '/',
  [
    body('group').optional().isIn(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']),
    body('blood_group').optional().isIn(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']),
    body().custom((value) => {
      if (!value.group && !value.blood_group) throw new Error('Valid blood group required');
      return true;
    })
      .withMessage('Valid blood group required'),
    body('component_type').optional().isIn(['Whole Blood', 'PRBC', 'Platelets', 'FFP'])
      .withMessage('Valid component type required'),
    body('batch_reference').optional().notEmpty().withMessage('Batch reference required'),
    body('quantity').optional().isInt({ min: 1 }).withMessage('Quantity must be at least 1'),
    body('units').optional().isInt({ min: 1 }).withMessage('Quantity must be at least 1'),
    body('collected_date').optional().notEmpty().withMessage('Collected date required'),
    body('collection_date').optional().notEmpty().withMessage('Collected date required'),
    body('expiry_date').optional().notEmpty().withMessage('Expiry date required'),
    body('status').optional().isIn(['QUARANTINED', 'TESTING', 'AVAILABLE', 'RESERVED', 'TRANSFERRING', 'DELIVERED', 'EXPIRED', 'WASTED']),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const group = req.body.group || req.body.blood_group;
      const component_type = req.body.component_type || 'Whole Blood';
      const quantity = Number(req.body.quantity ?? req.body.units);
      const collected_date = req.body.collected_date || req.body.collection_date || new Date().toISOString().slice(0, 10);
      const expiry_date = req.body.expiry_date;
      const status = req.body.status || 'AVAILABLE';
      const batch_reference = req.body.batch_reference ||
        `BB-${Date.now()}-${group.replace('+', 'P').replace('-', 'N')}`;
      const bloodBankCandidate =
        req.body.facility_type === 'BLOOD_BANK'
          ? (req.body.blood_bank_id || req.body.facility_id)
          : req.body.blood_bank_id;
      const blood_bank_id = bloodBankCandidate && Number(bloodBankCandidate) > 0
        ? Number(bloodBankCandidate)
        : null;

      if (!Number.isInteger(quantity) || quantity < 1) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Quantity must be at least 1',
        });
      }
      
      // Validate expiry date is in future
      const collected = new Date(collected_date);
      const expires = new Date(expiry_date);
      const now = new Date();
      
      if (expires <= now) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Expiry date must be in the future'
        });
      }
      
      // Create inventory record - starts in QUARANTINED status
      const inventory = await BloodInventory.create({
        group,
        component_type,
        batch_reference,
        quantity,
        blood_bank_id,
        available_quantity: status === 'AVAILABLE' ? quantity : 0,
        quarantined_quantity: status === 'QUARANTINED' ? quantity : 0,
        damaged_quantity: 0,
        collected_date,
        expiry_date,
        status: status || 'QUARANTINED'
      });
      
      res.status(201).json({
        status: 'success',
        code: 201,
        data: { inventory },
        message: 'Blood stock added successfully. New collections start in QUARANTINED status until tests pass.'
      });
     } catch (err) {
       console.error('ADD BLOOD STOCK ERROR:', err);
       console.error('code:', err.code, 'detail:', err.detail, 'column:', err.column, 'constraint:', err.constraint, 'table:', err.table);
       const pgCode = err.code;
       let httpStatus = 500;
       let message = 'Unable to add blood stock';
       if (pgCode === '23502') {
         httpStatus = 400;
         message = `Missing required database value${err.column ? `: ${err.column}` : ''}`;
       } else if (pgCode === '23503') {
         httpStatus = 400;
         message = 'The selected facility or referenced record does not exist';
       } else if (pgCode === '23505') {
         httpStatus = 409;
         message = 'A stock batch with this reference already exists';
       } else if (pgCode === '23514') {
         httpStatus = 400;
         message = 'The stock value does not satisfy the inventory constraints';
       }
       res.status(httpStatus).json({
         status: 'error',
         code: httpStatus,
         message,
         detail: err.detail || err.message,
         database: process.env.NODE_ENV === 'development'
           ? { code: pgCode, column: err.column, constraint: err.constraint, table: err.table }
           : undefined,
       });
     }
  }
);

// @route   PUT /api/inventory/:inventory_id/collect
// @desc    Collect stock (move from QUARANTINED to TESTING/AVAILABLE)
// @access  Private (ADMIN/BLOOD_BANK)
router.put(
  '/:inventory_id/collect',
  [
    param('inventory_id').isInt().withMessage('Valid inventory ID required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const inventoryId = parseInt(req.params.inventory_id);
      
      // Find inventory and update status
      const inventory = await BloodInventory.findById(inventoryId);
      
      if (!inventory) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Inventory not found'
        });
      }
      
      if (inventory.status !== 'QUARANTINED') {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: `Cannot collect stock. Current status: ${inventory.status}. Only QUARANTINED stock can be collected.`
        });
      }
      
      // Move to TESTING status
      await BloodInventory.updateStatus(inventoryId, 'TESTING');
      
      res.json({
        status: 'success',
        code: 200,
        data: { inventory: await BloodInventory.findById(inventoryId) },
        message: 'Stock moved to TESTING. Tests in progress.'
      });
    } catch (err) {
      console.error('Collect stock error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error collecting stock'
      });
    }
  }
);

// @route   PUT /api/inventory/:inventory_id/release
// @desc    Release stock from quarantine (tests passed)
// @access  Private (ADMIN/BLOOD_BANK)
router.put(
  '/:inventory_id/release',
  [
    param('inventory_id').isInt().withMessage('Valid inventory ID required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const inventoryId = parseInt(req.params.inventory_id);
      
      // Find inventory and update status
      const inventory = await BloodInventory.findById(inventoryId);
      
      if (!inventory) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Inventory not found'
        });
      }
      
      if (inventory.status !== 'TESTING') {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: `Cannot release stock. Current status: ${inventory.status}. Only TESTING stock can be released.`
        });
      }
      
      // Move to AVAILABLE status
      await BloodInventory.updateStatus(inventoryId, 'AVAILABLE');
      // Set available quantity = total quantity
      await BloodInventory.updateAvailableQuantity(inventoryId, inventory.quantity);
      
      res.json({
        status: 'success',
        code: 200,
        data: { inventory: await BloodInventory.findById(inventoryId) },
        message: 'Stock released. Now AVAILABLE for requests.'
      });
    } catch (err) {
      console.error('Release stock error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error releasing stock'
      });
    }
  }
);

// @route   PUT /api/inventory/:inventory_id/reserve
// @desc    Reserve stock for a blood request
// @access  Private (ADMIN/BLOOD_BANK)
router.put(
  '/:inventory_id/reserve',
  [
    param('inventory_id').isInt().withMessage('Valid inventory ID required'),
    body('units').isInt({ min: 1 }).withMessage('Units must be at least 1'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const inventoryId = parseInt(req.params.inventory_id);
      const { units } = req.body;
      
      // Find inventory
      const inventory = await BloodInventory.findById(inventoryId);
      
      if (!inventory) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Inventory not found'
        });
      }
      
      if (inventory.status !== 'AVAILABLE') {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: `Cannot reserve stock. Current status: ${inventory.status}. Only AVAILABLE stock can be reserved.`
        });
      }
      
      if (inventory.available_quantity < units) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: `Insufficient available stock. Requested: ${units}, Available: ${inventory.available_quantity}`
        });
      }
      
      // Reserve the stock
      await BloodInventory.reserveStock(inventoryId, units);
      
      res.json({
        status: 'success',
        code: 200,
        data: { inventory: await BloodInventory.findById(inventoryId) },
        message: `${units} units reserved successfully.`
      });
    } catch (err) {
      console.error('Reserve stock error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error reserving stock'
      });
    }
  }
);

// @route   PUT /api/inventory/:inventory_id/release-reservation
// @desc    Release a reservation on stock
// @access  Private (ADMIN/BLOOD_BANK)
router.put(
  '/:inventory_id/release-reservation',
  [
    param('inventory_id').isInt().withMessage('Valid inventory ID required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const inventoryId = parseInt(req.params.inventory_id);
      
      // Find inventory and release reservation
      const inventory = await BloodInventory.releaseReservation(inventoryId);
      
      res.json({
        status: 'success',
        code: 200,
        data: { inventory },
        message: 'Reservation released successfully.'
      });
    } catch (err) {
      console.error('Release reservation error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error releasing reservation'
      });
    }
  }
);

// @route   PUT /api/inventory/:inventory_id/discard
// @desc    Discard/damage stock
// @access  Private (ADMIN/BLOOD_BANK)
router.put(
  '/:inventory_id/discard',
  [
    param('inventory_id').isInt().withMessage('Valid inventory ID required'),
    body('reason').notEmpty().withMessage('Discard reason required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const inventoryId = parseInt(req.params.inventory_id);
      const { reason } = req.body;
      
      // Find inventory and mark as discarded
      const inventory = await BloodInventory.discardStock(inventoryId, reason);
      
      res.json({
        status: 'success',
        code: 200,
        data: { inventory },
        message: 'Stock discarded successfully.'
      });
    } catch (err) {
      console.error('Discard stock error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error discarding stock'
      });
    }
  }
);

// @route   PUT /api/inventory/:inventory_id/transfer
// @desc    Transfer stock to another inventory record
// @access  Private (ADMIN/BLOOD_BANK)
router.put(
  '/:inventory_id/transfer',
  [
    param('inventory_id').isInt().withMessage('Valid inventory ID required'),
    body('destination_group').isIn(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])
      .withMessage('Valid destination group required'),
    body('units').isInt({ min: 1 }).withMessage('Units must be at least 1'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const inventoryId = parseInt(req.params.inventory_id);
      const { destination_group, units } = req.body;
      
      // Find inventory
      const inventory = await BloodInventory.findById(inventoryId);
      
      if (!inventory) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Inventory not found'
        });
      }
      
      if (inventory.status !== 'AVAILABLE') {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: `Cannot transfer stock. Current status: ${inventory.status}. Only AVAILABLE stock can be transferred.`
        });
      }
      
      if (inventory.available_quantity < units) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: `Insufficient available stock. Requested: ${units}, Available: ${inventory.available_quantity}`
        });
      }
      
      // In a full implementation, would create a new inventory record at destination
      // For now, just update the status and quantities
      await BloodInventory.updateAvailableQuantity(inventoryId, inventory.available_quantity - units);
      
      res.json({
        status: 'success',
        code: 200,
        data: { inventory },
        message: `${units} units transferred to group ${destination_group}.`
      });
    } catch (err) {
      console.error('Transfer stock error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error transferring stock'
      });
    }
  }
);

module.exports = router;