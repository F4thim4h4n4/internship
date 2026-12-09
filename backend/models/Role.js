'use strict';

/**
 * @file backend/models/Role.js
 * @description Mongoose schema and model for the SmartCity `roles` collection.
 *
 * Task: TASK-DB-002 (Role Schema) integrated with TASK-DB-003 (Permission ObjectId References)
 * Module: Database Architecture / RBAC
 * Dependency: TASK-DB-001 (User Schema integration)
 *
 * Architecture alignment:
 *  - Reference: docs/architecture/database/SmartCity_DB_Architecture_v4.0_AI_Extension_Updated.md (Sections 2, 5, 15)
 *  - Security Reference: docs/architecture/security/Security_Access_Control_Architecture_Document.md (Sections 3, 4)
 *
 * Design & Security Principles:
 *  1. Strict Validation: Required role names and codes, string length limits, deduplicated Permission references.
 *  2. Normalization: Standardized uppercase role codes (e.g. 'CITIZEN', 'ADMIN') and trimmed strings.
 *  3. Unique Constraints: Database-level unique indexes on `name` and `code` preventing duplicate registration.
 *  4. Relational RBAC: `permissions` references `Permission` documents (`ObjectId` ref: 'Permission').
 *  5. Safe Migration Support: Preserves unmapped legacy TASK-DB-002 string permissions in `legacyPermissions` if migrated.
 *  6. Data Integrity: Error middleware handles MongoDB E11000 duplicate keys with descriptive messages.
 *  7. Hot-Reload Safe: Guarded model compilation avoiding Mongoose overwrite errors.
 */

const mongoose = require('mongoose');
const { Schema } = mongoose;
const { ROLE_CODES, STANDARD_ROLES } = require('./roles.constants');
const { attachReferenceValidation } = require('../utils/referenceValidator');

// Pattern for normalized uppercase alphanumeric role codes (e.g. MUNICIPAL_STAFF, ADMIN)
const ROLE_CODE_REGEX = /^[A-Z0-9_]+$/;

const roleSchema = new Schema(
  {
    name: {
      type: String,
      required: [true, 'Role name is required.'],
      unique: true,
      trim: true,
      minlength: [2, 'Role name must be at least 2 characters.'],
      maxlength: [50, 'Role name must not exceed 50 characters.'],
    },

    code: {
      type: String,
      required: [true, 'Role code is required.'],
      unique: true,
      trim: true,
      uppercase: true,
      minlength: [2, 'Role code must be at least 2 characters.'],
      maxlength: [50, 'Role code must not exceed 50 characters.'],
      validate: {
        validator: function (v) {
          return ROLE_CODE_REGEX.test(v);
        },
        message: (props) => `"${props.value}" is not a valid role code format. Must contain only uppercase letters, numbers, and underscores.`,
      },
    },

    description: {
      type: String,
      trim: true,
      maxlength: [500, 'Description must not exceed 500 characters.'],
      default: '',
    },

    permissions: {
      type: [
        {
          type: Schema.Types.ObjectId,
          ref: 'Permission',
        },
      ],
      default: [],
      validate: {
        validator: function (arr) {
          if (!Array.isArray(arr)) {
            return false;
          }
          const seen = new Set();
          for (const item of arr) {
            if (!item || !mongoose.Types.ObjectId.isValid(item)) {
              return false;
            }
            const idStr = item.toString();
            if (seen.has(idStr)) {
              return false;
            }
            seen.add(idStr);
          }
          return true;
        },
        message: 'Role permissions must contain unique, valid Permission ObjectId references.',
      },
    },

    // Optional audit archive for custom TASK-DB-002 string permissions preserved during migration
    legacyPermissions: {
      type: [String],
      select: false,
      default: undefined,
    },

    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    collection: 'roles',
    timestamps: true,   // Automatically creates and manages createdAt and updatedAt
    versionKey: false,  // Disables __v
  }
);

// ── Pre-Validate Hook for Normalization ───────────────────────────────────────
roleSchema.pre('validate', function () {
  if (this.name) {
    this.name = this.name.trim();
  }
  if (this.code) {
    this.code = this.code.trim().toUpperCase();
  }
});

// ── Methods & Statics ─────────────────────────────────────────────────────────

/**
 * Checks whether this active role grants a specific active permission.
 * Supports populated Permission documents (checking `permissionName` and `isActive`),
 * or direct Permission ObjectId comparisons when unpopulated.
 *
 * @param {string|mongoose.Types.ObjectId} permissionIdentifier - Permission name (e.g. 'complaints.read') or ObjectId
 * @returns {boolean}
 */
roleSchema.methods.hasPermission = function (permissionIdentifier) {
  if (!this.isActive || !permissionIdentifier) {
    return false;
  }

  if (!Array.isArray(this.permissions) || this.permissions.length === 0) {
    return false;
  }

  const target = permissionIdentifier.toString().trim().toLowerCase();

  return this.permissions.some((entry) => {
    if (!entry) {
      return false;
    }

    // Populated Permission document
    if (typeof entry === 'object' && entry.permissionName) {
      if (entry.isActive === false) {
        return false;
      }
      return entry.permissionName.toLowerCase() === target;
    }

    // Unpopulated ObjectId comparison
    return entry.toString().toLowerCase() === target;
  });
};

/**
 * Validates that all provided permission ObjectIds exist in the `permissions` collection
 * and are currently active. Prevents nonexistent or inactive permission references.
 *
 * @param {Array<mongoose.Types.ObjectId|string>} permissionIds
 * @param {mongoose.Model} [PermissionModel]
 * @returns {Promise<{ valid: boolean, validIds: Array<mongoose.Types.ObjectId>, missingIds: Array<string>, inactiveIds: Array<string> }>}
 */
roleSchema.statics.validatePermissionReferences = async function (permissionIds, PermissionModel) {
  if (!Array.isArray(permissionIds)) {
    throw new Error('permissionIds must be an array.');
  }

  const Permission = PermissionModel || mongoose.models.Permission || require('./Permission');
  const uniqueIdStrings = [...new Set(permissionIds.map((id) => id.toString()))];

  for (const idStr of uniqueIdStrings) {
    if (!mongoose.Types.ObjectId.isValid(idStr)) {
      throw new Error(`Invalid Permission ObjectId: "${idStr}".`);
    }
  }

  if (uniqueIdStrings.length === 0) {
    return { valid: true, validIds: [], missingIds: [], inactiveIds: [] };
  }

  const docs = await Permission.find({ _id: { $in: uniqueIdStrings } }).lean();
  const docById = new Map(docs.map((d) => [d._id.toString(), d]));

  const missingIds = [];
  const inactiveIds = [];
  const validIds = [];

  for (const idStr of uniqueIdStrings) {
    const doc = docById.get(idStr);
    if (!doc) {
      missingIds.push(idStr);
    } else if (doc.isActive === false) {
      inactiveIds.push(idStr);
    } else {
      validIds.push(doc._id);
    }
  }

  return {
    valid: missingIds.length === 0 && inactiveIds.length === 0,
    validIds,
    missingIds,
    inactiveIds,
  };
};

// ── Duplicate Key Error Handling (MongoDB E11000) ─────────────────────────────
const handleDuplicateKeyError = (error, doc, next) => {
  if (error.name === 'MongoServerError' && error.code === 11000) {
    const field = Object.keys(error.keyPattern || {})[0] || 'field';
    next(new Error(`A role with that ${field} already exists.`));
  } else {
    next(error);
  }
};

roleSchema.post('save', handleDuplicateKeyError);
roleSchema.post('insertMany', handleDuplicateKeyError);
roleSchema.post('findOneAndUpdate', handleDuplicateKeyError);

// ── Foreign Reference Bounds Validation (TASK-DB-014) ─────────────────────────
attachReferenceValidation(roleSchema, [
  {
    field: 'permissions',
    ref: 'Permission',
    code: 'INVALID_PERMISSION_REFERENCE',
    label: 'permission',
    required: false,
  },
]);

// ── Model Export (Hot-Reload Safe) ────────────────────────────────────────────
const Role = mongoose.models.Role || mongoose.model('Role', roleSchema);

// Attach constants directly to model for unified access
Role.ROLE_CODES = ROLE_CODES;
Role.STANDARD_ROLES = STANDARD_ROLES;

module.exports = Role;
