/**
 * Global error handler middleware
 * Catches async errors and passes them to the response handler
 */

const { error: sendErrorResponse } = require('./responseHandler');

const errorHandler = (err, req, res, next) => {
  let status = err.status || 500;
  let message = err.message || 'Internal server error';

  // Log the full error for debugging
  console.error(`${status}: ${message}\n${err.stack}`);

  // Mongoose validation error
  if (err.name === 'ValidationError') {
    status = 400;
    message = Object.values(err.errors)
      .map(val => val.message)
      .join(', ');
  }

  // Mongoose duplicate key error
  if (err.code === 11000) {
    status = 409;
    message = 'Duplicate field value entered';
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError') {
    status = 401;
    message = 'Invalid token';
  }

  if (err.name === 'TokenExpiredError') {
    status = 401;
    message = 'Token expired';
  }

  responseHandler(res, null, message, status);
};

module.exports = errorHandler;