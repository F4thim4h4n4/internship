'use strict';

/**
 * @file backend/config/rolePermissions.js
 * @description Centralized role-to-permission mappings for SmartCity RBAC.
 *
 * Kept separate from baseline permission definitions (backend/config/permissions.js)
 * per TASK-DB-003 separation requirements.
 */

const { ROLE_CODES } = require('../models/roles.constants');
const { PERMISSIONS } = require('./permissions');

const ALL_BASELINE_PERMISSION_NAMES = Object.freeze(Object.values(PERMISSIONS));

const ROLE_PERMISSION_MAPPINGS = Object.freeze({
  // 1. Citizen: strictly citizen-facing services only (no staff/admin privileges)
  [ROLE_CODES.CITIZEN]: Object.freeze([
    PERMISSIONS.CITIZEN_SERVICES_READ,
    PERMISSIONS.COMPLAINTS_CREATE,
    PERMISSIONS.COMPLAINTS_READ,
    PERMISSIONS.COMPLAINTS_TRACK,
    PERMISSIONS.FEEDBACK_CREATE,
    PERMISSIONS.FEEDBACK_READ,
    PERMISSIONS.FILE_TRACKING_TRACK,
  ]),

  // 2. Municipal Staff: operational complaint handling, file updates, personal attendance
  [ROLE_CODES.STAFF]: Object.freeze([
    PERMISSIONS.CITIZEN_SERVICES_READ,
    PERMISSIONS.COMPLAINTS_READ,
    PERMISSIONS.COMPLAINTS_UPDATE,
    PERMISSIONS.COMPLAINTS_TRACK,
    PERMISSIONS.FEEDBACK_READ,
    PERMISSIONS.FILE_TRACKING_READ,
    PERMISSIONS.FILE_TRACKING_UPDATE,
    PERMISSIONS.FILE_TRACKING_TRACK,
    PERMISSIONS.ATTENDANCE_MARK,
    PERMISSIONS.ATTENDANCE_READ_OWN,
  ]),

  // 3. Department Officer: staff permissions + departmental assignment & attendance oversight
  [ROLE_CODES.DEPARTMENT_OFFICER]: Object.freeze([
    PERMISSIONS.CITIZEN_SERVICES_READ,
    PERMISSIONS.COMPLAINTS_READ,
    PERMISSIONS.COMPLAINTS_UPDATE,
    PERMISSIONS.COMPLAINTS_ASSIGN,
    PERMISSIONS.COMPLAINTS_TRACK,
    PERMISSIONS.FEEDBACK_READ,
    PERMISSIONS.FILE_TRACKING_CREATE,
    PERMISSIONS.FILE_TRACKING_READ,
    PERMISSIONS.FILE_TRACKING_UPDATE,
    PERMISSIONS.FILE_TRACKING_ASSIGN,
    PERMISSIONS.FILE_TRACKING_TRACK,
    PERMISSIONS.STAFF_READ,
    PERMISSIONS.ATTENDANCE_MARK,
    PERMISSIONS.ATTENDANCE_READ_OWN,
    PERMISSIONS.ATTENDANCE_READ,
    PERMISSIONS.ATTENDANCE_REPORTS,
  ]),

  // 4. Admin: administrative permissions across system modules
  [ROLE_CODES.ADMIN]: ALL_BASELINE_PERMISSION_NAMES,

  // 5. Super Admin: full system governance permissions
  [ROLE_CODES.SUPER_ADMIN]: ALL_BASELINE_PERMISSION_NAMES,
});

/**
 * Maps legacy TASK-DB-002 string permissions (e.g. "complaints:create") to
 * canonical TASK-DB-003 permissionName identifiers (e.g. "complaints.create")
 * for safe, non-destructive migration of existing role documents.
 */
const LEGACY_PERMISSION_BRIDGE = Object.freeze({
  'users:read:own': [PERMISSIONS.CITIZEN_SERVICES_READ],
  'users:update:own': [PERMISSIONS.CITIZEN_SERVICES_READ],
  'users:read:dept': [PERMISSIONS.STAFF_READ],
  'users:create': [PERMISSIONS.USERS_CREATE],
  'users:read': [PERMISSIONS.USERS_READ],
  'users:update': [PERMISSIONS.USERS_UPDATE],
  'users:assign': [PERMISSIONS.USERS_MANAGE],
  'roles:read': [PERMISSIONS.ROLES_READ],
  'complaints:create': [PERMISSIONS.COMPLAINTS_CREATE],
  'complaints:read:own': [PERMISSIONS.COMPLAINTS_READ, PERMISSIONS.COMPLAINTS_TRACK],
  'complaints:read:assigned': [PERMISSIONS.COMPLAINTS_READ],
  'complaints:read:dept': [PERMISSIONS.COMPLAINTS_READ],
  'complaints:update:own': [PERMISSIONS.COMPLAINTS_TRACK],
  'complaints:update:assigned': [PERMISSIONS.COMPLAINTS_UPDATE],
  'complaints:update:dept': [PERMISSIONS.COMPLAINTS_UPDATE],
  'complaints:assign:dept': [PERMISSIONS.COMPLAINTS_ASSIGN],
  'complaints:*': [
    PERMISSIONS.COMPLAINTS_CREATE,
    PERMISSIONS.COMPLAINTS_READ,
    PERMISSIONS.COMPLAINTS_UPDATE,
    PERMISSIONS.COMPLAINTS_ASSIGN,
    PERMISSIONS.COMPLAINTS_DELETE,
    PERMISSIONS.COMPLAINTS_TRACK,
  ],
  'file_tracking:read:public': [PERMISSIONS.FILE_TRACKING_TRACK],
  'file_tracking:read:assigned': [PERMISSIONS.FILE_TRACKING_READ],
  'file_tracking:read:dept': [PERMISSIONS.FILE_TRACKING_READ],
  'file_tracking:update:assigned': [PERMISSIONS.FILE_TRACKING_UPDATE],
  'file_tracking:update:dept': [PERMISSIONS.FILE_TRACKING_UPDATE],
  'feedback:create': [PERMISSIONS.FEEDBACK_CREATE],
  'feedback:read:own': [PERMISSIONS.FEEDBACK_READ],
  'feedback:read:assigned': [PERMISSIONS.FEEDBACK_READ],
  'feedback:read:dept': [PERMISSIONS.FEEDBACK_READ],
  'attendance:mark': [PERMISSIONS.ATTENDANCE_MARK],
  'attendance:read:own': [PERMISSIONS.ATTENDANCE_READ_OWN],
  'attendance:read:dept': [PERMISSIONS.ATTENDANCE_READ],
  'attendance:*': [
    PERMISSIONS.ATTENDANCE_MARK,
    PERMISSIONS.ATTENDANCE_READ_OWN,
    PERMISSIONS.ATTENDANCE_READ,
    PERMISSIONS.ATTENDANCE_MANAGE,
    PERMISSIONS.ATTENDANCE_REPORTS,
  ],
  'attendance_summary:read:own': [PERMISSIONS.ATTENDANCE_READ_OWN],
  'attendance_summary:read:dept': [PERMISSIONS.ATTENDANCE_READ],
  'attendance_summary:*': [PERMISSIONS.ATTENDANCE_READ, PERMISSIONS.ATTENDANCE_REPORTS],
  'system_settings:read': [PERMISSIONS.ADMIN_DASHBOARD_READ],
  'system_settings:update:non_secret': [PERMISSIONS.SYSTEM_SETTINGS_MANAGE],
  '*': ALL_BASELINE_PERMISSION_NAMES,
});

module.exports = {
  ROLE_PERMISSION_MAPPINGS,
  LEGACY_PERMISSION_BRIDGE,
};

