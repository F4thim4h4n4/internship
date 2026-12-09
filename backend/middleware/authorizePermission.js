'use strict';

/**
 * @file backend/middleware/authorizePermission.js
 * @description Reusable Express authorization middleware for RBAC permission enforcement.
 *
 * Task: TASK-DB-003 - Route Permission Checking Middleware
 *
 * Usage:
 *   const authorizePermission = require('../middleware/authorizePermission');
 *   router.get('/complaints', authenticateUser, authorizePermission('complaints.read'), controller);
 *   router.post('/complaints', authenticateUser, authorizePermission('complaints.create'), controller);
 *
 *   // Or auto-resolve required permission from backend/config/routePermissions.js:
 *   router.use('/api', authenticateUser, authorizePermission());
 *
 * Security guarantees:
 *  - Returns 401 Unauthorized when `req.user` is missing (unauthenticated).
 *  - Never trusts role names or permissions supplied by client headers, query params, or request body.
 *  - Verifies the user's assigned Role is active (`isActive === true`).
 *  - Verifies the matched Permission is active (`isActive === true`).
 *  - Returns 403 Forbidden if role is missing/inactive, permission is missing/inactive,
 *    or the role does not grant the required permission.
 */

const mongoose = require('mongoose');
const Role = require('../models/Role');
const { getRequiredPermission } = require('../config/routePermissions');

/**
 * Extracts a usable role document from `req.user` by either using an already-populated
 * role document with Permission objects, or fetching and populating it from MongoDB.
 *
 * @param {Object} user - Authenticated user object attached by authentication middleware
 * @param {mongoose.Model} RoleModel
 * @returns {Promise<Object|null>}
 */
async function resolveUserRole(user, RoleModel) {
  const assignedRole = user.role || user.role_id;
  if (!assignedRole) {
    return null;
  }

  // Case 1: Role is already populated with Permission objects
  if (
    typeof assignedRole === 'object' &&
    !mongoose.isValidObjectId(assignedRole) &&
    typeof assignedRole.isActive === 'boolean' &&
    Array.isArray(assignedRole.permissions) &&
    assignedRole.permissions.every(
      (p) => p && typeof p === 'object' && typeof p.permissionName === 'string'
    )
  ) {
    return assignedRole;
  }

  // Case 2: Role is a Mongoose document or plain object with _id, possibly unpopulated permissions
  const roleId =
    typeof assignedRole === 'object' && assignedRole._id ? assignedRole._id : assignedRole;

  if (!mongoose.Types.ObjectId.isValid(roleId)) {
    return null;
  }

  const roleDoc = await RoleModel.findById(roleId).populate('permissions').lean();
  return roleDoc || null;
}

/**
 * Factory creating Express authorization middleware for a specific permission (or route auto-lookup).
 *
 * @param {string} [requiredPermission] - Expected permissionName (e.g., 'complaints.read')
 * @param {Object} [options]
 * @param {'create'|'read'|'update'|'delete'} [options.action] - Optional strict CRUD action check
 * @param {mongoose.Model} [options.roleModel] - Optional Role model override (for testing)
 * @returns {Function} Express middleware `(req, res, next) => Promise<void>`
 */
function authorizePermission(requiredPermission, options = {}) {
  const RoleModel = options.roleModel || Role;

  return async function permissionMiddleware(req, res, next) {
    try {
      // 1. Check authentication context
      const user = req && req.user;
      if (!user || (!user._id && !user.id && !user.userId)) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized',
          message: 'Authentication is required to access this resource.',
        });
      }

      if (user.isActive === false) {
        return res.status(403).json({
          success: false,
          error: 'Forbidden',
          message: 'User account is inactive.',
        });
      }

      // 2. Determine required permission identifier
      const targetPermission =
        (typeof requiredPermission === 'string' && requiredPermission.trim().toLowerCase()) ||
        getRequiredPermission(
          req.method,
          req.baseUrl ? `${req.baseUrl}${req.path || ''}` : req.originalUrl || req.path
        );

      if (!targetPermission) {
        return res.status(403).json({
          success: false,
          error: 'Forbidden',
          message: 'No permission policy is configured for this route.',
        });
      }

      // 3. Resolve and verify user's Role from database / populated context
      const roleDoc = await resolveUserRole(user, RoleModel);
      if (!roleDoc) {
        return res.status(403).json({
          success: false,
          error: 'Forbidden',
          message: 'Access denied: user does not have a valid assigned role.',
        });
      }

      if (roleDoc.isActive !== true) {
        return res.status(403).json({
          success: false,
          error: 'Forbidden',
          message: 'Access denied: assigned role is inactive.',
        });
      }

      // 4. Verify assigned permissions contain an active match
      const assignedPermissions = Array.isArray(roleDoc.permissions) ? roleDoc.permissions : [];
      const matchedPermission = assignedPermissions.find(
        (perm) =>
          perm &&
          typeof perm === 'object' &&
          typeof perm.permissionName === 'string' &&
          perm.permissionName.toLowerCase() === targetPermission
      );

      if (!matchedPermission) {
        return res.status(403).json({
          success: false,
          error: 'Forbidden',
          message: `Access denied: missing required permission "${targetPermission}".`,
        });
      }

      if (matchedPermission.isActive !== true) {
        return res.status(403).json({
          success: false,
          error: 'Forbidden',
          message: `Access denied: permission "${targetPermission}" is currently inactive.`,
        });
      }

      // 5. Optional CRUD action verification
      if (options.action) {
        const actionsObj = matchedPermission.actions || {};
        if (actionsObj[options.action] !== true) {
          return res.status(403).json({
            success: false,
            error: 'Forbidden',
            message: `Access denied: action "${options.action}" is not enabled on "${targetPermission}".`,
          });
        }
      }

      // Attach verified authorization context for downstream handlers
      req.authorizedPermission = matchedPermission;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = authorizePermission;
module.exports.authorizePermission = authorizePermission;
module.exports.resolveUserRole = resolveUserRole;

