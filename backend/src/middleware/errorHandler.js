'use strict';

/**
 * @file backend/src/middleware/errorHandler.js
 * @description Centralized Express error processing middleware (TASK-BE-010).
 * Normalizes runtime, Mongoose, JWT, and operational exceptions into uniform
 * JSON responses while redacting internal stack traces in production.
 */

const AppError = require('../utils/AppError');
const { logger, sanitizeValue } = require('../config/logger');

/**
 * Normalizes diverse error types into a uniform `{ statusCode, code, message, details }`.
 * @param {Error & { statusCode?: number, code?: any, keyValue?: Object, errors?: Object, details?: any }} err
 */
function normalizeError(err) {
  if (err instanceof AppError) {
    return {
      statusCode: err.statusCode,
      code: err.code,
      message: err.message,
      details: err.details || undefined,
    };
  }

  // Malformed JSON request payload
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return {
      statusCode: 400,
      code: 'INVALID_JSON',
      message: 'Malformed JSON in request body.',
    };
  }

  // Mongoose ValidationError
  if (err && err.name === 'ValidationError' && err.errors) {
    const details = Object.values(err.errors).map((item) => ({
      field: item.path,
      message: item.message,
    }));
    return {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'Database validation failed.',
      details,
    };
  }

  // Mongoose CastError (invalid ObjectId, etc.)
  if (err && err.name === 'CastError') {
    return {
      statusCode: 400,
      code: 'INVALID_IDENTIFIER',
      message: `Invalid value for field "${err.path}".`,
    };
  }

  // MongoDB duplicate key error (E11000)
  if (err && err.code === 11000) {
    const duplicateFields = err.keyValue ? Object.keys(err.keyValue) : [];
    return {
      statusCode: 409,
      code: 'DUPLICATE_RESOURCE',
      message: duplicateFields.length
        ? `A record with the same ${duplicateFields.join(', ')} already exists.`
        : 'Duplicate resource conflict.',
    };
  }

  // JWT errors
  if (err && err.name === 'TokenExpiredError') {
    return {
      statusCode: 401,
      code: 'TOKEN_EXPIRED',
      message: 'Authentication token has expired.',
    };
  }

  if (err && err.name === 'JsonWebTokenError') {
    return {
      statusCode: 401,
      code: 'INVALID_TOKEN',
      message: 'Invalid authentication token.',
    };
  }

  const statusCode =
    err && typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
      ? err.statusCode
      : 500;

  return {
    statusCode,
    code: (err && typeof err.code === 'string' && err.code) || (statusCode >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR'),
    message: (err && err.message) || 'An unexpected error occurred.',
    details: err && err.details ? err.details : undefined,
  };
}

function notFoundHandler(req, _res, next) {
  next(
    new AppError(
      `Route ${req.method} ${req.originalUrl} not found.`,
      404,
      'NOT_FOUND'
    )
  );
}

function errorHandler(err, req, res, _next) {
  const isProd = process.env.NODE_ENV === 'production';
  const normalized = normalizeError(err);
  const safeMessage = sanitizeValue(normalized.message);

  const logMeta = {
    requestId: req.id,
    correlationId: req.correlationId,
    userId: req.user ? req.user._id || req.user.userId : 'anonymous',
    method: req.method,
    endpoint: req.originalUrl,
    statusCode: normalized.statusCode,
    code: normalized.code,
  };

  if (normalized.statusCode >= 500) {
    logger.error(`Server Error [${normalized.statusCode}]: ${safeMessage}`, {
      ...logMeta,
      stackTrace: err && err.stack ? err.stack : undefined,
    });
  } else {
    logger.warn(`Client Error [${normalized.statusCode}]: ${safeMessage}`, logMeta);
  }

  const responseBody = {
    success: false,
    error: {
      code: normalized.code,
      message:
        normalized.statusCode >= 500 && isProd
          ? 'An internal server error occurred. Please contact municipal support.'
          : safeMessage,
      ...(normalized.details ? { details: normalized.details } : {}),
    },
    requestId: req.id,
    correlationId: req.correlationId,
  };

  if (!isProd && err && err.stack) {
    responseBody.error.stack = err.stack;
  }

  res.status(normalized.statusCode).json(responseBody);
}

module.exports = {
  AppError,
  normalizeError,
  notFoundHandler,
  errorHandler,
};
