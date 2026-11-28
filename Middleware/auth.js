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

    // Invalidate tokens after a password reset (token_version mismatch)
    const pool = require('../Database/pg.js').getPool();
    const r = await pool.query('SELECT token_version FROM users WHERE user_id = $1', [decoded.id]);
    if (!r.rows.length || (r.rows[0].token_version || 0) !== (decoded.tv || 0)) {
      return res.status(401).json({ status: 'error', code: 401, message: 'Session expired. Please log in again.' });
    }

    // Attach user info to request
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
    // We look up the role name from the role_id
    // For now, we check a simple mapping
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