'use strict';

/**
 * @file backend/config/routePermissions.js
 * @description Centralized API route-to-permission mapping for SmartCity backend endpoints.
 *
 * Task: TASK-DB-003 - Route-to-Permission Mapping
 */

const { PERMISSIONS } = require('./permissions');

const ROUTE_PERMISSIONS = Object.freeze([
  // Citizen Assistance
  { method: 'GET', path: '/api/citizen/services', permission: PERMISSIONS.CITIZEN_SERVICES_READ },
  { method: 'GET', path: '/api/complaints/track', permission: PERMISSIONS.COMPLAINTS_TRACK },
  { method: 'POST', path: '/api/feedback', permission: PERMISSIONS.FEEDBACK_CREATE },
  { method: 'GET', path: '/api/feedback', permission: PERMISSIONS.FEEDBACK_READ },
  { method: 'GET', path: '/api/file-tracking/public', permission: PERMISSIONS.FILE_TRACKING_TRACK },

  // Complaint Management
  { method: 'GET', path: '/api/complaints', permission: PERMISSIONS.COMPLAINTS_READ },
  { method: 'POST', path: '/api/complaints', permission: PERMISSIONS.COMPLAINTS_CREATE },
  { method: 'PUT', path: '/api/complaints/:id', permission: PERMISSIONS.COMPLAINTS_UPDATE },
  { method: 'PATCH', path: '/api/complaints/:id', permission: PERMISSIONS.COMPLAINTS_UPDATE },
  { method: 'POST', path: '/api/complaints/:id/assign', permission: PERMISSIONS.COMPLAINTS_ASSIGN },
  { method: 'DELETE', path: '/api/complaints/:id', permission: PERMISSIONS.COMPLAINTS_DELETE },

  // Municipal File Tracking
  { method: 'POST', path: '/api/file-tracking', permission: PERMISSIONS.FILE_TRACKING_CREATE },
  { method: 'GET', path: '/api/file-tracking', permission: PERMISSIONS.FILE_TRACKING_READ },
  { method: 'PUT', path: '/api/file-tracking/:id', permission: PERMISSIONS.FILE_TRACKING_UPDATE },
  { method: 'PATCH', path: '/api/file-tracking/:id', permission: PERMISSIONS.FILE_TRACKING_UPDATE },
  { method: 'POST', path: '/api/file-tracking/:id/assign', permission: PERMISSIONS.FILE_TRACKING_ASSIGN },

  // Staff Management
  { method: 'GET', path: '/api/staff', permission: PERMISSIONS.STAFF_READ },
  { method: 'POST', path: '/api/staff', permission: PERMISSIONS.STAFF_CREATE },
  { method: 'PUT', path: '/api/staff/:id', permission: PERMISSIONS.STAFF_UPDATE },
  { method: 'PATCH', path: '/api/staff/:id/access', permission: PERMISSIONS.STAFF_MANAGE },

  // Smart Attendance Management
  { method: 'GET', path: '/api/attendance', permission: PERMISSIONS.ATTENDANCE_READ },
  { method: 'GET', path: '/api/attendance/me', permission: PERMISSIONS.ATTENDANCE_READ_OWN },
  { method: 'POST', path: '/api/attendance/mark', permission: PERMISSIONS.ATTENDANCE_MARK },
  { method: 'GET', path: '/api/attendance/reports', permission: PERMISSIONS.ATTENDANCE_REPORTS },
  { method: 'PUT', path: '/api/attendance/:id', permission: PERMISSIONS.ATTENDANCE_MANAGE },
  { method: 'DELETE', path: '/api/attendance/:id', permission: PERMISSIONS.ATTENDANCE_MANAGE },

  // User Management
  { method: 'GET', path: '/api/users', permission: PERMISSIONS.USERS_READ },
  { method: 'POST', path: '/api/users', permission: PERMISSIONS.USERS_CREATE },
  { method: 'PUT', path: '/api/users/:id', permission: PERMISSIONS.USERS_UPDATE },
  { method: 'PATCH', path: '/api/users/:id/status', permission: PERMISSIONS.USERS_MANAGE },

  // Role and Permission Management
  { method: 'GET', path: '/api/roles', permission: PERMISSIONS.ROLES_READ },
  { method: 'POST', path: '/api/roles', permission: PERMISSIONS.ROLES_CREATE },
  { method: 'PUT', path: '/api/roles/:id', permission: PERMISSIONS.ROLES_UPDATE },
  { method: 'PUT', path: '/api/roles/:id/permissions', permission: PERMISSIONS.ROLES_MANAGE },
  { method: 'GET', path: '/api/permissions', permission: PERMISSIONS.PERMISSIONS_READ },
  { method: 'POST', path: '/api/permissions', permission: PERMISSIONS.PERMISSIONS_MANAGE },
  { method: 'PUT', path: '/api/permissions/:id', permission: PERMISSIONS.PERMISSIONS_MANAGE },

  // Admin Dashboard
  { method: 'GET', path: '/api/admin/dashboard', permission: PERMISSIONS.ADMIN_DASHBOARD_READ },
  { method: 'GET', path: '/api/admin/stats', permission: PERMISSIONS.ADMIN_DASHBOARD_STATS },
  { method: 'GET', path: '/api/admin/settings', permission: PERMISSIONS.SYSTEM_SETTINGS_MANAGE },
  { method: 'PUT', path: '/api/admin/settings', permission: PERMISSIONS.SYSTEM_SETTINGS_MANAGE },
]);

/**
 * Normalizes a route path by stripping trailing slashes and query strings.
 * @param {string} rawPath
 * @returns {string}
 */
function normalizePath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') {
    return '';
  }
  const clean = rawPath.split('?')[0].replace(/\/+$/, '');
  return clean || '/';
}

/**
 * Matches a concrete request path (e.g. "/api/complaints/123") against a route pattern
 * (e.g. "/api/complaints/:id").
 * @param {string} pattern
 * @param {string} actualPath
 * @returns {boolean}
 */
function pathMatchesPattern(pattern, actualPath) {
  const patternParts = normalizePath(pattern).split('/');
  const actualParts = normalizePath(actualPath).split('/');

  if (patternParts.length !== actualParts.length) {
    return false;
  }

  return patternParts.every((segment, index) => {
    if (segment.startsWith(':')) {
      return actualParts[index].length > 0;
    }
    return segment === actualParts[index];
  });
}

/**
 * Looks up the required permission identifier for a given HTTP method and route path.
 * @param {string} method - HTTP method (GET, POST, PUT, PATCH, DELETE)
 * @param {string} path - API route path
 * @returns {string|null}
 */
function getRequiredPermission(method, path) {
  if (!method || !path) {
    return null;
  }
  const normalizedMethod = method.toUpperCase().trim();
  const normalizedActual = normalizePath(path);

  // Exact match takes precedence over parameterized patterns
  const exactMatch = ROUTE_PERMISSIONS.find(
    (entry) => entry.method === normalizedMethod && entry.path === normalizedActual
  );
  if (exactMatch) {
    return exactMatch.permission;
  }

  const patternMatch = ROUTE_PERMISSIONS.find(
    (entry) => entry.method === normalizedMethod && pathMatchesPattern(entry.path, normalizedActual)
  );
  return patternMatch ? patternMatch.permission : null;
}

module.exports = {
  ROUTE_PERMISSIONS,
  getRequiredPermission,
  pathMatchesPattern,
};

