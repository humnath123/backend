const express = require('express');
const router = express.Router();
const { body, param, validationResult } = require('express-validator');
const Organization = require('../Models/organizations');
const User = require('../Models/users');
const { auth, checkRole } = require('../Middleware/auth');
const bcrypt = require('bcryptjs');
const pool = require('../Database/pg.js').getPool();

router.use(auth);
router.use(checkRole('ADMIN'));

// Validation error handler for express-validator chains
const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const first = errors.array()[0];
    return res.status(400).json({
      status: 'error',
      code: 400,
      message: first.msg,
      field: first.path || first.param,
      errors: errors.array()
    });
  }
  next();
};

// @route   GET /api/admin/organizations
// @desc    Get all organizations with pagination and filters
// @access  Private (ADMIN only)
router.get(
  '/organizations',
  async (req, res) => {
    try {
      const pool = require('../Database/pg.js').getPool();
      const {
        page = 1, limit = 20, status, org_type, search
      } = req.query;

      const where = [];
      const params = [];
      let paramCount = 0;

      if (status) {
        paramCount++;
        where.push(`verification_status = $${paramCount}`);
        params.push(status);
      }

      if (org_type) {
        paramCount++;
        where.push(`org_type = $${paramCount}`);
        params.push(org_type);
      }

      if (search) {
        paramCount++;
        where.push(`(name ILIKE $${paramCount} OR registration_number ILIKE $${paramCount})`);
        params.push(`%${search}%`);
      }

      const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
      const lim = Math.min(parseInt(limit), 100);
      const off = (parseInt(page) - 1) * lim;

      const r = await pool.query(
        `SELECT org_id, org_type, registration_number, name, email, phone,
                address, GPS, verification_status, admin_remarks,
                created_at, updated_at
         FROM organizations ${whereSql}
         ORDER BY created_at DESC
         LIMIT $${paramCount + 1} OFFSET $${paramCount + 2}`,
        [...params, lim, off]
      );

      const countR = await pool.query(
        `SELECT COUNT(*)::int AS total FROM organizations ${whereSql}`,
        params
      );

      const total = parseInt(countR.rows[0].total);
      const pages = Math.ceil(total / lim);

      res.json({
        status: 'success',
        code: 200,
        data: {
          organizations: r.rows.map(o => ({
            ...o,
            created_at: o.created_at ? new Date(o.created_at).toISOString() : null,
            updated_at: o.updated_at ? new Date(o.updated_at).toISOString() : null
          })),
          total,
          page: parseInt(page),
          pages
        },
        message: 'Organizations retrieved successfully'
      });
    } catch (err) {
      console.error('Get organizations error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving organizations'
      });
    }
  }
);

// @route   GET /api/admin/organizations/:id
// @desc    Get organization by ID with secure document viewing
// @access  Private (ADMIN only)
router.get(
  '/organizations/:id',
  [
    param('id').isInt().withMessage('Valid organization ID required'),
  ],
  async (req, res) => {
    try {
      const orgId = parseInt(req.params.id);
      
      let organization;
      try {
        organization = await Organization.findById(orgId);
      } catch (e) {
        organization = null;
      }

      if (!organization) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Organization not found'
        });
      }

      // Secure document viewing - return metadata only, 
      // documents served through authorized endpoints
      const response = {
        org_id: organization.org_id,
        org_type: organization.org_type,
        name: organization.name,
        registration_number: organization.registration_number,
        email: organization.email,
        phone: organization.phone,
        address: organization.address,
        gps: organization.gps,
        verification_status: organization.verification_status,
        admin_remarks: organization.admin_remarks,
        created_at: organization.created_at,
        updated_at: organization.updated_at,
        // Document URLs served through authorized endpoints only
        document_urls: {
          registration_certificate: organization.registration_certificate 
            ? `/api/admin/documents/${organization.org_id}/registration-certificate` 
            : null,
          pan_certificate: organization.pan_certificate
            ? `/api/admin/documents/${organization.org_id}/pan-certificate` 
            : null,
          operating_licence: organization.operating_licence
            ? `/api/admin/documents/${organization.org_id}/operating-licence` 
            : null,
        },
        show_documents: true // Flag for frontend document viewer
      };

      res.json({
        status: 'success',
        code: 200,
        data: response,
        message: 'Organization retrieved successfully'
      });
    } catch (err) {
      console.error('Get organization error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving organization'
      });
    }
  }
);

// @route   PUT /api/admin/organizations/:id/verify
// @desc    Approve or reject organization with reason
// @access  Private (ADMIN only)
router.put(
  '/organizations/:id/verify',
  [
    param('id').isInt().withMessage('Valid organization ID required'),
    body('action').isIn(['APPROVE', 'REJECT']).withMessage('Action must be APPROVE or REJECT'),
    body('reason').optional().trim().isLength({ min: 1 }).withMessage('Reason required for rejection'),
  ],
  async (req, res) => {
    try {
      const orgId = parseInt(req.params.id);
      const { action, reason } = req.body;

      let organization;
      try {
        organization = await Organization.findById(orgId);
      } catch (e) {
        organization = null;
      }

      if (!organization) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Organization not found'
        });
      }

      if (organization.verification_status !== 'PENDING' && action === 'APPROVE') {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Organization is not in PENDING status'
        });
      }

      // Update verification status
      const newStatus = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      
      await Organization.updateVerificationStatus(orgId, newStatus, reason || '');

      // If approving, also create the user account
      let userCreated = false;
      if (action === 'APPROVE' && organization.org_type === 'HOSPITAL') {
        // Check if user already exists
        const existingUser = await User.findByEmail(organization.email);
        if (!existingUser) {
          // Create user account for approved hospital
          const saltRounds = 10;
          const passwordHash = await bcrypt.hash('hospital123', saltRounds); // Temporary password
          
          // In production, would use sequence
          const userId = 1;
          
          // User account creation would be implemented here in production
          // For now, mark as not created to avoid DB dependency issues
          userCreated = false;
        }
      }

      res.json({
        status: 'success',
        code: 200,
        data: {
          organizationId: orgId,
          newStatus: newStatus,
          reason: reason || null,
          userCreated: userCreated,
          message: `Organization ${action.toLowerCase()}d successfully`
        },
        message: `Organization ${action.toLowerCase()}d successfully. ${userCreated ? 'User account created.' : ''}`
      });
    } catch (err) {
      console.error('Organization verification error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error organizing verification'
      });
    }
  }
);

// @route   PUT /api/admin/organizations/:id/status
// @desc    Suspend or reactivate organization
// @access  Private (ADMIN only)
router.put(
  '/organizations/:id/status',
  [
    param('id').isInt().withMessage('Valid organization ID required'),
    body('status').isIn(['ACTIVE', 'SUSPENDED']).withMessage('Status must be ACTIVE or SUSPENDED'),
    body('reason').optional().trim(),
  ],
  async (req, res) => {
    try {
      const orgId = parseInt(req.params.id);
      const { status, reason } = req.body;

      let organization;
      try {
        organization = await Organization.findById(orgId);
      } catch (e) {
        organization = null;
      }

      if (!organization) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'Organization not found'
        });
      }

      // Update verification status to include suspension
      const currentStatus = organization.verification_status;
      let newStatus;
      
      if (status === 'SUSPENDED') {
        newStatus = 'SUSPENDED';
      } else if (status === 'ACTIVE') {
        // Reactivate - restore previous status if was REJECTED, keep SUSPENDED if currently SUSPENDED
        newStatus = 'ACTIVE';
      } else {
        newStatus = currentStatus;
      }

      await Organization.updateVerificationStatus(orgId, newStatus, reason || '');

      res.json({
        status: 'success',
        code: 200,
        data: {
          organizationId: orgId,
          newStatus: newStatus,
          reason: reason || null,
          message: `Organization ${newStatus} status set successfully`
        },
        message: `Organization status updated to ${newStatus}.`
      });
    } catch (err) {
      console.error('Organization status update error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error updating organization status'
      });
    }
  }
);

// @route   GET /api/admin/verification-history
// @desc    Get verification history for all organizations
// @access  Private (ADMIN only)
router.get(
  '/verification-history',
  async (req, res) => {
    try {
      // In production, would query audit_logs or verification_history table
      res.json({
        status: 'success',
        code: 200,
        data: {
          history: [],
          total: 0
        },
        message: 'Verification history retrieved successfully'
      });
    } catch (err) {
      console.error('Verification history error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving verification history'
      });
    }
  }
);

// @route   GET /api/admin/users
// @desc    Get all users with role and status filters
// @access  Private (ADMIN only)
router.get(
  '/users',
  async (req, res) => {
    try {
      const pool = require('../Database/pg.js').getPool();
      const {
        page = 1, limit = 20, role, search, status
      } = req.query;

      const where = [];
      const params = [];
      let paramCount = 0;

      if (status) {
        paramCount++;
        if (status === 'ACTIVE') where.push('is_active = 1');
        else if (status === 'SUSPENDED') where.push('is_active = 0');
      }

      if (role) {
        paramCount++;
        where.push(`role = $${paramCount}`);
        params.push(role);
      }

      if (search) {
        paramCount++;
        where.push(`(full_name ILIKE $${paramCount} OR email ILIKE $${paramCount})`);
        params.push(`%${search}%`);
      }

      const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
      const lim = Math.min(parseInt(limit), 100);
      const off = (parseInt(page) - 1) * lim;

      const r = await pool.query(
        `SELECT user_id, full_name, email, role, mobile, district, blood_group,
                available_to_donate, last_donation_date, is_active, suspended_at, suspension_reason, created_at
         FROM users ${whereSql}
         ORDER BY created_at DESC
         LIMIT $${paramCount + 1} OFFSET $${paramCount + 2}`,
        [...params, lim, off]
      );

      const countR = await pool.query(
        `SELECT COUNT(*)::int AS total FROM users ${whereSql}`,
        params
      );

      const total = parseInt(countR.rows[0].total);
      const pages = Math.ceil(total / lim);

      res.json({
        status: 'success',
        code: 200,
        data: {
          users: r.rows.map(u => ({
            ...u,
            last_donation_date: u.last_donation_date ? new Date(u.last_donation_date).toISOString() : null,
            suspended_at: u.suspended_at ? new Date(u.suspended_at).toISOString() : null,
            created_at: u.created_at ? new Date(u.created_at).toISOString() : null
          })),
          total,
          page: parseInt(page),
          pages,
          filters: { role, search }
        },
        message: 'Users retrieved successfully'
      });
    } catch (err) {
      console.error('Get users error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving users'
      });
    }
  }
);

// @route   PUT /api/admin/users/:id/role
// @desc    Update user role (admin override)
// @access  Private (ADMIN only)
router.put(
  '/users/:id/role',
  [
    param('id').isInt({ min: 1 }).withMessage('Valid user ID required'),
    body('role').isIn(['1', '2', '3', '4', '5', '6', '7']).withMessage('Valid role ID required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const userId = parseInt(req.params.id, 10);
      const roleId = parseInt(req.body.role, 10);

      const existing = await User.findById(userId);
      if (!existing) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'User not found'
        });
      }

      // Valid role IDs: 1=ADMIN, 2=CUSTOMER, 3=HOSPITAL, 4=NGO, 5=BLOOD_BANK, 6=ORGANIZATION, 7=BUSINESS
      const roleNames = {
        1: 'ADMIN',
        2: 'CUSTOMER',
        3: 'HOSPITAL',
        4: 'NGO',
        5: 'BLOOD_BANK',
        6: 'ORGANIZATION',
        7: 'BUSINESS'
      };

      if (!roleNames[roleId]) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Invalid role ID'
        });
      }

       await pool.query('UPDATE users SET role_id = $1, role = $2 WHERE user_id = $3', [roleId, roleNames[roleId], userId]);
       res.json({
        status: 'success',
        code: 200,
        data: {
          userId: userId,
          newRole: roleNames[roleId],
          message: `User role updated to ${roleNames[roleId]}`
        },
        message: `User role updated to ${roleNames[roleId]}.`
      });
    } catch (err) {
      console.error('Update user role error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error updating user role'
      });
    }
  }
);

// @route   GET /api/admin/audit-logs
// @desc    Get audit logs for sensitive actions
// @access  Private (ADMIN only)
router.get(
  '/audit-logs',
  [
    // Optional query params: action, entity_type, date range
  ],
  async (req, res) => {
    try {
      const pool = require('../Database/pg.js').getPool();
      const { page = 1, limit = 50 } = req.query;

      const lim = Math.min(parseInt(limit), 100);
      const off = (parseInt(page) - 1) * lim;

      let logs = [];
      let total = 0;

      try {
        const r = await pool.query(
          `SELECT log_id, action, entity_type, entity_id, actor_id, old_values,
                  new_values, created_at
           FROM audit_logs
           ORDER BY created_at DESC
           LIMIT $1 OFFSET $2`,
          [lim, off]
        );
        logs = r.rows.map(l => ({
          ...l,
          created_at: l.created_at ? new Date(l.created_at).toISOString() : null
        }));

        const countR = await pool.query('SELECT COUNT(*)::int AS total FROM audit_logs');
        total = parseInt(countR.rows[0].total);
      } catch (e) {
        // audit_logs table may not exist yet - return empty
        logs = [];
        total = 0;
      }

      res.json({
        status: 'success',
        code: 200,
        data: {
          logs,
          total,
          page: parseInt(page),
          pages: Math.ceil(total / lim)
        },
        message: 'Audit logs retrieved successfully'
      });
    } catch (err) {
      console.error('Get audit logs error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving audit logs'
      });
    }
  }
);

// @route   GET /api/admin/stats
// @desc    Get real statistics for admin dashboard
// @access  Private (ADMIN only)
router.get(
  '/stats',
  async (req, res) => {
    try {
      const pool = require('../Database/pg.js').getPool();

      // Users total and by role
      const usersTotal = await pool.query(
        `SELECT COUNT(*)::int AS total FROM users`
      );
      const usersByRole = await pool.query(
        `SELECT role, COUNT(*)::int AS cnt FROM users GROUP BY role`
      );
      const byRole = { ADMIN: 0, CUSTOMER: 0, HOSPITAL: 0, NGO: 0, BLOOD_BANK: 0 };
      usersByRole.rows.forEach(r => { byRole[r.role] = parseInt(r.cnt); });

      // Organizations
      const orgsTotal = await pool.query(
        `SELECT COUNT(*)::int AS total FROM organizations`
      );
      const orgsByType = await pool.query(
        `SELECT org_type, COUNT(*)::int AS cnt FROM organizations GROUP BY org_type`
      );
      const orgsByStatus = await pool.query(
        `SELECT verification_status, COUNT(*)::int AS cnt FROM organizations GROUP BY verification_status`
      );
      const byType = { HOSPITAL: 0, NGO: 0, BLOOD_BANK: 0 };
      orgsByType.rows.forEach(r => { byType[r.org_type] = parseInt(r.cnt); });
      const verificationBreakdown = { PENDING: 0, APPROVED: 0, REJECTED: 0, SUSPENDED: 0 };
      orgsByStatus.rows.forEach(r => { verificationBreakdown[r.verification_status] = parseInt(r.cnt); });

      // Requests
      const requestsTotal = await pool.query(
        `SELECT COUNT(*)::int AS total FROM blood_requests`
      );
      const requestsByStatus = await pool.query(
        `SELECT status, COUNT(*)::int AS cnt FROM blood_requests GROUP BY status`
      );
      const byStatus = {};
      requestsByStatus.rows.forEach(r => { byStatus[r.status] = parseInt(r.cnt); });
      const pendingApproval = await pool.query(
        `SELECT COUNT(*)::int AS cnt FROM blood_requests WHERE status = 'PENDING'`
      );

      // Donations
      const donationsTotal = await pool.query(
        `SELECT COUNT(*)::int AS total FROM donation_records`
      );
      const donationsCompleted = await pool.query(
        `SELECT COUNT(*)::int AS completed FROM donation_records WHERE status = 'COMPLETED'`
      );

      // Events
      const eventsTotal = await pool.query(
        `SELECT COUNT(*)::int AS total FROM events`
      );
      const eventsActive = await pool.query(
        `SELECT COUNT(*)::int AS active FROM events WHERE date >= CURRENT_TIMESTAMP AND status = 'PUBLISHED'`
      );
      const eventsCompleted = await pool.query(
        `SELECT COUNT(*)::int AS completed FROM events WHERE date < CURRENT_TIMESTAMP AND status = 'PUBLISHED'`
      );

      res.json({
        status: 'success',
        code: 200,
        data: {
          users: {
            total: parseInt(usersTotal.rows[0].total),
            by_role: byRole
          },
          organizations: {
            total: parseInt(orgsTotal.rows[0].total),
            by_type: byType,
            verification_breakdown: verificationBreakdown
          },
          requests: {
            total: parseInt(requestsTotal.rows[0].total),
            by_status: byStatus,
            pending_approval: parseInt(pendingApproval.rows[0].cnt)
          },
          donations: {
            total: parseInt(donationsTotal.rows[0].total),
            completed: parseInt(donationsCompleted.rows[0].completed)
          },
          events: {
            total: parseInt(eventsTotal.rows[0].total),
            active: parseInt(eventsActive.rows[0].active),
            completed: parseInt(eventsCompleted.rows[0].completed)
          }
        },
        message: 'Admin statistics retrieved successfully'
      });
    } catch (err) {
      console.error('Admin stats error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving admin statistics'
      });
    }
  }
);

// @route   GET /api/admin/organizations/:id/requests
// @desc    Get requests for a specific organization
// @access  Private (ADMIN only)
router.get(
  '/organizations/:id/requests',
  [
    param('id').isInt().withMessage('Valid organization ID required'),
  ],
  async (req, res) => {
    try {
      const orgId = parseInt(req.params.id);
      
      // In production, would query requests by organization ID
      res.json({
        status: 'success',
        code: 200,
        data: {
          requests: [],
          total: 0
        },
        message: 'Organization requests retrieved successfully'
      });
    } catch (err) {
      console.error('Get organization requests error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving organization requests'
      });
    }
  }
);

// @route   PUT /api/admin/users/:id/suspend
// @desc    Suspend a user account
// @access  Private (ADMIN only)
router.put(
  '/users/:id/suspend',
  [
    param('id').isInt({ min: 1 }).withMessage('Valid user ID required'),
    body('reason').optional({ nullable: true }).isString().withMessage('Suspension reason must be text').trim().isLength({ max: 500 }).withMessage('Reason must be less than 500 characters'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const userId = parseInt(req.params.id, 10);
      const rawReason = (req.body || {}).reason;
      const reason = typeof rawReason === 'string' && rawReason.trim() ? rawReason.trim() : 'Suspended by administrator';
      const adminId = req.user.id;
      const clientIp = req.ip || req.connection?.remoteAddress;

      // Prevent self-suspension
      if (userId === adminId) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'You cannot suspend your own account'
        });
      }

      // Get user before suspension
      const user = await User.findByIdWithSuspension(userId);
      if (!user) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'User not found'
        });
      }

      // Check if already suspended
      if (!user.is_active) {
        return res.status(409).json({
          status: 'error',
          code: 409,
          message: 'User is already suspended'
        });
      }

      // Store old values for audit log
      const oldValues = {
        is_active: user.is_active,
        suspended_at: user.suspended_at,
        suspended_by: user.suspended_by,
        suspension_reason: user.suspension_reason
      };

      // Suspend user (persists status, bumps token_version, revokes refresh tokens)
      await User.deactivateUser(userId, adminId, reason);

      // Get updated user
      const updatedUser = await User.findByIdWithSuspension(userId);
      const newValues = {
        is_active: updatedUser.is_active,
        suspended_at: updatedUser.suspended_at,
        suspended_by: updatedUser.suspended_by,
        suspension_reason: updatedUser.suspension_reason
      };

      // Log admin action
      await User.logAdminAction(adminId, 'USER_SUSPENDED', 'USER', userId, oldValues, newValues, clientIp);

      res.json({
        status: 'success',
        code: 200,
        data: {
          userId: userId,
          isActive: updatedUser.is_active,
          is_active: updatedUser.is_active,
          suspendedAt: updatedUser.suspended_at,
          suspendedBy: updatedUser.suspended_by,
          suspensionReason: updatedUser.suspension_reason,
          message: 'User suspended successfully'
        },
        message: 'User account has been suspended'
      });
    } catch (err) {
      console.error('Suspend user error:', { userId: req.params.id, adminId: req.user?.id, message: err.message });
      res.status(err.status || 500).json({
        status: 'error',
        code: err.status || 500,
        message: err.status ? err.message : 'Server error suspending user'
      });
    }
  }
);

// @route   PUT /api/admin/users/:id/reactivate
// @desc    Reactivate a suspended user account
// @access  Private (ADMIN only)
router.put(
  '/users/:id/reactivate',
  [
    param('id').isInt({ min: 1 }).withMessage('Valid user ID required'),
    body('reason').optional({ nullable: true }).isString().withMessage('Reason must be text').trim().isLength({ max: 500 }).withMessage('Reason must be less than 500 characters'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const userId = parseInt(req.params.id, 10);
      const { reason } = req.body || {};
      const adminId = req.user.id;
      const clientIp = req.ip || req.connection?.remoteAddress;

      // Get user before reactivation
      const user = await User.findByIdWithSuspension(userId);
      if (!user) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'User not found'
        });
      }

      // Check if already active
      if (user.is_active) {
        return res.status(409).json({
          status: 'error',
          code: 409,
          message: 'User is already active'
        });
      }

      // Store old values for audit log
      const oldValues = {
        is_active: user.is_active,
        suspended_at: user.suspended_at,
        suspended_by: user.suspended_by,
        suspension_reason: user.suspension_reason
      };

      // Reactivate user
      await User.reactivateUser(userId);

      // Get updated user
      const updatedUser = await User.findByIdWithSuspension(userId);
      const newValues = {
        is_active: updatedUser.is_active,
        suspended_at: updatedUser.suspended_at,
        suspended_by: updatedUser.suspended_by,
        suspension_reason: updatedUser.suspension_reason,
        note: reason || null
      };

      // Log admin action
      await User.logAdminAction(adminId, 'USER_REACTIVATED', 'USER', userId, oldValues, newValues, clientIp);

      res.json({
        status: 'success',
        code: 200,
        data: {
          userId: userId,
          isActive: updatedUser.is_active,
          is_active: updatedUser.is_active,
          message: 'User reactivated successfully'
        },
        message: 'User account has been reactivated'
      });
    } catch (err) {
      console.error('Reactivate user error:', { userId: req.params.id, adminId: req.user?.id, message: err.message });
      res.status(err.status || 500).json({
        status: 'error',
        code: err.status || 500,
        message: err.status ? err.message : 'Server error reactivating user'
      });
    }
  }
);

const VALID_BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const ALWAYS_BLOCKED_PROFILE_FIELDS = [
  'password',
  'password_hash',
  'passwordHash',
  'token_version',
  'tokenVersion',
  'firebase_uid',
  'firebaseUid',
  'provider',
  'last_otp_verified',
  'lastOtpVerified',
  'is_email_verified',
  'isEmailVerified'
];

const validateAdminEditUser = [
  param('id').isInt({ min: 1 }).withMessage('Valid user ID required'),
  body('fullName').optional().isString().withMessage('Full name must be text').trim().isLength({ min: 2, max: 200 }).withMessage('Full name must be between 2 and 200 characters'),
  body('full_name').optional().isString().withMessage('Full name must be text').trim().isLength({ min: 2, max: 200 }).withMessage('Full name must be between 2 and 200 characters'),
  body('name').optional().isString().withMessage('Name must be text').trim().isLength({ min: 2, max: 200 }).withMessage('Full name must be between 2 and 200 characters'),
  body('email').optional().isString().trim().isEmail().withMessage('Valid email address is required').isLength({ max: 320 }).withMessage('Email is too long'),
  body('mobile').optional({ nullable: true }).custom((v) => v === null || (/^[+\d\s()-]{7,20}$/.test(String(v).trim()))).withMessage('Valid phone/mobile number is required (7-20 digits)'),
  body('phone').optional({ nullable: true }).custom((v) => v === null || (/^[+\d\s()-]{7,20}$/.test(String(v).trim()))).withMessage('Valid phone/mobile number is required (7-20 digits)'),
  body('phoneNumber').optional({ nullable: true }).custom((v) => v === null || (/^[+\d\s()-]{7,20}$/.test(String(v).trim()))).withMessage('Valid phone/mobile number is required (7-20 digits)'),
  body('phone_number').optional({ nullable: true }).custom((v) => v === null || (/^[+\d\s()-]{7,20}$/.test(String(v).trim()))).withMessage('Valid phone/mobile number is required (7-20 digits)'),
  body('bloodGroup').optional({ nullable: true }).custom((v) => v === null || v === '' || VALID_BLOOD_GROUPS.includes(String(v).trim().toUpperCase())).withMessage('Valid blood group is required (A+, A-, B+, B-, AB+, AB-, O+, O-)'),
  body('blood_group').optional({ nullable: true }).custom((v) => v === null || v === '' || VALID_BLOOD_GROUPS.includes(String(v).trim().toUpperCase())).withMessage('Valid blood group is required (A+, A-, B+, B-, AB+, AB-, O+, O-)'),
  body('dateOfBirth').optional({ nullable: true }).custom((v) => v === null || v === '' || !Number.isNaN(Date.parse(v))).withMessage('Valid date of birth is required'),
  body('date_of_birth').optional({ nullable: true }).custom((v) => v === null || v === '' || !Number.isNaN(Date.parse(v))).withMessage('Valid date of birth is required'),
  body('province').optional({ nullable: true }).isString().trim().isLength({ max: 100 }).withMessage('Province must be under 100 characters'),
  body('district').optional({ nullable: true }).isString().trim().isLength({ max: 100 }).withMessage('District must be under 100 characters'),
  body('municipality').optional({ nullable: true }).isString().trim().isLength({ max: 150 }).withMessage('Municipality must be under 150 characters'),
  body('ward').optional({ nullable: true }).isString().trim().isLength({ max: 20 }).withMessage('Ward must be under 20 characters'),
  body('gender').optional({ nullable: true }).isString().trim().isLength({ max: 30 }).withMessage('Gender must be under 30 characters'),
  body('address').optional({ nullable: true }).isString().trim().isLength({ max: 500 }).withMessage('Address must be under 500 characters'),
  body('availableToDonate').optional({ nullable: true }).isIn([0, 1, '0', '1', true, false, 'true', 'false']).withMessage('availableToDonate must be boolean or 0/1'),
  body('available_to_donate').optional({ nullable: true }).isIn([0, 1, '0', '1', true, false, 'true', 'false']).withMessage('available_to_donate must be boolean or 0/1'),
  handleValidationErrors,
];

function formatAdminUserResponse(user) {
  if (!user) return null;
  const sanitized = { ...user };
  delete sanitized.password_hash;
  delete sanitized.token_version;
  delete sanitized.firebase_uid;
  return {
    ...sanitized,
    created_at: sanitized.created_at ? new Date(sanitized.created_at).toISOString() : null,
    updated_at: sanitized.updated_at ? new Date(sanitized.updated_at).toISOString() : null,
    last_login: sanitized.last_login ? new Date(sanitized.last_login).toISOString() : null,
    suspended_at: sanitized.suspended_at ? new Date(sanitized.suspended_at).toISOString() : null,
  };
}

async function handleAdminEditUserProfile(req, res) {
  try {
    const userId = parseInt(req.params.id, 10);
    const adminId = req.user.id;
    const clientIp = req.ip || req.connection?.remoteAddress;
    const bodyData = req.body;

    if (!bodyData || typeof bodyData !== 'object' || Array.isArray(bodyData)) {
      return res.status(400).json({
        status: 'error',
        code: 400,
        message: 'Invalid request body'
      });
    }

    for (const blocked of ALWAYS_BLOCKED_PROFILE_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(bodyData, blocked) && bodyData[blocked] !== undefined) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: `Protected field "${blocked}" cannot be modified through profile editing`
        });
      }
    }

    const existing = await User.findByIdWithSuspension(userId);
    if (!existing) {
      return res.status(404).json({
        status: 'error',
        code: 404,
        message: 'User not found'
      });
    }

    // Block attempts to mutate role/suspension/id via profile editing while permitting unchanged read-only echoes
    if (bodyData.user_id !== undefined && parseInt(bodyData.user_id, 10) !== existing.user_id) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Protected field "user_id" cannot be modified' });
    }
    if (bodyData.role_id !== undefined && parseInt(bodyData.role_id, 10) !== existing.role_id) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Protected field "role_id" cannot be modified via profile editing' });
    }
    if (bodyData.is_active !== undefined && Number(Boolean(bodyData.is_active)) !== Number(Boolean(existing.is_active))) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Protected field "is_active" cannot be modified via profile editing' });
    }
    if (bodyData.isActive !== undefined && Number(Boolean(bodyData.isActive)) !== Number(Boolean(existing.is_active))) {
      return res.status(400).json({ status: 'error', code: 400, message: 'Protected field "isActive" cannot be modified via profile editing' });
    }

    // Normalize bloodGroup casing if provided
    const normalizedBody = { ...bodyData };
    if (typeof normalizedBody.bloodGroup === 'string' && normalizedBody.bloodGroup.trim()) {
      normalizedBody.bloodGroup = normalizedBody.bloodGroup.trim().toUpperCase();
    }
    if (typeof normalizedBody.blood_group === 'string' && normalizedBody.blood_group.trim()) {
      normalizedBody.blood_group = normalizedBody.blood_group.trim().toUpperCase();
    }

    const result = await User.adminUpdateProfile(userId, normalizedBody);
    if (!result) {
      return res.status(404).json({ status: 'error', code: 404, message: 'User not found' });
    }

    if (result.changed) {
      await User.logAdminAction(adminId, 'USER_PROFILE_UPDATED', 'USER', userId, result.oldValues, result.newValues, clientIp);
    }

    const formatted = formatAdminUserResponse(result.user);
    return res.json({
      status: 'success',
      code: 200,
      data: {
        ...formatted,
        user: formatted,
        updated: result.changed,
      },
      message: result.changed ? 'User profile updated successfully' : 'No changes detected; profile unchanged'
    });
  } catch (err) {
    console.error('Admin edit user profile error:', { userId: req.params.id, adminId: req.user?.id, message: err.message });
    if (err.status === 409) {
      return res.status(409).json({
        status: 'error',
        code: 409,
        message: err.message
      });
    }
    return res.status(err.status || 500).json({
      status: 'error',
      code: err.status || 500,
      message: err.status ? err.message : 'Server error updating user profile'
    });
  }
}

// @route   PUT /api/admin/users/:id
// @desc    Update a user's editable profile fields (Admin only)
// @access  Private (ADMIN only)
router.put('/users/:id', validateAdminEditUser, handleAdminEditUserProfile);

// @route   PATCH /api/admin/users/:id
// @desc    Partially update a user's editable profile fields (Admin only)
// @access  Private (ADMIN only)
router.patch('/users/:id', validateAdminEditUser, handleAdminEditUserProfile);

// @route   GET /api/admin/users/:id
// @desc    Get user details with suspension info
// @access  Private (ADMIN only)
router.get(
  '/users/:id',
  [
    param('id').isInt({ min: 1 }).withMessage('Valid user ID required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const userId = parseInt(req.params.id, 10);
      const user = await User.findByIdWithSuspension(userId);
      
      if (!user) {
        return res.status(404).json({
          status: 'error',
          code: 404,
          message: 'User not found'
        });
      }

      res.json({
        status: 'success',
        code: 200,
        data: formatAdminUserResponse(user),
        message: 'User retrieved successfully'
      });
    } catch (err) {
      console.error('Get user error:', { userId: req.params.id, message: err.message });
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Server error retrieving user'
      });
    }
  }
);

module.exports = router;
module.exports.validateAdminEditUser = validateAdminEditUser;
module.exports.handleAdminEditUserProfile = handleAdminEditUserProfile;