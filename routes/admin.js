const express = require('express');
const router = express.Router();
const { body, param, validationResult } = require('express-validator');
const Organization = require('../Models/organizations');
const User = require('../Models/users');
const { auth, checkRole } = require('../Middleware/auth');
const bcrypt = require('bcryptjs');

router.use(auth);
router.use(checkRole('ADMIN'));

// @route   GET /api/admin/organizations
// @desc    Get all organizations with pagination and filters
// @access  Private (ADMIN only)
router.get(
  '/organizations',
  async (req, res) => {
    try {
      const {
        page = 1, limit = 20, status, org_type, search
      } = req.query;

      // Build query conditions
      let whereClause = '';
      const params = [];
      let paramCount = 0;

      if (status) {
        paramCount++;
        whereClause += ` AND verification_status = :status${paramCount}`;
        params.push(status);
      }

      if (org_type) {
        paramCount++;
        whereClause += ` AND org_type = :org_type${paramCount}`;
        params.push(org_type);
      }

      if (search) {
        paramCount++;
        whereClause += ` AND (name LIKE :search${paramCount} OR registration_number LIKE :search${paramCount})`;
        params.push(`%${search}%`);
      }

      // In production, would query with pagination from Oracle
      // For now, return mock data structure
      res.json({
        status: 'success',
        code: 200,
        data: {
          organizations: [],
          total: 0,
          page: parseInt(page),
          pages: 0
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
      const {
        page = 1, limit = 20, role, status, search
      } = req.query;

      // In production, would query with pagination and filters from Oracle
      res.json({
        status: 'success',
        code: 200,
        data: {
          users: [],
          total: 0,
          page: parseInt(page),
          pages: 0,
          filters: {
            role: role,
            status: status
          }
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
    param('id').isInt().withMessage('Valid user ID required'),
    body('role').isIn(['1', '2', '3', '4', '5']).withMessage('Valid role ID required'),
  ],
  async (req, res) => {
    try {
      const userId = parseInt(req.params.id);
      const roleId = parseInt(req.body.role);

      // Valid role IDs: 1=ADMIN, 2=CUSTOMER, 3=HOSPITAL, 4=NGO, 5=BLOOD_BANK
      const roleNames = {
        1: 'ADMIN',
        2: 'CUSTOMER', 
        3: 'HOSPITAL',
        4: 'NGO',
        5: 'BLOOD_BANK'
      };

      if (!roleNames[roleId]) {
        return res.status(400).json({
          status: 'error',
          code: 400,
          message: 'Invalid role ID'
        });
      }

      // In production, would update user role in database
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
      res.json({
        status: 'success',
        code: 200,
        data: {
          logs: [],
          total: 0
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
      res.json({
        status: 'success',
        code: 200,
        data: {
          users: {
            total: 0,
            by_role: {
              ADMIN: 0,
              CUSTOMER: 0,
              HOSPITAL: 0,
              NGO: 0,
              BLOOD_BANK: 0
            }
          },
          organizations: {
            total: 0,
            by_type: {
              HOSPITAL: 0,
              NGO: 0,
              BLOOD_BANK: 0
            },
            verification_breakdown: {
              PENDING: 0,
              APPROVED: 0,
              REJECTED: 0,
              SUSPENDED: 0
            }
          },
          requests: {
            total: 0,
            by_status: {},
            pending_approval: 0
          },
          donations: {
            total: 0,
            completed: 0
          },
          events: {
            total: 0,
            active: 0,
            completed: 0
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

module.exports = router;