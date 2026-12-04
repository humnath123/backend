const express = require('express');
const router = express.Router();
const { auth, checkRole } = require('../Middleware/auth');
const { body, param, query, validationResult } = require('express-validator');
const escalationService = require('../services/notificationEscalation');
const pool = require('../Database/pg.js').getPool();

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

// @route   POST /api/notifications/escalate/:requestId
// @desc    Manually trigger notification escalation for a request
// @access  Private (Hospital/NGO/Blood Bank/Admin)
router.post(
  '/escalate/:requestId',
  auth,
  checkRole(['HOSPITAL', 'NGO', 'BLOOD_BANK', 'ADMIN']),
  [
    param('requestId').isInt().withMessage('Valid request ID required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const requestId = parseInt(req.params.requestId);
      const result = await escalationService.escalateNotifications(requestId);
      
      if (result.escalated) {
        res.json({
          status: 'success',
          code: 200,
          data: result,
          message: `Escalation completed. Notified ${result.donorsNotified} new donors from ${result.newGroup} group.`
        });
      } else {
        res.json({
          status: 'success',
          code: 200,
          data: result,
          message: result.reason || 'No escalation needed'
        });
      }
    } catch (err) {
      console.error('Manual escalation error:', err);
      res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
    }
  }
);

// @route   GET /api/notifications/escalation/status/:requestId
// @desc    Get escalation status for a request
// @access  Private (Hospital/NGO/Blood Bank/Admin)
router.get(
  '/escalation/status/:requestId',
  auth,
  checkRole(['HOSPITAL', 'NGO', 'BLOOD_BANK', 'ADMIN']),
  [
    param('requestId').isInt().withMessage('Valid request ID required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const requestId = parseInt(req.params.requestId);
      
      // Get all matches for this request
      const matchesRes = await pool.query(
        `SELECT dm.*, u.blood_group, u.full_name, u.email, u.responded, u.declined
         FROM donor_matches dm
         JOIN users u ON u.user_id = dm.user_id
         WHERE dm.request_id = $1
         ORDER BY dm.created_at ASC`,
        [requestId]
      );
      
      // Group by blood group
      const byGroup = {};
      matchesRes.rows.forEach(m => {
        if (!byGroup[m.blood_group]) byGroup[m.blood_group] = [];
        byGroup[m.blood_group].push(m);
      });
      
      // Calculate stats
      const totalNotified = matchesRes.rows.length;
      const totalResponded = matchesRes.rows.filter(m => m.responded).length;
      const totalDeclined = matchesRes.rows.filter(m => m.declined).length;
      const responseRate = totalNotified > 0 ? Math.round((totalResponded / totalNotified) * 100) : 0;
      
      // Get escalation history from audit logs
      const escalationRes = await pool.query(
        `SELECT * FROM audit_logs 
         WHERE action = 'NOTIFICATION_ESCALATION' AND entity_type = 'blood_request' AND entity_id = $1
         ORDER BY created_at DESC`,
        [requestId]
      );
      
      res.json({
        status: 'success',
        code: 200,
        data: {
          requestId,
          totalNotified,
          totalResponded,
          totalDeclined,
          responseRate,
          byBloodGroup: Object.entries(byGroup).map(([group, matches]) => ({
            bloodGroup: group,
            notified: matches.length,
            responded: matches.filter(m => m.responded).length,
            declined: matches.filter(m => m.declined).length
          })),
          escalationHistory: escalationRes.rows
        },
        message: 'Escalation status retrieved'
      });
    } catch (err) {
      console.error('Escalation status error:', err);
      res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
    }
  }
);

// @route   POST /api/notifications/escalation/check-all
// @desc    Run escalation check for all pending requests (admin only)
// @access  Private (Admin)
router.post(
  '/escalation/check-all',
  auth,
  checkRole(['ADMIN']),
  async (req, res) => {
    try {
      const results = await escalationService.runEscalationCheck();
      res.json({
        status: 'success',
        code: 200,
        data: { checked: results.length, results },
        message: `Escalation check completed for ${results.length} requests`
      });
    } catch (err) {
      console.error('Escalation check all error:', err);
      res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
    }
  }
);

// @route   GET /api/notifications/preferences
// @desc    Get user notification preferences
// @access  Private
router.get('/preferences', auth, async (req, res) => {
  try {
    const prefsRes = await pool.query(
      'SELECT * FROM notification_preferences WHERE user_id = $1',
      [req.user.id]
    );
    
    if (!prefsRes.rows.length) {
      // Create default preferences
      const newPrefs = await pool.query(
        `INSERT INTO notification_preferences (user_id) VALUES ($1) RETURNING *`,
        [req.user.id]
      );
      return res.json({ status: 'success', code: 200, data: newPrefs.rows[0], message: 'Default preferences created' });
    }
    
    res.json({ status: 'success', code: 200, data: prefsRes.rows[0], message: 'Preferences retrieved' });
  } catch (err) {
    console.error('Get preferences error:', err);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route   PUT /api/notifications/preferences
// @desc    Update user notification preferences
// @access  Private
router.put('/preferences', auth, [
  body('blood_request_alerts').optional().isInt({ min: 0, max: 1 }),
  body('donor_invite_alerts').optional().isInt({ min: 0, max: 1 }),
  body('donation_reminders').optional().isInt({ min: 0, max: 1 }),
  body('camp_reminders').optional().isInt({ min: 0, max: 1 }),
  body('delivery_updates').optional().isInt({ min: 0, max: 1 }),
  body('certificate_alerts').optional().isInt({ min: 0, max: 1 }),
  body('reward_alerts').optional().isInt({ min: 0, max: 1 }),
  body('security_alerts').optional().isInt({ min: 0, max: 1 }),
  body('org_updates').optional().isInt({ min: 0, max: 1 }),
  body('inventory_alerts').optional().isInt({ min: 0, max: 1 }),
  body('ai_responses').optional().isInt({ min: 0, max: 1 }),
  body('marketing_emails').optional().isInt({ min: 0, max: 1 }),
  body('push_enabled').optional().isInt({ min: 0, max: 1 }),
  body('email_enabled').optional().isInt({ min: 0, max: 1 }),
  body('sms_enabled').optional().isInt({ min: 0, max: 1 }),
  body('quiet_hours_start').optional().matches(/^([01]?[0-9]|2[0-3]):[0-5][0-9]$/),
  body('quiet_hours_end').optional().matches(/^([01]?[0-9]|2[0-3]):[0-5][0-9]$/),
  body('timezone').optional().isString(),
], handleValidationErrors, async (req, res) => {
  try {
    const updates = [];
    const values = [req.user.id];
    let paramCount = 1;
    
    const allowedFields = [
      'blood_request_alerts', 'donor_invite_alerts', 'donation_reminders',
      'camp_reminders', 'delivery_updates', 'certificate_alerts',
      'reward_alerts', 'security_alerts', 'org_updates',
      'inventory_alerts', 'ai_responses', 'marketing_emails',
      'push_enabled', 'email_enabled', 'sms_enabled',
      'quiet_hours_start', 'quiet_hours_end', 'timezone'
    ];
    
    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        paramCount++;
        updates.push(`${field} = $${paramCount}`);
        values.push(req.body[field]);
      }
    }
    
    if (updates.length === 0) {
      return res.status(400).json({ status: 'error', code: 400, message: 'No valid fields to update' });
    }
    
    updates.push('updated_at = CURRENT_TIMESTAMP');
    
    const result = await pool.query(
      `UPDATE notification_preferences SET ${updates.join(', ')} WHERE user_id = $1 RETURNING *`,
      values
    );
    
    if (!result.rows.length) {
      // Create if not exists
      const newPrefs = await pool.query(
        `INSERT INTO notification_preferences (user_id, ${allowedFields.filter(f => req.body[f] !== undefined).join(', ')}) 
         VALUES ($1, ${allowedFields.filter(f => req.body[f] !== undefined).map((_, i) => `$${i + 2}`).join(', ')}) RETURNING *`,
        [req.user.id, ...allowedFields.filter(f => req.body[f] !== undefined).map(f => req.body[f])]
      );
      return res.json({ status: 'success', code: 200, data: newPrefs.rows[0], message: 'Preferences created' });
    }
    
    res.json({ status: 'success', code: 200, data: result.rows[0], message: 'Preferences updated' });
  } catch (err) {
    console.error('Update preferences error:', err);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

// @route   POST /api/notifications/send
// @desc    Send notification respecting user preferences (for internal use)
// @access  Private (Hospital/NGO/Blood Bank/Admin)
router.post('/send', auth, checkRole(['HOSPITAL', 'NGO', 'BLOOD_BANK', 'ADMIN']), [
  body('user_id').isInt().withMessage('Valid user ID required'),
  body('type').isIn(['BLOOD_REQUEST', 'DONOR_INVITE', 'DONATION_REMINDER', 'CAMP_REGISTRATION', 'CAMP_REMINDER', 'CAMP_UPDATE', 'DELIVERY_UPDATE', 'CERTIFICATE_ISSUED', 'REWARD_EARNED', 'ACCOUNT_SECURITY', 'ORG_APPROVAL', 'ORG_REJECTION', 'INVENTORY_ALERT', 'SYSTEM', 'AI_RESPONSE']),
  body('title').notEmpty().withMessage('Title required'),
  body('body').notEmpty().withMessage('Body required'),
  body('priority').optional().isIn(['LOW', 'NORMAL', 'HIGH', 'URGENT']),
  body('data').optional().isObject(),
  body('emailTemplate').optional().isString(),
], handleValidationErrors, async (req, res) => {
  try {
    const { user_id, type, title, body, priority, data, emailTemplate } = req.body;
    
    const result = await escalationService.sendNotificationWithPreferences(user_id, {
      type, title, body, priority, data, emailTemplate
    });
    
    if (result.sent) {
      res.json({ status: 'success', code: 200, data: result, message: 'Notification sent' });
    } else {
      res.json({ status: 'success', code: 200, data: result, message: result.reason || 'Notification not sent' });
    }
  } catch (err) {
    console.error('Send notification error:', err);
    res.status(500).json({ status: 'error', code: 500, message: 'Server error' });
  }
});

module.exports = router;