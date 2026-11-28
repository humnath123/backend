/**
 * Standardized response handler for all API endpoints
 * Ensures consistent response shape across the application
 */

const responseHandler = (res, data, message = null, statusCode = 200) => {
  const response = {
    status: statusCode < 400 ? 'success' : 'error',
    code: statusCode,
    data: data || null,
    message: message || null
  };

  // Remove null fields for cleaner responses
  if (response.data === null) {
    delete response.data;
  }
  if (response.message === null) {
    delete response.message;
  }

  res.status(statusCode).json(response);
};

module.exports = {
  success: (res, data, message, statusCode) => responseHandler(res, data, message, statusCode),
  error: (res, message, statusCode, details) => {
    const code = statusCode || 500;
    const errMsg = message || 'An error occurred';
    responseHandler(res, null, errMsg, code);
  }
};