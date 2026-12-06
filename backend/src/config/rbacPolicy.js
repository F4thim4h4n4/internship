'use strict';

/**
 * @file backend/src/config/rbacPolicy.js
 * @description Role-to-permission registry aligned with Security_Access_Control_Architecture_Document.md (TASK-BE-008).
 */

const ROLE_CODES = Object.freeze({
  CITIZEN: 'CITIZEN',
  MUNICIPAL_STAFF: 'MUNICIPAL_STAFF',
  DEPARTMENT_OFFICER: 'DEPARTMENT_OFFICER',
  ADMIN: 'ADMIN',
  ADMINISTRATOR: 'ADMINISTRATOR',
  SUPER_ADMIN: 'SUPER_ADMIN',
  SYSTEM_AUDITOR: 'SYSTEM_AUDITOR',
  IT_SUPPORT: 'IT_SUPPORT',
});

const ROLE_PERMISSIONS_REGISTRY = Object.freeze({
  CITIZEN: [
    'complaints:create',
    'complaints:read_own',
    'complaints:update_own',
    'feedback:create',
    'notifications:read_own',
    'notifications:update_own',
    'file_tracking:read_public',
  ],
  MUNICIPAL_STAFF: [
    'complaints:read_assigned',
    'complaints:update_assigned',
    'attendance:punch',
    'attendance:read_own',
    'notifications:read_own',
    'notifications:update_own',
    'file_tracking:read_public',
    'file_tracking:update',
  ],
  DEPARTMENT_OFFICER: [
    'complaints:read_department',
    'complaints:update_department',
    'complaints:assign',
    'attendance:punch',
    'attendance:read_department',
    'notifications:read_own',
    'notifications:update_own',
    'notifications:create',
    'file_tracking:read_public',
    'file_tracking:update',
  ],
  ADMIN: [
    'complaints:create',
    'complaints:read_all',
    'complaints:update_all',
    'complaints:assign',
    'feedback:read_all',
    'attendance:read_all',
    'attendance:punch',
    'notifications:read_own',
    'notifications:update_own',
    'notifications:create',
    'file_tracking:read_public',
    'file_tracking:read_internal',
    'file_tracking:update',
    'admin:manage_settings',
    'admin:manage_departments',
    'admin:assign_roles',
    'audit:read',
  ],
  ADMINISTRATOR: [
    'complaints:create',
    'complaints:read_all',
    'complaints:update_all',
    'complaints:assign',
    'feedback:read_all',
    'attendance:read_all',
    'attendance:punch',
    'notifications:read_own',
    'notifications:update_own',
    'notifications:create',
    'file_tracking:read_public',
    'file_tracking:read_internal',
    'file_tracking:update',
    'admin:manage_settings',
    'admin:manage_departments',
    'admin:assign_roles',
    'audit:read',
  ],
  SUPER_ADMIN: ['*'],
  SYSTEM_AUDITOR: [
    'audit:read',
    'complaints:read_all',
    'attendance:read_all',
    'feedback:read_all',
    'file_tracking:read_public',
    'file_tracking:read_internal',
  ],
  IT_SUPPORT: [
    'health:read',
    'notifications:read_own',
  ],
});

function getPermissionsForRole(roleCode) {
  if (!roleCode) {
    return [];
  }
  const normalized = String(roleCode).trim().toUpperCase();
  return ROLE_PERMISSIONS_REGISTRY[normalized] || [];
}

function roleHasPermission(roleCode, requiredPermission) {
  const perms = getPermissionsForRole(roleCode);
  return perms.includes('*') || perms.includes(requiredPermission);
}

module.exports = {
  ROLE_CODES,
  ROLE_PERMISSIONS_REGISTRY,
  getPermissionsForRole,
  roleHasPermission,
};
