# SmartCity RBAC Permissions & Route Authorization Guide (TASK-DB-003)

## Overview

This document describes the centralized Role-Based Access Control (RBAC) permissions layer implemented for SmartCity, integrating with `User` (TASK-DB-001) and `Role` (TASK-DB-002).

## Components

1. **Permission Schema** (`backend/models/Permission.js`)
   - Explicit `permissions` collection with automatic `createdAt` / `updatedAt`.
   - Unique, lowercase `<resource>.<action>` `permissionName` with MongoDB unique index and `E11000` duplicate-key handling.
   - Strict boolean CRUD `actions` (`create`, `read`, `update`, `delete`), rejecting arbitrary action keys and non-boolean values.
   - Secondary indexes on `{ module: 1, isActive: 1 }` and `{ resource: 1, isActive: 1 }`.

2. **Centralized Permission & Mapping Configurations**
   - `backend/config/permissions.js`: Defines `MODULES`, `PERMISSIONS` identifier constants, and `BASELINE_PERMISSIONS` across 8 modules.
   - `backend/config/rolePermissions.js`: Defines `ROLE_PERMISSION_MAPPINGS` (separating role assignments from permission definitions) and `LEGACY_PERMISSION_BRIDGE`.
   - `backend/config/routePermissions.js`: Defines `ROUTE_PERMISSIONS` and `getRequiredPermission(method, path)`.

3. **Role Integration & Safe Migration**
   - `backend/models/Role.js`: `permissions` stores unique `ObjectId` references (`ref: 'Permission'`). Includes `Role.validatePermissionReferences()` and `role.hasPermission()`.
   - `backend/seed/migrateRolePermissions.js`: Non-destructively converts legacy TASK-DB-002 string permissions into `Permission` `ObjectId`s and archives unmapped custom strings in `legacyPermissions`.

4. **Database Seeding & Initialization**
   - `backend/seed/seedPermissions.js`: Upserts baseline permissions (`findOneAndUpdate` + `upsert: true`) and maps active `Permission` `ObjectId`s onto standard roles without removing custom permissions.
   - `backend/seed/initDatabase.js`: Orchestrates `seedRoles` → `seedPermissions` → `migrateRolePermissions` → `mapPermissionsToRoles` with an in-process single-run guard.

5. **Route Authorization Middleware**
   - `backend/middleware/authorizePermission.js`: Enforces `401 Unauthorized` for missing authentication and `403 Forbidden` for inactive roles, inactive permissions, or missing grants. Resolves role/permission state authoritatively without trusting client-supplied headers or body values.

