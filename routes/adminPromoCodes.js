const express = require('express');
const router = express.Router();
const { body, param, query, validationResult } = require('express-validator');
const pool = require('../Database/pg.js').getPool();
const { auth, checkRole } = require('../Middleware/auth');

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

// Admin middleware
router.use(auth);
router.use(checkRole(['ADMIN']));

// @route   GET /api/admin/promo-codes
// @desc    List all promo codes with filters
// @access  Private (ADMIN only)
router.get('/promo-codes', async (req, res) => {
  try {
    const {
      page = 1, limit = 20, search, status, reward_type, is_published
    } = req.query;

    const where = [];
    const params = [];
    let paramCount = 0;

    if (search) {
      paramCount++;
      where.push(`(code ILIKE $${paramCount} OR name ILIKE $${paramCount} OR description ILIKE $${paramCount})`);
      params.push(`%${search}%`);
    }

    if (status === 'active') {
      where.push('is_active = 1');
    } else if (status === 'inactive') {
      where.push('is_active = 0');
    }

    if (reward_type) {
      paramCount++;
      where.push(`reward_type = $${paramCount}`);
      params.push(reward_type);
    }

    if (is_published !== undefined) {
      where.push(`is_published = ${is_published === 'true' ? 1 : 0}`);
    }

    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const lim = Math.min(parseInt(limit), 100);
    const off = (parseInt(page) - 1) * lim;

    paramCount++;
    params.push(lim);
    paramCount++;
    params.push(off);

    const sql = `
      SELECT 
        promo_id, code, name, description, reward_type, reward_value,
        partner_name, partner_details, min_donation_milestone,
        max_usage_limit, current_usage, start_date, expiry_date,
        is_active, is_published, created_by, created_at, updated_at
      FROM admin_promo_codes
      ${whereSql}
      ORDER BY created_at DESC
      LIMIT $${paramCount - 1} OFFSET $${paramCount}
    `;

    const countSql = `SELECT COUNT(*)::int AS total FROM admin_promo_codes ${whereSql}`;

    const [result, countResult] = await Promise.all([
      pool.query(sql, params),
      pool.query(countSql, params.slice(0, -2))
    ]);

    res.json({
      status: 'success',
      code: 200,
      data: {
        promoCodes: result.rows.map(p => ({
          ...p,
          start_date: p.start_date ? new Date(p.start_date).toISOString().split('T')[0] : null,
          expiry_date: p.expiry_date ? new Date(p.expiry_date).toISOString().split('T')[0] : null,
          created_at: p.created_at ? new Date(p.created_at).toISOString() : null,
          updated_at: p.updated_at ? new Date(p.updated_at).toISOString() : null
        })),
        pagination: {
          page: parseInt(page),
          limit: lim,
          total: parseInt(countResult.rows[0].total),
          pages: Math.ceil(parseInt(countResult.rows[0].total) / lim)
        }
      },
      message: 'Promo codes retrieved successfully'
    });
  } catch (err) {
    console.error('Get promo codes error:', err);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route   GET /api/admin/promo-codes/:id
// @desc    Get single promo code details with redemptions
// @access  Private (ADMIN only)
router.get('/promo-codes/:id', [
  param('id').isInt().withMessage('Valid promo code ID required')
], handleValidationErrors, async (req, res) => {
  try {
    const promoId = parseInt(req.params.id);

    const promoRes = await pool.query(
      `SELECT * FROM admin_promo_codes WHERE promo_id = $1`,
      [promoId]
    );

    if (!promoRes.rows.length) {
      return res.status(404).json({ status: 'error', code: 404, message: 'Promo code not found' });
    }

    const promo = promoRes.rows[0];

    // Get redemptions
    const redemptionsRes = await pool.query(
      `SELECT pcr.*, u.full_name, u.email, u.blood_group, u.mobile
       FROM promo_code_redemptions pcr
       JOIN users u ON u.user_id = pcr.user_id
       WHERE pcr.promo_id = $1
       ORDER BY pcr.redeemed_at DESC`,
      [promoId]
    );

    // Get eligible donors count
    const eligibleRes = await pool.query(
      `SELECT COUNT(*)::int as count
       FROM users u
       LEFT JOIN donor_profiles dp ON dp.user_id = u.user_id
       WHERE u.role_id = 2
         AND u.is_active = 1
         AND (dp.total_donations >= $1 OR $1 = 0)`,
      [promo.min_donation_milestone]
    );

    res.json({
      status: 'success',
      code: 200,
      data: {
        promoCode: {
          ...promo,
          start_date: promo.start_date ? new Date(promo.start_date).toISOString().split('T')[0] : null,
          expiry_date: promo.expiry_date ? new Date(promo.expiry_date).toISOString().split('T')[0] : null,
          created_at: promo.created_at ? new Date(promo.created_at).toISOString() : null,
          updated_at: promo.updated_at ? new Date(promo.updated_at).toISOString() : null
        },
        redemptions: redemptionsRes.rows.map(r => ({
          ...r,
          redeemed_at: r.redeemed_at ? new Date(r.redeemed_at).toISOString() : null
        })),
        eligibleDonorsCount: parseInt(eligibleRes.rows[0].count)
      },
      message: 'Promo code retrieved successfully'
    });
  } catch (err) {
    console.error('Get promo code error:', err);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route   POST /api/admin/promo-codes
// @desc    Create a new promo code
// @access  Private (ADMIN only)
router.post('/promo-codes', [
  body('code').notEmpty().withMessage('Promo code is required').isLength({ max: 50 }),
  body('name').notEmpty().withMessage('Name is required').isLength({ max: 200 }),
  body('description').optional().isLength({ max: 1000 }),
  body('reward_type').isIn(['DISCOUNT', 'VOUCHER', 'MERCHANDISE', 'PRIORITY_ACCESS', 'BADGE', 'OTHER']).withMessage('Invalid reward type'),
  body('reward_value').notEmpty().withMessage('Reward value is required').isLength({ max: 200 }),
  body('partner_name').optional().isLength({ max: 200 }),
  body('partner_details').optional().isLength({ max: 1000 }),
  body('min_donation_milestone').optional().isInt({ min: 0 }),
  body('max_usage_limit').optional().isInt({ min: -1 }),
  body('start_date').optional().matches(/^\d{4}-\d{2}-\d{2}$/),
  body('expiry_date').optional().matches(/^\d{4}-\d{2}-\d{2}$/),
  body('is_active').optional().isBoolean(),
  body('is_published').optional().isBoolean()
], handleValidationErrors, async (req, res) => {
  try {
    const {
      code, name, description, reward_type, reward_value,
      partner_name, partner_details, min_donation_milestone,
      max_usage_limit, start_date, expiry_date, is_active, is_published
    } = req.body;

    // Check for duplicate code
    const existing = await pool.query('SELECT promo_id FROM admin_promo_codes WHERE code = $1', [code.toUpperCase()]);
    if (existing.rows.length) {
      return res.status(409).json({ status: 'error', code: 409, message: 'Promo code already exists' });
    }

    const result = await pool.query(
      `INSERT INTO admin_promo_codes (
        code, name, description, reward_type, reward_value,
        partner_name, partner_details, min_donation_milestone,
        max_usage_limit, start_date, expiry_date, is_active, is_published, created_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
      RETURNING *`,
      [
        code.toUpperCase(), name, description || null, reward_type, reward_value,
        partner_name || null, partner_details || null,
        min_donation_milestone || 0,
        max_usage_limit !== undefined ? max_usage_limit : -1,
        start_date || null, expiry_date || null,
        is_active !== undefined ? is_active : 1,
        is_published !== undefined ? is_published : 0,
        req.user.id
      ]
    );

    res.status(201).json({
      status: 'success',
      code: 201,
      data: result.rows[0],
      message: 'Promo code created successfully'
    });
  } catch (err) {
    console.error('Create promo code error:', err);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route   PUT /api/admin/promo-codes/:id
// @desc    Update a promo code
// @access  Private (ADMIN only)
router.put('/promo-codes/:id', [
  param('id').isInt().withMessage('Valid promo code ID required'),
  body('name').optional().notEmpty().isLength({ max: 200 }),
  body('description').optional().isLength({ max: 1000 }),
  body('reward_type').optional().isIn(['DISCOUNT', 'VOUCHER', 'MERCHANDISE', 'PRIORITY_ACCESS', 'BADGE', 'OTHER']),
  body('reward_value').optional().notEmpty().isLength({ max: 200 }),
  body('partner_name').optional().isLength({ max: 200 }),
  body('partner_details').optional().isLength({ max: 1000 }),
  body('min_donation_milestone').optional().isInt({ min: 0 }),
  body('max_usage_limit').optional().isInt({ min: -1 }),
  body('start_date').optional().matches(/^\d{4}-\d{2}-\d{2}$/),
  body('expiry_date').optional().matches(/^\d{4}-\d{2}-\d{2}$/),
  body('is_active').optional().isBoolean(),
  body('is_published').optional().isBoolean()
], handleValidationErrors, async (req, res) => {
  try {
    const promoId = parseInt(req.params.id);
    const updates = [];
    const params = [];
    let paramCount = 0;

    const allowedFields = [
      'name', 'description', 'reward_type', 'reward_value',
      'partner_name', 'partner_details', 'min_donation_milestone',
      'max_usage_limit', 'start_date', 'expiry_date', 'is_active', 'is_published'
    ];

    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        paramCount++;
        updates.push(`${field} = $${paramCount}`);
        // Convert string "true"/"false" to boolean, then to integer (0/1) for DB
        let value = req.body[field];
        if (field === 'is_active' || field === 'is_published') {
          const boolVal = value === true || value === 'true';
          value = boolVal ? 1 : 0;
        }
        params.push(value);
      }
    }

    if (updates.length === 0) {
      return res.status(400).json({ status: 'error', code: 400, message: 'No fields to update' });
    }

    updates.push(`updated_at = CURRENT_TIMESTAMP`);
    paramCount++;
    params.push(promoId);

    const result = await pool.query(
      `UPDATE admin_promo_codes SET ${updates.join(', ')} WHERE promo_id = $${paramCount} RETURNING *`,
      params
    );

    if (!result.rows.length) {
      return res.status(404).json({ status: 'error', code: 404, message: 'Promo code not found' });
    }

    res.json({
      status: 'success',
      code: 200,
      data: result.rows[0],
      message: 'Promo code updated successfully'
    });
  } catch (err) {
    console.error('Update promo code error:', err);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route   DELETE /api/admin/promo-codes/:id
// @desc    Delete a promo code (soft delete by deactivating)
// @access  Private (ADMIN only)
router.delete('/promo-codes/:id', [
  param('id').isInt().withMessage('Valid promo code ID required')
], handleValidationErrors, async (req, res) => {
  try {
    const promoId = parseInt(req.params.id);

    const result = await pool.query(
      `UPDATE admin_promo_codes SET is_active = 0, is_published = 0, updated_at = CURRENT_TIMESTAMP WHERE promo_id = $1 RETURNING promo_id`,
      [promoId]
    );

    if (!result.rows.length) {
      return res.status(404).json({ status: 'error', code: 404, message: 'Promo code not found' });
    }

    res.json({
      status: 'success',
      code: 200,
      data: { promoId: result.rows[0].promo_id },
      message: 'Promo code deactivated successfully'
    });
  } catch (err) {
    console.error('Delete promo code error:', err);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route   PUT /api/admin/promo-codes/:id/publish
// @desc    Publish/unpublish a promo code
// @access  Private (ADMIN only)
router.put('/promo-codes/:id/publish', [
  param('id').isInt().withMessage('Valid promo code ID required'),
  body('is_published').isBoolean().withMessage('is_published must be boolean')
], handleValidationErrors, async (req, res) => {
  try {
    const promoId = parseInt(req.params.id);
    // Convert string "true"/"false" to boolean, then to integer (0/1) for DB
    const is_published_bool = req.body.is_published === true || req.body.is_published === 'true';
    const is_published = is_published_bool ? 1 : 0;

    const promo = await pool.query('SELECT is_active FROM admin_promo_codes WHERE promo_id = $1', [promoId]);
    if (!promo.rows.length) {
      return res.status(404).json({ status: 'error', code: 404, message: 'Promo code not found' });
    }

    if (is_published && !promo.rows[0].is_active) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Cannot publish inactive promo code' });
    }

    const result = await pool.query(
      `UPDATE admin_promo_codes SET is_published = $1, updated_at = CURRENT_TIMESTAMP WHERE promo_id = $2 RETURNING *`,
      [is_published, promoId]
    );

    res.json({
      status: 'success',
      code: 200,
      data: result.rows[0],
      message: `Promo code ${is_published_bool ? 'published' : 'unpublished'} successfully`
    });
  } catch (err) {
    console.error('Publish promo code error:', err);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

module.exports = router;