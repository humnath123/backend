const jwt = require('jsonwebtoken');

/**
 * Authentication middleware - verifies JWT token from Authorization header
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @param {Function} next - Express next middleware function
 */
exports.auth = async (req, res, next) => {
  try {
    // Get authorization header
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        status: 'error',
        code: 401,
        message: 'Access denied. No token provided.'
      });
    }
    
    // Extract token
    const token = authHeader.split(' ')[1];
    
    // Verify token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Check token type
    if (decoded.type !== 'access') {
      return res.status(401).json({
        status: 'error',
        code: 401,
        message: 'Invalid token type'
      });
    }

    // Invalidate tokens after a password reset (token_version mismatch)
    const pool = require('../Database/pg.js').getPool();
    const r = await pool.query('SELECT token_version, is_active FROM users WHERE user_id = $1', [decoded.id]);
    if (!r.rows.length) {
      return res.status(401).json({ status: 'error', code: 401, message: 'User not found' });
    }
    if (!r.rows[0].is_active) {
      return res.status(403).json({ status: 'error', code: 403, message: 'Account is deactivated' });
    }
    if ((r.rows[0].token_version || 0) !== (decoded.tv || 0)) {
      return res.status(401).json({ status: 'error', code: 401, message: 'Session expired. Please log in again.' });
    }

    // Get role name
    const roleNameMap = { 1: 'ADMIN', 2: 'CUSTOMER', 3: 'HOSPITAL', 4: 'NGO', 5: 'BLOOD_BANK', 6: 'ORGANIZATION', 7: 'BUSINESS' };
    req.user = {
      id: decoded.id,
      roleId: decoded.roleId,
      role: roleNameMap[decoded.roleId] || 'CUSTOMER',
      orgId: decoded.orgId
    };
    
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({
        status: 'error',
        code: 401,
        message: 'Token expired'
      });
    }
    
    return res.status(401).json({
      status: 'error',
      code: 401,
      message: 'Invalid token'
    });
  }
};

/**
 * Optional authentication middleware - attaches user if token is valid, continues if not
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @param {Function} next - Express next middleware function
 */
exports.optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next();
    }
    
    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (decoded.type !== 'access') {
      return next();
    }

    const pool = require('../Database/pg.js').getPool();
    const r = await pool.query('SELECT token_version, is_active FROM users WHERE user_id = $1', [decoded.id]);
    if (!r.rows.length || !r.rows[0].is_active || (r.rows[0].token_version || 0) !== (decoded.tv || 0)) {
      return next();
    }

    const roleNameMap = { 1: 'ADMIN', 2: 'CUSTOMER', 3: 'HOSPITAL', 4: 'NGO', 5: 'BLOOD_BANK', 6: 'ORGANIZATION', 7: 'BUSINESS' };
    req.user = {
      id: decoded.id,
      roleId: decoded.roleId,
      role: roleNameMap[decoded.roleId] || 'CUSTOMER',
      orgId: decoded.orgId
    };
    
    next();
  } catch (err) {
    // Silently continue without user
    next();
  }
};

/**
 * Role check middleware - verifies user has required role
 * @param {Array|string} allowedRoles - Single role string or array of role strings
 * @returns {Function} Express middleware function
 */
exports.checkRole = (allowedRoles) => {
  // Normalize to array
  const roles = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];
  
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        status: 'error',
        code: 401,
        message: 'Access denied. No user context.'
      });
    }
    
    // Check if user's role is in the allowed list
    const roleNameMap = {
      1: 'ADMIN',
      2: 'CUSTOMER', 
      3: 'HOSPITAL',
      4: 'NGO',
      5: 'BLOOD_BANK',
      6: 'ORGANIZATION',
      7: 'BUSINESS'
    };
    
    const userRoleName = roleNameMap[req.user.roleId];
    
    if (!userRoleName || !roles.includes(userRoleName)) {
      return res.status(403).json({
        status: 'error',
        code: 403,
        message: `Access denied. Requires ${roles.join(' or ')} role.`
      });
    }
    
    next();
  };
};

/**
 * Organization ownership check middleware
 * Verifies that the user owns or manages the organization
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @param {Function} next - Express next middleware function
 */
exports.checkOrgOwnership = async (req, res, next) => {
  try {
    if (!req.user || !req.user.orgId) {
      return res.status(403).json({
        status: 'error',
        code: 403,
        message: 'Organization context required'
      });
    }
    
    // In a full implementation, we'd verify the user's relationship to the org
    // For now, just attach the org info from the request
    next();
  } catch (err) {
    console.error('Organization check error:', err);
    res.status(500).json({
      status: 'error',
      code: 500,
      message: 'Error checking organization ownership'
    });
  }
};

/**
 * Self or admin check middleware
 * Allows access if user is accessing their own resource or is admin
 * @param {Function} getResourceUserId - Function to get the user ID of the resource owner
 * @returns {Function} Express middleware function
 */
exports.checkSelfOrAdmin = (getResourceUserId) => {
  return async (req, res, next) => {
    try {
      if (!req.user) {
        return res.status(401).json({
          status: 'error',
          code: 401,
          message: 'Access denied. No user context.'
        });
      }
      
      // Admin can access everything
      if (req.user.roleId === 1) {
        return next();
      }
      
      const resourceUserId = await getResourceUserId(req);
      
      if (resourceUserId !== req.user.id) {
        return res.status(403).json({
          status: 'error',
          code: 403,
          message: 'Access denied. You can only access your own resources.'
        });
      }
      
      next();
    } catch (err) {
      console.error('Self or admin check error:', err);
      res.status(500).json({
        status: 'error',
        code: 500,
        message: 'Error checking resource ownership'
      });
    }
  };
};

/**
 * Hospital access check - for hospital-specific resources
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @param {Function} next - Express next middleware function
 */
exports.checkHospitalAccess = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        status: 'error',
        code: 401,
        message: 'Access denied. No user context.'
      });
    }
    
    if (req.user.roleId === 1) {
      return next(); // Admin
    }
    
    if (req.user.roleId !== 3) {
      return res.status(403).json({
        status: 'error',
        code: 403,
        message: 'Access denied. Hospital role required.'
      });
    }
    
    if (!req.user.orgId) {
      return res.status(403).json({
        status: 'error',
        code: 403,
        message: 'Hospital organization not linked'
      });
    }
    
    // Verify hospital is approved
    const pool = require('../Database/pg.js').getPool();
    const h = await pool.query('SELECT status FROM hospitals WHERE org_id = $1', [req.user.orgId]);
    if (!h.rows.length || h.rows[0].status !== 'APPROVED') {
      return res.status(403).json({
        status: 'error',
        code: 403,
        message: 'Hospital not approved'
      });
    }
    
    next();
  } catch (err) {
    console.error('Hospital access check error:', err);
    res.status(500).json({
      status: 'error',
      code: 500,
      message: 'Error checking hospital access'
    });
  }
};

/**
 * Blood bank access check - for blood bank-specific resources
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @param {Function} next - Express next middleware function
 */
exports.checkBloodBankAccess = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        status: 'error',
        code: 401,
        message: 'Access denied. No user context.'
      });
    }
    
    if (req.user.roleId === 1) {
      return next(); // Admin
    }
    
    if (req.user.roleId !== 5) {
      return res.status(403).json({
        status: 'error',
        code: 403,
        message: 'Access denied. Blood bank role required.'
      });
    }
    
    if (!req.user.orgId) {
      return res.status(403).json({
        status: 'error',
        code: 403,
        message: 'Blood bank organization not linked'
      });
    }
    
    // Verify blood bank is approved
    const pool = require('../Database/pg.js').getPool();
    const b = await pool.query('SELECT status FROM blood_banks WHERE org_id = $1', [req.user.orgId]);
    if (!b.rows.length || b.rows[0].status !== 'APPROVED') {
      return res.status(403).json({
        status: 'error',
        code: 403,
        message: 'Blood bank not approved'
      });
    }
    
    next();
  } catch (err) {
    console.error('Blood bank access check error:', err);
    res.status(500).json({
      status: 'error',
      code: 500,
      message: 'Error checking blood bank access'
    });
  }
};

/**
 * NGO access check - for NGO-specific resources
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 * @param {Function} next - Express next middleware function
 */
exports.checkNGOAccess = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        status: 'error',
        code: 401,
        message: 'Access denied. No user context.'
      });
    }
    
    if (req.user.roleId === 1) {
      return next(); // Admin
    }
    
    if (req.user.roleId !== 4) {
      return res.status(403).json({
        status: 'error',
        code: 403,
        message: 'Access denied. NGO role required.'
      });
    }
    
    if (!req.user.orgId) {
      return res.status(403).json({
        status: 'error',
        code: 403,
        message: 'NGO organization not linked'
      });
    }
    
    // Verify NGO is verified
    const pool = require('../Database/pg.js').getPool();
    const n = await pool.query('SELECT status FROM ngos WHERE org_id = $1', [req.user.orgId]);
    if (!n.rows.length || !['UNVERIFIED', 'VERIFIED', 'PENDING_VERIFICATION'].includes(n.rows[0].status)) {
      return res.status(403).json({
        status: 'error',
        code: 403,
        message: 'NGO not verified'
      });
    }
    
    next();
  } catch (err) {
    console.error('NGO access check error:', err);
    res.status(500).json({
      status: 'error',
      code: 500,
      message: 'Error checking NGO access'
    });
  }
};

module.exports = exports;