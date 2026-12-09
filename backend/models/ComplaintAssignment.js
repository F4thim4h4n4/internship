'use strict';

/**
 * @file backend/models/ComplaintAssignment.js
 * @description Mongoose schema and model for the SmartCity `complaint_assignments` collection.
 *
 * Task: TASK-DB-006 - Complaint Assignment Schema
 * Module: Database Architecture
 * Dependencies: TASK-DB-001 (User Schema), TASK-DB-005 (Complaint Schema)
 *
 * Architecture alignment:
 *  - Reference: docs/architecture/database/SmartCity_DB_Architecture_v4.0_AI_Extension_Updated.md (Sections 2, 4, 5, 18)
 *  - Security Reference: docs/architecture/security/Security_Access_Control_Architecture_Document.md (Sections 3, 4)
 *
 * Design & Integrity Principles:
 *  1. Assignment History: Every assignment/reassignment creates a new document (never overwrites prior records).
 *  2. Architecture Status Alignment: Uses the canonical statuses defined in DB Architecture v4.0 (`complaint_assignments`):
 *     `assigned`, `accepted`, `in_progress`, `resolved`, `reassigned`, `cancelled` (default: `assigned`).
 *  3. Pre-Save Reference & RBAC Verification (async Mongoose 9 middleware):
 *     - Verifies `complaintId` exists in `complaints`.
 *     - Verifies `assignedTo` exists, is active, and holds an authorized staff role.
 *     - Verifies `assignedBy` exists, is active, and holds an authorized manager/dispatcher role.
 *  4. Strict Schema Mode: `strict: true` prevents unapproved fields from being stored.
 *  5. Circular Import Safety: Resolves `Complaint`, `User`, and `Role` lazily inside async hooks/methods.
 */

const mongoose = require('mongoose');

const { Schema } = mongoose;

// Canonical status enum from SmartCity_DB_Architecture_v4.0_AI_Extension_Updated.md (Section 4: complaint_assignments)
const ASSIGNMENT_STATUSES = Object.freeze([
  'assigned',
  'accepted',
  'in_progress',
  'resolved',
  'reassigned',
  'cancelled',
]);

const KANBAN_COLUMNS = Object.freeze(['assigned', 'in_progress', 'resolved']);
const ASSIGNMENT_PRIORITIES = Object.freeze(['low', 'normal', 'high', 'urgent']);

// Authorized staff assignee role codes (citizens, auditors, and IT support cannot handle complaints)
const AUTHORIZED_ASSIGNEE_ROLE_CODES = Object.freeze([
  'MUNICIPAL_STAFF',
  'DEPARTMENT_OFFICER',
  'ADMIN',
  'ADMINISTRATOR',
  'STAFF',
]);

const AUTHORIZED_ASSIGNEE_ROLE_NAMES = Object.freeze([
  'Municipal Staff',
  'Department Officer',
  'Staff',
  'Admin',
  'Administrator',
]);

// Authorized manager/dispatcher role codes (citizens and ordinary staff cannot dispatch assignments)
const AUTHORIZED_MANAGER_ROLE_CODES = Object.freeze([
  'DEPARTMENT_OFFICER',
  'ADMIN',
  'ADMINISTRATOR',
  'SUPER_ADMIN',
]);

const AUTHORIZED_MANAGER_ROLE_NAMES = Object.freeze([
  'Department Officer',
  'Admin',
  'Administrator',
  'Super Admin',
]);

const SAFE_USER_PROJECTION = '-passwordHash';

const complaintAssignmentSchema = new Schema(
  {
    complaintId: {
      type: Schema.Types.ObjectId,
      ref: 'Complaint',
      required: [true, 'Complaint reference (complaintId) is required.'],
      index: true,
      validate: {
        validator: function (value) {
          return Boolean(value) && mongoose.Types.ObjectId.isValid(value);
        },
        message: 'complaintId must be a valid Complaint ObjectId reference.',
      },
    },

    assignedTo: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Assigned employee reference (assignedTo) is required.'],
      index: true,
      validate: {
        validator: function (value) {
          return Boolean(value) && mongoose.Types.ObjectId.isValid(value);
        },
        message: 'assignedTo must be a valid User ObjectId reference.',
      },
    },

    assignedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Manager/dispatcher reference (assignedBy) is required.'],
      index: true,
      validate: {
        validator: function (value) {
          return Boolean(value) && mongoose.Types.ObjectId.isValid(value);
        },
        message: 'assignedBy must be a valid User ObjectId reference.',
      },
    },

    assignedAt: {
      type: Date,
      required: [true, 'Assignment timestamp (assignedAt) is required.'],
      default: Date.now,
    },

    status: {
      type: String,
      required: [true, 'Assignment status is required.'],
      trim: true,
      lowercase: true,
      enum: {
        values: ASSIGNMENT_STATUSES,
        message: `"{VALUE}" is not a valid assignment status. Allowed values: ${ASSIGNMENT_STATUSES.join(', ')}.`,
      },
      default: 'assigned',
      index: true,
    },

    // Optional Kanban & SLA fields aligned with DB Architecture v4.0 (Section 4: complaint_assignments)
    kanban_column: {
      type: String,
      enum: {
        values: KANBAN_COLUMNS,
        message: `"{VALUE}" is not a valid kanban_column.`,
      },
      default: 'assigned',
    },

    priority: {
      type: String,
      enum: {
        values: ASSIGNMENT_PRIORITIES,
        message: `"{VALUE}" is not a valid priority.`,
      },
      default: 'normal',
    },

    assigned_department_id: {
      type: Schema.Types.ObjectId,
      ref: 'Department',
      default: null,
    },

    accepted_at: {
      type: Date,
      default: null,
    },

    due_at: {
      type: Date,
      default: null,
    },

    completed_at: {
      type: Date,
      default: null,
    },
  },
  {
    collection: 'complaint_assignments',
    timestamps: true,
    versionKey: false,
    strict: true,
  }
);

// ── Indexes ───────────────────────────────────────────────────────────────────
// History retrieval for a complaint ordered newest first
complaintAssignmentSchema.index({ complaintId: 1, assignedAt: -1 });
// Employee worklist filtered by status & assignment date
complaintAssignmentSchema.index({ assignedTo: 1, status: 1, assignedAt: -1 });
// Manager/dispatcher audit lookups
complaintAssignmentSchema.index({ assignedBy: 1, assignedAt: -1 });

// ── Compatibility Virtuals (DB Architecture v4.0 snake_case aliases) ──────────
complaintAssignmentSchema.virtual('assigned_staff_id')
  .get(function () {
    return this.assignedTo;
  })
  .set(function (value) {
    this.assignedTo = value;
  });

complaintAssignmentSchema.virtual('assigned_by')
  .get(function () {
    return this.assignedBy;
  })
  .set(function (value) {
    this.assignedBy = value;
  });

complaintAssignmentSchema.virtual('assigned_at')
  .get(function () {
    return this.assignedAt;
  })
  .set(function (value) {
    this.assignedAt = value;
  });

complaintAssignmentSchema.virtual('assignment_status')
  .get(function () {
    return this.status;
  })
  .set(function (value) {
    this.status = value;
  });

// ── Role Checking Helpers ─────────────────────────────────────────────────────

/**
 * Checks whether a Role object matches an allowed list of role codes or names.
 */
function matchesAuthorizedRole(roleDoc, allowedCodes, allowedNames) {
  if (!roleDoc || typeof roleDoc !== 'object' || roleDoc.isActive === false) {
    return false;
  }

  if (typeof roleDoc.code === 'string') {
    const code = roleDoc.code.trim().toUpperCase();
    if (allowedCodes.includes(code)) {
      return true;
    }
    // Explicitly reject CITIZEN even if role name were altered
    if (code === 'CITIZEN') {
      return false;
    }
  }

  if (typeof roleDoc.name === 'string') {
    const name = roleDoc.name.trim().toLowerCase();
    return allowedNames.some((allowed) => allowed.toLowerCase() === name);
  }

  return false;
}

/**
 * Resolves a User document along with its Role document safely without circular module loads.
 */
async function resolveUserAndRole(userId, UserModel, RoleModel) {
  let query = UserModel.findById(userId);
  let userDoc;
  if (query && typeof query.populate === 'function') {
    userDoc = await query.populate('role');
  } else {
    userDoc = await query;
  }

  if (!userDoc) {
    return { userDoc: null, roleDoc: null };
  }

  let roleDoc = userDoc.role;
  if (roleDoc && (typeof roleDoc !== 'object' || (!roleDoc.code && !roleDoc.name))) {
    if (mongoose.Types.ObjectId.isValid(roleDoc)) {
      roleDoc = await RoleModel.findById(roleDoc);
    }
  }

  return { userDoc, roleDoc };
}

// ── Reference Validation Method & Pre-Save Middleware ─────────────────────────

/**
 * Validates that `complaintId`, `assignedTo`, and `assignedBy` all reference valid
 * existing documents and satisfy RBAC role requirements.
 *
 * @param {Object} [options]
 * @param {mongoose.Model} [options.complaintModel]
 * @param {mongoose.Model} [options.userModel]
 * @param {mongoose.Model} [options.roleModel]
 */
complaintAssignmentSchema.methods.validateAssignmentReferences = async function (options = {}) {
  const ComplaintModel =
    options.complaintModel ||
    this.$locals.complaintModel ||
    mongoose.models.Complaint ||
    require('./Complaint');
  const UserModel =
    options.userModel ||
    this.$locals.userModel ||
    mongoose.models.User ||
    require('./User');
  const RoleModel =
    options.roleModel ||
    this.$locals.roleModel ||
    mongoose.models.Role ||
    require('./Role');

  // 1. Validate Complaint existence
  const complaintExists = await ComplaintModel.exists({ _id: this.complaintId });
  if (!complaintExists) {
    throw new Error(`Referenced complaint (${this.complaintId}) does not exist.`);
  }

  // 2. Validate Assigned Employee (assignedTo)
  const { userDoc: assignee, roleDoc: assigneeRole } = await resolveUserAndRole(
    this.assignedTo,
    UserModel,
    RoleModel
  );
  if (!assignee) {
    throw new Error(`Assigned employee user (${this.assignedTo}) does not exist.`);
  }
  if (assignee.isActive === false) {
    throw new Error(`Assigned employee user (${this.assignedTo}) is inactive.`);
  }
  if (assignee.employment_status && assignee.employment_status !== 'active') {
    throw new Error(
      `Assigned employee user (${this.assignedTo}) has employment_status "${assignee.employment_status}" and cannot be assigned.`
    );
  }
  if (
    !matchesAuthorizedRole(
      assigneeRole,
      AUTHORIZED_ASSIGNEE_ROLE_CODES,
      AUTHORIZED_ASSIGNEE_ROLE_NAMES
    )
  ) {
    throw new Error(
      `User (${this.assignedTo}) does not have an authorized municipal staff role for complaint assignment.`
    );
  }

  // 3. Validate Manager / Dispatcher (assignedBy)
  const { userDoc: assigner, roleDoc: assignerRole } = await resolveUserAndRole(
    this.assignedBy,
    UserModel,
    RoleModel
  );
  if (!assigner) {
    throw new Error(`Assigning manager/dispatcher user (${this.assignedBy}) does not exist.`);
  }
  if (assigner.isActive === false) {
    throw new Error(`Assigning manager/dispatcher user (${this.assignedBy}) is inactive.`);
  }
  if (assigner.employment_status && assigner.employment_status !== 'active') {
    throw new Error(
      `Assigning manager/dispatcher user (${this.assignedBy}) has employment_status "${assigner.employment_status}".`
    );
  }
  if (
    !matchesAuthorizedRole(
      assignerRole,
      AUTHORIZED_MANAGER_ROLE_CODES,
      AUTHORIZED_MANAGER_ROLE_NAMES
    )
  ) {
    throw new Error(
      `User (${this.assignedBy}) is not authorized as a manager or dispatcher to assign complaints.`
    );
  }
};

/**
 * Async Mongoose 9 pre-save validation hook.
 * Executes automatically when connected to MongoDB or when test models/force flag are supplied.
 */
complaintAssignmentSchema.pre('save', async function () {
  const hasInjectedTestModels = Boolean(
    this.$locals.complaintModel ||
      this.$locals.userModel ||
      this.$locals.roleModel ||
      this.$locals.forceReferenceValidation
  );

  if (this.$locals.skipReferenceValidation) {
    return;
  }

  if (mongoose.connection.readyState !== 1 && !hasInjectedTestModels) {
    return;
  }

  await this.validateAssignmentReferences();
});

// ── Query Helpers ─────────────────────────────────────────────────────────────
complaintAssignmentSchema.query.byComplaint = function (complaintId) {
  return this.where({ complaintId });
};

complaintAssignmentSchema.query.byAssignee = function (userId) {
  return this.where({ assignedTo: userId });
};

complaintAssignmentSchema.query.byAssigner = function (managerId) {
  return this.where({ assignedBy: managerId });
};

complaintAssignmentSchema.query.byStatus = function (status) {
  const normalized = typeof status === 'string' ? status.trim().toLowerCase() : status;
  return this.where({ status: normalized });
};

complaintAssignmentSchema.query.newestFirst = function () {
  return this.sort({ assignedAt: -1, createdAt: -1 });
};

// ── Static Helper Methods ─────────────────────────────────────────────────────

/**
 * Retrieves all assignment history records for a complaint, ordered newest first by default.
 * @param {mongoose.Types.ObjectId|string} complaintId
 * @param {Object} [options]
 * @param {'asc'|'desc'} [options.sort='desc']
 * @param {boolean} [options.populateUsers=false]
 */
complaintAssignmentSchema.statics.getAssignmentHistory = function (complaintId, options = {}) {
  if (!complaintId || !mongoose.Types.ObjectId.isValid(complaintId)) {
    throw new Error('Invalid Complaint ObjectId reference.');
  }

  const sortOrder = options.sort === 'asc' ? 1 : -1;
  let query = this.find({ complaintId }).sort({ assignedAt: sortOrder, createdAt: sortOrder });

  if (options.populateUsers) {
    query = query
      .populate({ path: 'assignedTo', select: SAFE_USER_PROJECTION })
      .populate({ path: 'assignedBy', select: SAFE_USER_PROJECTION });
  }

  return query;
};

/**
 * Alias for retrieving all assignments for a complaint (newest first).
 */
complaintAssignmentSchema.statics.findByComplaint = function (complaintId, options = {}) {
  return this.getAssignmentHistory(complaintId, options);
};

/**
 * Finds all assignments assigned to a specific employee, ordered newest first.
 */
complaintAssignmentSchema.statics.findByAssignee = function (userId, filter = {}) {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    throw new Error('Invalid User ObjectId reference for assignedTo.');
  }
  return this.find({ ...filter, assignedTo: userId }).sort({ assignedAt: -1, createdAt: -1 });
};

/**
 * Finds all assignments created by a specific manager/dispatcher, ordered newest first.
 */
complaintAssignmentSchema.statics.findByAssigner = function (managerId, filter = {}) {
  if (!managerId || !mongoose.Types.ObjectId.isValid(managerId)) {
    throw new Error('Invalid User ObjectId reference for assignedBy.');
  }
  return this.find({ ...filter, assignedBy: managerId }).sort({ assignedAt: -1, createdAt: -1 });
};

/**
 * Filters assignments by status, ordered newest first.
 */
complaintAssignmentSchema.statics.findByStatus = function (status, filter = {}) {
  const normalized = typeof status === 'string' ? status.trim().toLowerCase() : '';
  if (!ASSIGNMENT_STATUSES.includes(normalized)) {
    throw new Error(
      `Invalid assignment status "${status}". Allowed values: ${ASSIGNMENT_STATUSES.join(', ')}.`
    );
  }
  return this.find({ ...filter, status: normalized }).sort({ assignedAt: -1, createdAt: -1 });
};

// ── Foreign Reference Update Validation (TASK-DB-014) ─────────────────────────
const { attachReferenceValidation } = require('../utils/referenceValidator');
attachReferenceValidation(
  complaintAssignmentSchema,
  [
    {
      field: 'complaintId',
      ref: 'Complaint',
      code: 'INVALID_COMPLAINT_REFERENCE',
      label: 'complaint',
      required: true,
    },
    {
      field: 'assignedTo',
      ref: 'User',
      code: 'INVALID_EMPLOYEE_REFERENCE',
      label: 'assigned employee',
      required: true,
    },
    {
      field: 'assignedBy',
      ref: 'User',
      code: 'INVALID_USER_REFERENCE',
      label: 'assigning manager',
      required: true,
    },
  ],
  { attachValidateHook: false, attachUpdateHooks: true }
);

// ── Model Export (Hot-Reload Safe) ────────────────────────────────────────────
const ComplaintAssignment =
  mongoose.models.ComplaintAssignment ||
  mongoose.model('ComplaintAssignment', complaintAssignmentSchema);

ComplaintAssignment.ASSIGNMENT_STATUSES = ASSIGNMENT_STATUSES;
ComplaintAssignment.AUTHORIZED_ASSIGNEE_ROLE_CODES = AUTHORIZED_ASSIGNEE_ROLE_CODES;
ComplaintAssignment.AUTHORIZED_MANAGER_ROLE_CODES = AUTHORIZED_MANAGER_ROLE_CODES;

module.exports = ComplaintAssignment;
