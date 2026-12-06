'use strict';

/**
 * @file backend/src/middleware/auditMiddleware.js
 * @description Route-level audit hook recording critical access events to `audit_logs` (TASK-BE-009).
 */

const { recordAuditEvent } = require('../services/audit.service');
const { logger } = require('../config/logger');

/**
 * Creates Express middleware that persists an audit entry on response completion.
 *
 * @param {string} moduleName
 * @param {string} actionName
 * @param {Object} [options]
 * @param {string} [options.resourceType]
 * @param {Function} [options.auditRecorder]
 * @returns {import('express').RequestHandler}
 */
function auditRouteAccess(moduleName, actionName, options = {}) {
  const recorder = options.auditRecorder || recordAuditEvent;

  return function auditHook(req, res, next) {
    res.on('finish', () => {
      const statusCode = res.statusCode;
      const outcome =
        statusCode === 401 || statusCode === 403
          ? 'blocked'
          : statusCode >= 400
            ? 'failure'
            : 'success';

      Promise.resolve(
        recorder({
          actorUserId: req.user ? req.user.userId || req.user._id : 'anonymous',
          actorRole: req.user ? req.user.roleCode : 'PUBLIC',
          module: moduleName,
          action: actionName,
          method: req.method,
          endpoint: req.originalUrl,
          resourceType: options.resourceType || moduleName,
          resourceId: (req.params && req.params.id) || null,
          outcome,
          statusCode,
          metadata: {
            query: req.query || {},
          },
          requestId: req.id,
          correlationId: req.correlationId,
          ipAddress: req.ip,
          userAgent: (req.headers && req.headers['user-agent']) || '',
        })
      ).catch((err) => {
        logger.error('Failed to persist route audit log', {
          requestId: req.id,
          correlationId: req.correlationId,
          errorMessage: err.message,
        });
      });
    });

    next();
  };
}

module.exports = {
  auditRouteAccess,
};
