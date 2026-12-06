'use strict';

/**
 * @file backend/src/middleware/authorize.js
 * @description Role-Based Access Control (RBAC) gating middleware (TASK-BE-008).
 * Evaluates verified JWT role/permissions against route policy requirements and
 * blocks unauthorized requests with 403 Forbidden JSON responses.
 */

const AppError = require('../utils/AppError');
const { securityLogger } = require('../config/logger');
const { roleHasPermission } = require('../config/rbacPolicy');

function recordRbacDenial(req, reason, required) {
  securityLogger.warn('RBAC access denied', {
    eventCode: 'SEC-RBAC-001',
    userId: req.user ? String(req.user.userId || req.user._id) : 'anonymous',
    roleCode: req.user ? req.user.roleCode : null,
    method: req.method,
    endpoint: req.originalUrl,
    reason,
    required,
    ip: req.ip,
    requestId: req.id,
    correlationId: req.correlationId,
  });
}

/**
 * Gates a route to users whose JWT `roleCode` matches one of `allowedRoles`.
 *
 * @param {...string} allowedRoles
 * @returns {import('express').RequestHandler}
 */
function authorizeRoles(...allowedRoles) {
  const normalizedAllowed = allowedRoles.map((r) => String(r).trim().toUpperCase());

  return function roleGuard(req, _res, next) {
    if (!req.user || !req.user.userId) {
      return next(new AppError('Authentication is required.', 401, 'AUTHENTICATION_REQUIRED'));
    }

    const userRole = String(req.user.roleCode || '').trim().toUpperCase();
    if (!userRole || !normalizedAllowed.includes(userRole)) {
      recordRbacDenial(req, 'ROLE_NOT_ALLOWED', normalizedAllowed);
      return next(
        new AppError(
          'Access denied: insufficient role privileges.',
          403,
          'FORBIDDEN'
        )
      );
    }

    return next();
  };
}

/**
 * Gates a route to users whose role grants at least all (or any when `mode: 'any'`)
 * of the specified permissions from `ROLE_PERMISSIONS_REGISTRY`.
 *
 * @param {string|string[]} requiredPermissions
 * @param {{ mode?: 'all' | 'any' }} [options]
 * @returns {import('express').RequestHandler}
 */
function authorizePermissions(requiredPermissions, options = {}) {
  const list = Array.isArray(requiredPermissions)
    ? requiredPermissions
    : [requiredPermissions];
  const mode = options.mode === 'any' ? 'any' : 'all';

  return function permissionGuard(req, _res, next) {
    if (!req.user || !req.user.userId) {
      return next(new AppError('Authentication is required.', 401, 'AUTHENTICATION_REQUIRED'));
    }

    const userRole = String(req.user.roleCode || '').trim().toUpperCase();
    const explicitPermissions = Array.isArray(req.user.permissions) ? req.user.permissions : [];

    const hasPerm = (perm) =>
      explicitPermissions.includes(perm) || roleHasPermission(userRole, perm);

    const allowed =
      mode === 'any' ? list.some(hasPerm) : list.every(hasPerm);

    if (!allowed) {
      recordRbacDenial(req, 'MISSING_PERMISSION', list);
      return next(
        new AppError(
          `Access denied: missing required permission (${list.join(', ')}).`,
          403,
          'FORBIDDEN'
        )
      );
    }

    return next();
  };
}

module.exports = {
  authorizeRoles,
  authorizePermissions,
};
