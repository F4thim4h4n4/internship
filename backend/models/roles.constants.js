'use strict';

/**
 * @file backend/models/roles.constants.js
 * @description Centralized standard role definitions for SmartCity.
 *
 * Architecture alignment:
 *  - Reference: docs/architecture/security/Security_Access_Control_Architecture_Document.md (Sections 3 & 4)
 *  - Reference: docs/architecture/database/SmartCity_DB_Architecture_v4.0_AI_Extension_Updated.md (Section 2)
 *
 * Note: Role-to-Permission ObjectId mappings are defined separately in
 * backend/config/rolePermissions.js and applied by the database initializer/seeder.
 */

const ROLE_CODES = Object.freeze({
  CITIZEN: 'CITIZEN',
  STAFF: 'MUNICIPAL_STAFF',
  DEPARTMENT_OFFICER: 'DEPARTMENT_OFFICER',
  ADMIN: 'ADMIN',
  SUPER_ADMIN: 'SUPER_ADMIN',
  SYSTEM_AUDITOR: 'SYSTEM_AUDITOR',
  IT_SUPPORT: 'IT_SUPPORT_ENGINEER',
});

const STANDARD_ROLES = Object.freeze([
  {
    name: 'Citizen',
    code: ROLE_CODES.CITIZEN,
    description: 'Registered municipal citizen with access to public services, complaint filing, tracking, and personal profile.',
    permissions: [],
    isActive: true,
  },
  {
    name: 'Municipal Staff',
    code: ROLE_CODES.STAFF,
    description: 'Municipal field and office staff responsible for assigned complaints, status updates, and attendance verification.',
    permissions: [],
    isActive: true,
  },
  {
    name: 'Department Officer',
    code: ROLE_CODES.DEPARTMENT_OFFICER,
    description: 'Department officer managing departmental complaint triage, worklist assignment, and staff oversight.',
    permissions: [],
    isActive: true,
  },
  {
    name: 'Admin',
    code: ROLE_CODES.ADMIN,
    description: 'Municipal administrator managing users, employees, complaint triage, attendance analytics, reports, and settings.',
    permissions: [],
    isActive: true,
  },
  {
    name: 'Super Admin',
    code: ROLE_CODES.SUPER_ADMIN,
    description: 'Highest-level administrative authority governing roles, permissions, security references, and system lifecycle.',
    permissions: [],
    isActive: true,
  },
]);

module.exports = {
  ROLE_CODES,
  STANDARD_ROLES,
};
