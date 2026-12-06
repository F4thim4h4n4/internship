'use strict';

/**
 * @file backend/src/middleware/validate.js
 * @description Zod-based request body/params/query validation middleware (TASK-BE-011).
 * Strips unrecognized fields and blocks NoSQL `$` operator injection payloads.
 */

const AppError = require('../utils/AppError');

/**
 * Recursively detects MongoDB operator keys (keys starting with `$` or containing `.`)
 * in raw user-supplied JSON payloads.
 *
 * @param {any} value
 * @returns {boolean}
 */
function hasDangerousMongoKeys(value) {
  if (!value || typeof value !== 'object') {
    return false;
  }
  if (Array.isArray(value)) {
    return value.some(hasDangerousMongoKeys);
  }
  for (const key of Object.keys(value)) {
    if (key.startsWith('$') || key.includes('.')) {
      return true;
    }
    if (hasDangerousMongoKeys(value[key])) {
      return true;
    }
  }
  return false;
}

/**
 * Validates `req.body`, `req.params`, and/or `req.query` against Zod schemas.
 * Unknown fields are stripped automatically by `z.object(...)`.
 *
 * @param {{ body?: import('zod').ZodTypeAny, params?: import('zod').ZodTypeAny, query?: import('zod').ZodTypeAny }} schemas
 * @returns {import('express').RequestHandler}
 */
function validate(schemas = {}) {
  return function validationMiddleware(req, _res, next) {
    const targets = ['body', 'params', 'query'];
    const issues = [];

    for (const target of targets) {
      const schema = schemas[target];
      const rawValue = req[target];

      if (rawValue && hasDangerousMongoKeys(rawValue)) {
        return next(
          new AppError(
            `Invalid characters in ${target}: operator keys are not permitted.`,
            400,
            'UNSAFE_INPUT_REJECTED'
          )
        );
      }

      if (!schema) {
        continue;
      }

      const result = schema.safeParse(rawValue ?? {});
      if (!result.success) {
        for (const issue of result.error.issues) {
          issues.push({
            location: target,
            field: issue.path.join('.') || target,
            message: issue.message,
          });
        }
      } else if (target === 'query') {
        Object.defineProperty(req, 'query', {
          value: result.data,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      } else {
        req[target] = result.data;
      }
    }

    if (issues.length > 0) {
      return next(new AppError('Request validation failed.', 400, 'VALIDATION_ERROR', issues));
    }

    return next();
  };
}

module.exports = {
  validate,
  hasDangerousMongoKeys,
};
