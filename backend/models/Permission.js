'use strict';

/**
 * @file backend/models/Permission.js
 * @description Mongoose schema and model for the SmartCity `permissions` collection.
 *
 * Task: TASK-DB-003 - Permissions Collection Schema, Definition, Mapping and Routes
 * Module: Database Architecture / RBAC
 * Dependency: TASK-DB-002 (Role Schema)
 *
 * Architecture alignment:
 *  - Reference: docs/architecture/database/SmartCity_DB_Architecture_v4.0_AI_Extension_Updated.md (Sections 2, 5, 15)
 *  - Security Reference: docs/architecture/security/Security_Access_Control_Architecture_Document.md (Sections 3, 4)
 *
 * Design & Integrity Principles:
 *  1. Consistent Identifier Naming: `permissionName` follows `<resource>.<action>` (lowercase dot-notation).
 *  2. Strict CRUD Actions: `actions` only permits boolean `create`, `read`, `update`, and `delete` flags.
 *  3. Resource Path Validation: `resourcePath` must start with `/` and match valid API route segments.
 *  4. Unique Constraints: Database-level unique index on `permissionName` without duplicate index declarations.
 *  5. Error Handling: Intercepts MongoDB duplicate key (E11000) errors into descriptive messages.
 *  6. Hot-Reload Safe: Prevents Mongoose model overwrite errors during repeated imports/tests.
 */

const mongoose = require('mongoose');

const { Schema } = mongoose;

// Consistent dot-notation permission identifier: e.g. "complaints.create", "file_tracking.read"
const PERMISSION_NAME_REGEX = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

// Normalized resource identifier: e.g. "complaints", "file_tracking", "admin_dashboard"
const RESOURCE_REGEX = /^[a-z][a-z0-9_]*$/;

// API route path pattern: must begin with "/" and contain valid route characters
const RESOURCE_PATH_REGEX = /^\/[a-zA-Z0-9/_:-]*$/;

const ALLOWED_CRUD_ACTIONS = Object.freeze(['create', 'read', 'update', 'delete']);

const actionsSubSchema = new Schema(
  {
    create: {
      type: Boolean,
      default: false,
    },
    read: {
      type: Boolean,
      default: false,
    },
    update: {
      type: Boolean,
      default: false,
    },
    delete: {
      type: Boolean,
      default: false,
    },
  },
  { _id: false }
);

const permissionSchema = new Schema(
  {
    permissionName: {
      type: String,
      required: [true, 'Permission name is required.'],
      unique: true,
      trim: true,
      lowercase: true,
      minlength: [3, 'Permission name must be at least 3 characters.'],
      maxlength: [100, 'Permission name must not exceed 100 characters.'],
      validate: {
        validator: function (value) {
          return PERMISSION_NAME_REGEX.test(value);
        },
        message: (props) =>
          `"${props.value}" is not a valid permissionName. Expected lowercase "<resource>.<action>" format (e.g., "complaints.read").`,
      },
    },

    description: {
      type: String,
      trim: true,
      maxlength: [500, 'Description must not exceed 500 characters.'],
      default: '',
    },

    resource: {
      type: String,
      required: [true, 'Resource is required.'],
      trim: true,
      lowercase: true,
      minlength: [2, 'Resource must be at least 2 characters.'],
      maxlength: [60, 'Resource must not exceed 60 characters.'],
      validate: {
        validator: function (value) {
          return RESOURCE_REGEX.test(value);
        },
        message: (props) =>
          `"${props.value}" is not a valid resource name. Use lowercase letters, digits, and underscores only.`,
      },
    },

    resourcePath: {
      type: String,
      required: [true, 'Resource path is required.'],
      trim: true,
      minlength: [1, 'Resource path must not be empty.'],
      maxlength: [200, 'Resource path must not exceed 200 characters.'],
      validate: {
        validator: function (value) {
          return RESOURCE_PATH_REGEX.test(value);
        },
        message: (props) =>
          `"${props.value}" is not a valid resourcePath. Path must start with "/" and contain valid route characters.`,
      },
    },

    module: {
      type: String,
      required: [true, 'Module is required.'],
      trim: true,
      minlength: [2, 'Module must be at least 2 characters.'],
      maxlength: [80, 'Module must not exceed 80 characters.'],
    },

    actions: {
      type: actionsSubSchema,
      default: () => ({
        create: false,
        read: false,
        update: false,
        delete: false,
      }),
      set: function (value) {
        this._invalidActionsError = null;

        if (value === undefined) {
          return { create: false, read: false, update: false, delete: false };
        }

        if (value === null || typeof value !== 'object' || Array.isArray(value)) {
          this._invalidActionsError =
            'Actions must be an object containing boolean CRUD flags (create, read, update, delete).';
          return {};
        }

        const keys = Object.keys(value);
        const unknownKeys = keys.filter((key) => !ALLOWED_CRUD_ACTIONS.includes(key));
        if (unknownKeys.length > 0) {
          this._invalidActionsError =
            `Unsupported action key(s): ${unknownKeys.join(', ')}. Allowed CRUD actions are: ${ALLOWED_CRUD_ACTIONS.join(', ')}.`;
          return {};
        }

        for (const key of keys) {
          if (value[key] !== undefined && typeof value[key] !== 'boolean') {
            this._invalidActionsError =
              `Invalid CRUD value for actions.${key}: expected a boolean (true or false).`;
            return {};
          }
        }

        return {
          create: value.create ?? false,
          read: value.read ?? false,
          update: value.update ?? false,
          delete: value.delete ?? false,
        };
      },
    },

    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    collection: 'permissions',
    timestamps: true,
    versionKey: false,
  }
);

// ── Secondary Indexes ─────────────────────────────────────────────────────────
permissionSchema.index({ module: 1, isActive: 1 });
permissionSchema.index({ resource: 1, isActive: 1 });

// ── Pre-Validate Normalization & Strict CRUD Guard ───────────────────────────
permissionSchema.pre('validate', function () {
  if (this.permissionName) {
    this.permissionName = this.permissionName.trim().toLowerCase();
  }
  if (this.resource) {
    this.resource = this.resource.trim().toLowerCase();
  }
  if (this.resourcePath) {
    this.resourcePath = this.resourcePath.trim();
  }
  if (this.module) {
    this.module = this.module.trim();
  }

  if (this._invalidActionsError) {
    this.invalidate('actions', this._invalidActionsError);
  }
});

// ── Instance Methods ──────────────────────────────────────────────────────────

/**
 * Checks whether this permission permits a specific CRUD action.
 * @param {'create'|'read'|'update'|'delete'} action
 * @returns {boolean}
 */
permissionSchema.methods.allowsAction = function (action) {
  if (!this.isActive || !ALLOWED_CRUD_ACTIONS.includes(action)) {
    return false;
  }
  return Boolean(this.actions && this.actions[action]);
};

// ── Duplicate Key Error Handling (MongoDB E11000) ─────────────────────────────
const handleDuplicateKeyError = (error, doc, next) => {
  if (error.name === 'MongoServerError' && error.code === 11000) {
    const field = Object.keys(error.keyPattern || {})[0] || 'permissionName';
    next(new Error(`A permission with that ${field} already exists.`));
  } else {
    next(error);
  }
};

permissionSchema.post('save', handleDuplicateKeyError);
permissionSchema.post('insertMany', handleDuplicateKeyError);
permissionSchema.post('findOneAndUpdate', handleDuplicateKeyError);
permissionSchema.post('updateOne', handleDuplicateKeyError);

// ── Model Export (Hot-Reload Safe) ────────────────────────────────────────────
const Permission = mongoose.models.Permission || mongoose.model('Permission', permissionSchema);

Permission.ALLOWED_CRUD_ACTIONS = ALLOWED_CRUD_ACTIONS;
Permission.PERMISSION_NAME_REGEX = PERMISSION_NAME_REGEX;

module.exports = Permission;

