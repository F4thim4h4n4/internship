'use strict';

/**
 * @file backend/middleware/errorHandler.js
 * @description Global Express error-handling middleware translating SmartCity reference
 * validation failures, Mongoose schema/cast errors, immutability blocks, and MongoDB
 * duplicate-key (E11000) errors into consistent non-leaking JSON API responses.
 */

const { ReferenceValidationError } = require('../utils/referenceValidator');

/**
 * Convert an internal error into `{ statusCode, body }` without exposing stack traces
 * or MongoDB internals.
 *
 * @param {Error} err
 * @returns {{ statusCode: number, body: Object }}
 */
function formatErrorResponse(err) {
  if (!err) {
    return {
      statusCode: 500,
      body: {
        success: false,
        message: 'Internal server error.',
        code: 'INTERNAL_SERVER_ERROR',
      },
    };
  }

  // 1. Direct foreign reference validation error (TASK-DB-014)
  if (err instanceof ReferenceValidationError || err.name === 'ReferenceValidationError') {
    return {
      statusCode: err.statusCode || 404,
      body: {
        success: false,
        message: err.message,
        field: err.field,
        code: err.code || 'INVALID_REFERENCE',
      },
    };
  }

  // 2. Append-only audit log mutation rejection (TASK-DB-011)
  if (err.name === 'ImmutableAuditLogError') {
    return {
      statusCode: 403,
      body: {
        success: false,
        message: err.message,
        code: 'IMMUTABLE_AUDIT_LOG',
      },
    };
  }

  // 3. Mongoose ValidationError (check nested wrapped reference reasons first)
  if (err.name === 'ValidationError' && err.errors) {
    const errorEntries = Object.entries(err.errors);
    for (const [pathKey, valErr] of errorEntries) {
      if (
        valErr &&
        valErr.reason &&
        (valErr.reason instanceof ReferenceValidationError ||
          valErr.reason.name === 'ReferenceValidationError')
      ) {
        return formatErrorResponse(valErr.reason);
      }
      if (valErr && valErr.name === 'CastError' && valErr.kind === 'ObjectId') {
        return {
          statusCode: 400,
          body: {
            success: false,
            message: `Invalid ObjectId reference for field "${pathKey}".`,
            field: pathKey,
            code: 'INVALID_REFERENCE_ID',
          },
        };
      }
    }

    const formattedErrors = errorEntries.map(([field, valErr]) => ({
      field,
      message: (valErr && valErr.message) || 'Invalid value.',
    }));
    const [firstField, firstErr] = errorEntries[0] || [];
    return {
      statusCode: 400,
      body: {
        success: false,
        message: 'Validation failed',
        ...(firstField ? { field: firstField } : {}),
        code: 'VALIDATION_ERROR',
        errors: formattedErrors.length > 0
          ? formattedErrors
          : [{ field: firstField || 'input', message: (firstErr && firstErr.message) || err.message || 'Validation failed.' }],
      },
    };
  }

  // 4. Direct Mongoose CastError (e.g. malformed ObjectId passed to findOneAndUpdate)
  if (err.name === 'CastError') {
    const field = err.path || 'id';
    const isObjectId = err.kind === 'ObjectId';
    return {
      statusCode: 400,
      body: {
        success: false,
        message: isObjectId
          ? `Invalid ObjectId reference for field "${field}".`
          : `Invalid value provided for field "${field}".`,
        field,
        code: isObjectId ? 'INVALID_REFERENCE_ID' : 'INVALID_INPUT_TYPE',
      },
    };
  }

  // 5. MongoDB Duplicate Key Error (E11000)
  if (err.name === 'MongoServerError' && err.code === 11000) {
    const field = Object.keys(err.keyPattern || {})[0] || 'field';
    return {
      statusCode: 409,
      body: {
        success: false,
        message: `Duplicate value for unique field "${field}".`,
        field,
        code: 'DUPLICATE_KEY_ERROR',
      },
    };
  }

  // 6. Explicit HTTP-aware application errors (avoid returning raw 500s for 4xx domain errors)
  if (Number.isInteger(err.statusCode) && err.statusCode >= 400 && err.statusCode < 500) {
    return {
      statusCode: err.statusCode,
      body: {
        success: false,
        message: err.message || 'Bad request.',
        ...(err.field ? { field: err.field } : {}),
        code: err.code || 'BAD_REQUEST',
      },
    };
  }

  return {
    statusCode: 500,
    body: {
      success: false,
      message: 'Internal server error.',
      code: 'INTERNAL_SERVER_ERROR',
    },
  };
}

/**
 * Global Express error-handling middleware.
 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const { statusCode, body } = formatErrorResponse(err);
  if (res && typeof res.status === 'function' && typeof res.json === 'function') {
    return res.status(statusCode).json(body);
  }
  return { statusCode, body };
}

module.exports = errorHandler;
module.exports.formatErrorResponse = formatErrorResponse;
module.exports.errorHandler = errorHandler;
