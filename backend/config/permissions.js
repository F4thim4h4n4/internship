'use strict';

/**
 * @file backend/config/permissions.js
 * @description Centralized baseline permission definitions and identifier constants for SmartCity.
 *
 * Task: TASK-DB-003 - Permissions Collection Schema, Definition, Mapping and Routes
 * Module: Database Architecture / RBAC
 *
 * Keep permission definitions separate from role-to-permission assignments
 * (see backend/config/rolePermissions.js) and route mappings
 * (see backend/config/routePermissions.js).
 */

const MODULES = Object.freeze({
  CITIZEN_ASSISTANCE: 'Citizen Assistance',
  COMPLAINT_MANAGEMENT: 'Complaint Management',
  FILE_TRACKING: 'Municipal File Tracking',
  STAFF_MANAGEMENT: 'Staff Management',
  ATTENDANCE_MANAGEMENT: 'Smart Attendance Management',
  USER_MANAGEMENT: 'User Management',
  ROLE_PERMISSION_MANAGEMENT: 'Role and Permission Management',
  ADMIN_DASHBOARD: 'Admin Dashboard',
});

const PERMISSIONS = Object.freeze({
  // A. Citizen Assistance
  CITIZEN_SERVICES_READ: 'citizen_services.read',
  COMPLAINTS_TRACK: 'complaints.track',
  FEEDBACK_CREATE: 'feedback.create',
  FEEDBACK_READ: 'feedback.read',
  FILE_TRACKING_TRACK: 'file_tracking.track',

  // B. Complaint Management
  COMPLAINTS_CREATE: 'complaints.create',
  COMPLAINTS_READ: 'complaints.read',
  COMPLAINTS_UPDATE: 'complaints.update',
  COMPLAINTS_ASSIGN: 'complaints.assign',
  COMPLAINTS_DELETE: 'complaints.delete',

  // C. Municipal File Tracking
  FILE_TRACKING_CREATE: 'file_tracking.create',
  FILE_TRACKING_READ: 'file_tracking.read',
  FILE_TRACKING_UPDATE: 'file_tracking.update',
  FILE_TRACKING_ASSIGN: 'file_tracking.assign',

  // D. Staff Management
  STAFF_READ: 'staff.read',
  STAFF_CREATE: 'staff.create',
  STAFF_UPDATE: 'staff.update',
  STAFF_MANAGE: 'staff.manage',

  // E. Smart Attendance Management
  ATTENDANCE_MARK: 'attendance.mark',
  ATTENDANCE_READ_OWN: 'attendance.read_own',
  ATTENDANCE_READ: 'attendance.read',
  ATTENDANCE_MANAGE: 'attendance.manage',
  ATTENDANCE_REPORTS: 'attendance.reports',

  // F. User Management
  USERS_READ: 'users.read',
  USERS_CREATE: 'users.create',
  USERS_UPDATE: 'users.update',
  USERS_MANAGE: 'users.manage',

  // G. Role and Permission Management
  ROLES_READ: 'roles.read',
  ROLES_CREATE: 'roles.create',
  ROLES_UPDATE: 'roles.update',
  ROLES_MANAGE: 'roles.manage',
  PERMISSIONS_READ: 'permissions.read',
  PERMISSIONS_MANAGE: 'permissions.manage',

  // H. Admin Dashboard
  ADMIN_DASHBOARD_READ: 'admin_dashboard.read',
  ADMIN_DASHBOARD_STATS: 'admin_dashboard.stats',
  SYSTEM_SETTINGS_MANAGE: 'system_settings.manage',
});

/**
 * Helper to create an immutable CRUD action object.
 */
function crudActions({ create = false, read = false, update = false, delete: del = false } = {}) {
  return Object.freeze({
    create: Boolean(create),
    read: Boolean(read),
    update: Boolean(update),
    delete: Boolean(del),
  });
}

const BASELINE_PERMISSIONS = Object.freeze([
  // ── A. Citizen Assistance ─────────────────────────────────────────────────
  Object.freeze({
    permissionName: PERMISSIONS.CITIZEN_SERVICES_READ,
    description: 'View citizen assistance services, directories, and municipal guides.',
    resource: 'citizen_services',
    resourcePath: '/api/citizen/services',
    module: MODULES.CITIZEN_ASSISTANCE,
    actions: crudActions({ read: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.COMPLAINTS_TRACK,
    description: 'Track submitted complaint status and public timeline updates.',
    resource: 'complaints',
    resourcePath: '/api/complaints/track',
    module: MODULES.CITIZEN_ASSISTANCE,
    actions: crudActions({ read: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.FEEDBACK_CREATE,
    description: 'Submit citizen feedback on resolved complaints and municipal services.',
    resource: 'feedback',
    resourcePath: '/api/feedback',
    module: MODULES.CITIZEN_ASSISTANCE,
    actions: crudActions({ create: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.FEEDBACK_READ,
    description: 'View submitted feedback entries and ratings.',
    resource: 'feedback',
    resourcePath: '/api/feedback',
    module: MODULES.CITIZEN_ASSISTANCE,
    actions: crudActions({ read: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.FILE_TRACKING_TRACK,
    description: 'Track municipal file status via public tracking lookup.',
    resource: 'file_tracking',
    resourcePath: '/api/file-tracking/public',
    module: MODULES.CITIZEN_ASSISTANCE,
    actions: crudActions({ read: true }),
    isActive: true,
  }),

  // ── B. Complaint Management ───────────────────────────────────────────────
  Object.freeze({
    permissionName: PERMISSIONS.COMPLAINTS_CREATE,
    description: 'Create and submit new municipal complaints.',
    resource: 'complaints',
    resourcePath: '/api/complaints',
    module: MODULES.COMPLAINT_MANAGEMENT,
    actions: crudActions({ create: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.COMPLAINTS_READ,
    description: 'View complaint records according to role scope.',
    resource: 'complaints',
    resourcePath: '/api/complaints',
    module: MODULES.COMPLAINT_MANAGEMENT,
    actions: crudActions({ read: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.COMPLAINTS_UPDATE,
    description: 'Update complaint status, officer notes, and resolution proof.',
    resource: 'complaints',
    resourcePath: '/api/complaints/:id',
    module: MODULES.COMPLAINT_MANAGEMENT,
    actions: crudActions({ update: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.COMPLAINTS_ASSIGN,
    description: 'Assign complaints to municipal departments and staff members.',
    resource: 'complaints',
    resourcePath: '/api/complaints/:id/assign',
    module: MODULES.COMPLAINT_MANAGEMENT,
    actions: crudActions({ update: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.COMPLAINTS_DELETE,
    description: 'Delete or archive complaints where authorized.',
    resource: 'complaints',
    resourcePath: '/api/complaints/:id',
    module: MODULES.COMPLAINT_MANAGEMENT,
    actions: crudActions({ delete: true }),
    isActive: true,
  }),

  // ── C. Municipal File Tracking ────────────────────────────────────────────
  Object.freeze({
    permissionName: PERMISSIONS.FILE_TRACKING_CREATE,
    description: 'Submit new municipal file tracking requests.',
    resource: 'file_tracking',
    resourcePath: '/api/file-tracking',
    module: MODULES.FILE_TRACKING,
    actions: crudActions({ create: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.FILE_TRACKING_READ,
    description: 'View municipal file status, history, and department details.',
    resource: 'file_tracking',
    resourcePath: '/api/file-tracking',
    module: MODULES.FILE_TRACKING,
    actions: crudActions({ read: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.FILE_TRACKING_UPDATE,
    description: 'Update municipal file processing status and notes.',
    resource: 'file_tracking',
    resourcePath: '/api/file-tracking/:id',
    module: MODULES.FILE_TRACKING,
    actions: crudActions({ update: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.FILE_TRACKING_ASSIGN,
    description: 'Manage departmental and officer assignments for municipal files.',
    resource: 'file_tracking',
    resourcePath: '/api/file-tracking/:id/assign',
    module: MODULES.FILE_TRACKING,
    actions: crudActions({ update: true }),
    isActive: true,
  }),

  // ── D. Staff Management ───────────────────────────────────────────────────
  Object.freeze({
    permissionName: PERMISSIONS.STAFF_READ,
    description: 'View municipal staff profiles and employment records.',
    resource: 'staff',
    resourcePath: '/api/staff',
    module: MODULES.STAFF_MANAGEMENT,
    actions: crudActions({ read: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.STAFF_CREATE,
    description: 'Create new municipal staff records and employee profiles.',
    resource: 'staff',
    resourcePath: '/api/staff',
    module: MODULES.STAFF_MANAGEMENT,
    actions: crudActions({ create: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.STAFF_UPDATE,
    description: 'Update staff employment information and department metadata.',
    resource: 'staff',
    resourcePath: '/api/staff/:id',
    module: MODULES.STAFF_MANAGEMENT,
    actions: crudActions({ update: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.STAFF_MANAGE,
    description: 'Manage staff access, employment status, and department memberships.',
    resource: 'staff',
    resourcePath: '/api/staff/:id/access',
    module: MODULES.STAFF_MANAGEMENT,
    actions: crudActions({ create: true, read: true, update: true, delete: true }),
    isActive: true,
  }),

  // ── E. Smart Attendance Management ────────────────────────────────────────
  Object.freeze({
    permissionName: PERMISSIONS.ATTENDANCE_MARK,
    description: 'Mark staff attendance via face verification or authorized fallback.',
    resource: 'attendance',
    resourcePath: '/api/attendance/mark',
    module: MODULES.ATTENDANCE_MANAGEMENT,
    actions: crudActions({ create: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.ATTENDANCE_READ_OWN,
    description: 'View personal staff attendance history and summary.',
    resource: 'attendance',
    resourcePath: '/api/attendance/me',
    module: MODULES.ATTENDANCE_MANAGEMENT,
    actions: crudActions({ read: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.ATTENDANCE_READ,
    description: 'View staff attendance records across authorized departments.',
    resource: 'attendance',
    resourcePath: '/api/attendance',
    module: MODULES.ATTENDANCE_MANAGEMENT,
    actions: crudActions({ read: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.ATTENDANCE_MANAGE,
    description: 'Manage attendance logs, overrides, and manual review approvals.',
    resource: 'attendance',
    resourcePath: '/api/attendance/:id',
    module: MODULES.ATTENDANCE_MANAGEMENT,
    actions: crudActions({ create: true, read: true, update: true, delete: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.ATTENDANCE_REPORTS,
    description: 'Access and export staff attendance analytics and reports.',
    resource: 'attendance',
    resourcePath: '/api/attendance/reports',
    module: MODULES.ATTENDANCE_MANAGEMENT,
    actions: crudActions({ read: true }),
    isActive: true,
  }),

  // ── F. User Management ────────────────────────────────────────────────────
  Object.freeze({
    permissionName: PERMISSIONS.USERS_READ,
    description: 'View user accounts and profile metadata.',
    resource: 'users',
    resourcePath: '/api/users',
    module: MODULES.USER_MANAGEMENT,
    actions: crudActions({ read: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.USERS_CREATE,
    description: 'Create new user accounts.',
    resource: 'users',
    resourcePath: '/api/users',
    module: MODULES.USER_MANAGEMENT,
    actions: crudActions({ create: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.USERS_UPDATE,
    description: 'Update user profile details and assignments.',
    resource: 'users',
    resourcePath: '/api/users/:id',
    module: MODULES.USER_MANAGEMENT,
    actions: crudActions({ update: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.USERS_MANAGE,
    description: 'Activate, deactivate, and administer user accounts.',
    resource: 'users',
    resourcePath: '/api/users/:id/status',
    module: MODULES.USER_MANAGEMENT,
    actions: crudActions({ create: true, read: true, update: true, delete: true }),
    isActive: true,
  }),

  // ── G. Role and Permission Management ─────────────────────────────────────
  Object.freeze({
    permissionName: PERMISSIONS.ROLES_READ,
    description: 'View RBAC role definitions and assigned permissions.',
    resource: 'roles',
    resourcePath: '/api/roles',
    module: MODULES.ROLE_PERMISSION_MANAGEMENT,
    actions: crudActions({ read: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.ROLES_CREATE,
    description: 'Create new RBAC roles.',
    resource: 'roles',
    resourcePath: '/api/roles',
    module: MODULES.ROLE_PERMISSION_MANAGEMENT,
    actions: crudActions({ create: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.ROLES_UPDATE,
    description: 'Update existing RBAC role metadata.',
    resource: 'roles',
    resourcePath: '/api/roles/:id',
    module: MODULES.ROLE_PERMISSION_MANAGEMENT,
    actions: crudActions({ update: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.ROLES_MANAGE,
    description: 'Manage role lifecycle and role-to-permission assignments.',
    resource: 'roles',
    resourcePath: '/api/roles/:id/permissions',
    module: MODULES.ROLE_PERMISSION_MANAGEMENT,
    actions: crudActions({ create: true, read: true, update: true, delete: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.PERMISSIONS_READ,
    description: 'View registered system permission definitions.',
    resource: 'permissions',
    resourcePath: '/api/permissions',
    module: MODULES.ROLE_PERMISSION_MANAGEMENT,
    actions: crudActions({ read: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.PERMISSIONS_MANAGE,
    description: 'Create, update, and deactivate system permission definitions.',
    resource: 'permissions',
    resourcePath: '/api/permissions',
    module: MODULES.ROLE_PERMISSION_MANAGEMENT,
    actions: crudActions({ create: true, read: true, update: true, delete: true }),
    isActive: true,
  }),

  // ── H. Admin Dashboard ────────────────────────────────────────────────────
  Object.freeze({
    permissionName: PERMISSIONS.ADMIN_DASHBOARD_READ,
    description: 'Access administrative dashboard overview.',
    resource: 'admin_dashboard',
    resourcePath: '/api/admin/dashboard',
    module: MODULES.ADMIN_DASHBOARD,
    actions: crudActions({ read: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.ADMIN_DASHBOARD_STATS,
    description: 'View municipal operations and system statistics.',
    resource: 'admin_dashboard',
    resourcePath: '/api/admin/stats',
    module: MODULES.ADMIN_DASHBOARD,
    actions: crudActions({ read: true }),
    isActive: true,
  }),
  Object.freeze({
    permissionName: PERMISSIONS.SYSTEM_SETTINGS_MANAGE,
    description: 'Access and manage non-secret system configuration features.',
    resource: 'system_settings',
    resourcePath: '/api/admin/settings',
    module: MODULES.ADMIN_DASHBOARD,
    actions: crudActions({ create: true, read: true, update: true, delete: true }),
    isActive: true,
  }),
]);

module.exports = {
  MODULES,
  PERMISSIONS,
  BASELINE_PERMISSIONS,
};

