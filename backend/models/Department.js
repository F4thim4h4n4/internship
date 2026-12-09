'use strict';

/**
 * @file backend/models/Department.js
 * @description Mongoose schema and model for the SmartCity `departments` collection.
 *
 * Task: TASK-DB-004 - Department Schema and Employee Mapping
 * Module: Database Architecture
 * Dependency: TASK-DB-001 (User Schema)
 *
 * Architecture alignment:
 *  - Reference: docs/architecture/database/SmartCity_DB_Architecture_v4.0_AI_Extension_Updated.md (Sections 2, 5, 16)
 *  - Security Reference: docs/architecture/security/Security_Access_Control_Architecture_Document.md (Sections 3, 4)
 *
 * Design & Integrity Principles:
 *  1. Unique Identification: Unique `departmentCode` (uppercase) and case-insensitive unique `departmentName` (collation strength: 2).
 *  2. Staff Eligibility: Validates that `departmentLead` and `staffMembers` reference existing, active staff users
 *     (rejecting citizens, inactive users, suspended/retired staff, and nonexistent users).
 *  3. Deduplication: Prevents duplicate user references in `staffMembers`.
 *  4. Inactive Guard: Prevents adding new staff or assigning leads to inactive departments.
 *  5. Safe Query Filtering: Excludes inactive departments by default unless `isActive` or `{ includeInactive: true }` is specified.
 *  6. Bi-directional Sync: Updates both `Department` and `User.department` safely using transactions when supported.
 */

const mongoose = require('mongoose');

const { Schema } = mongoose;

const DEPARTMENT_CODE_REGEX = /^[A-Z][A-Z0-9_]*$/;

// Role codes eligible for municipal department assignment and leadership
const ELIGIBLE_STAFF_ROLE_CODES = Object.freeze([
  'MUNICIPAL_STAFF',
  'DEPARTMENT_OFFICER',
  'ADMIN',
  'ADMINISTRATOR',
  'STAFF',
]);

// Fallback eligible role names if role.code is absent
const ELIGIBLE_STAFF_ROLE_NAMES = Object.freeze([
  'Municipal Staff',
  'Department Officer',
  'Staff',
  'Admin',
  'Administrator',
]);

const SAFE_USER_PROJECTION = '-passwordHash';

const departmentSchema = new Schema(
  {
    departmentName: {
      type: String,
      required: [true, 'Department name is required.'],
      trim: true,
      minlength: [2, 'Department name must be at least 2 characters.'],
      maxlength: [120, 'Department name must not exceed 120 characters.'],
    },

    departmentCode: {
      type: String,
      required: [true, 'Department code is required.'],
      unique: true,
      uppercase: true,
      trim: true,
      minlength: [2, 'Department code must be at least 2 characters.'],
      maxlength: [40, 'Department code must not exceed 40 characters.'],
      validate: {
        validator: function (value) {
          return DEPARTMENT_CODE_REGEX.test(value);
        },
        message: (props) =>
          `"${props.value}" is not a valid departmentCode. Use uppercase letters, digits, and underscores starting with a letter.`,
      },
    },

    description: {
      type: String,
      trim: true,
      maxlength: [500, 'Description must not exceed 500 characters.'],
      default: '',
    },

    departmentLead: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      validate: {
        validator: function (value) {
          return value === null || value === undefined || mongoose.Types.ObjectId.isValid(value);
        },
        message: 'departmentLead must be a valid User ObjectId reference.',
      },
    },

    staffMembers: {
      type: [
        {
          type: Schema.Types.ObjectId,
          ref: 'User',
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
        message: 'staffMembers must contain unique, valid User ObjectId references.',
      },
    },

    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    collection: 'departments',
    timestamps: true,
    versionKey: false,
  }
);

// ── Indexes ───────────────────────────────────────────────────────────────────
// Case-insensitive unique index on departmentName (collation strength 2 ignores case)
departmentSchema.index(
  { departmentName: 1 },
  {
    unique: true,
    collation: { locale: 'en', strength: 2 },
    name: 'idx_department_name_unique_ci',
  }
);
departmentSchema.index({ departmentLead: 1 }, { sparse: true });
departmentSchema.index({ staffMembers: 1 });
departmentSchema.index({ isActive: 1 });
departmentSchema.index({ isActive: 1, departmentCode: 1 });

// ── Track Original Staff Count on Hydration ───────────────────────────────────
departmentSchema.post('init', function () {
  this.$locals.originalStaffCount = Array.isArray(this.staffMembers) ? this.staffMembers.length : 0;
});

// ── Pre-Validate Normalization & Inactive Guard ───────────────────────────────
departmentSchema.pre('validate', function () {
  if (this.departmentName) {
    this.departmentName = this.departmentName.trim();
  }
  if (this.departmentCode) {
    this.departmentCode = this.departmentCode.trim().toUpperCase();
  }
  if (this.description) {
    this.description = this.description.trim();
  }

  // Prevent assigning new staff or lead to an inactive department
  if (this.isActive === false) {
    if (this.isNew && Array.isArray(this.staffMembers) && this.staffMembers.length > 0) {
      this.invalidate('staffMembers', 'Cannot assign staff members to an inactive department.');
    } else if (
      !this.isNew &&
      this.isModified('staffMembers') &&
      Array.isArray(this.staffMembers) &&
      this.staffMembers.length > (this.$locals.originalStaffCount || 0)
    ) {
      this.invalidate('staffMembers', 'Cannot add new staff members to an inactive department.');
    }

    if (this.isModified('departmentLead') && this.departmentLead) {
      this.invalidate('departmentLead', 'Cannot assign a department lead to an inactive department.');
    }
  }
});

// ── Pre-Save Reference Validation (when live MongoDB is connected) ────────────
departmentSchema.pre('save', async function () {
  if (this.$locals.skipReferenceValidation || mongoose.connection.readyState !== 1) {
    return;
  }

  if (this.isModified('departmentLead') && this.departmentLead) {
    await this.constructor.validateEligibleStaffUser(this.departmentLead);
  }

  if (this.isModified('staffMembers') && Array.isArray(this.staffMembers) && this.staffMembers.length > 0) {
    for (const userId of this.staffMembers) {
      await this.constructor.validateEligibleStaffUser(userId);
    }
  }
});

// ── Query Middleware (Active Filtering & Optional Population) ─────────────────
function applyActiveDepartmentFilter() {
  const options = typeof this.getOptions === 'function' ? this.getOptions() : {};
  const filter = typeof this.getFilter === 'function' ? this.getFilter() : {};

  if (options.includeInactive === true) {
    return;
  }

  if (Object.prototype.hasOwnProperty.call(filter, 'isActive')) {
    return;
  }

  this.where({ isActive: true });
}

departmentSchema.pre('find', applyActiveDepartmentFilter);
departmentSchema.pre('findOne', applyActiveDepartmentFilter);
departmentSchema.pre('countDocuments', applyActiveDepartmentFilter);

// ── Helper Functions ──────────────────────────────────────────────────────────

/**
 * Checks whether a Role document represents an eligible municipal staff role.
 * Citizens and non-staff roles are strictly rejected.
 *
 * @param {Object} roleDoc
 * @returns {boolean}
 */
function isRoleEligibleForDepartment(roleDoc) {
  if (!roleDoc || typeof roleDoc !== 'object' || roleDoc.isActive === false) {
    return false;
  }

  if (typeof roleDoc.code === 'string') {
    const normalizedCode = roleDoc.code.trim().toUpperCase();
    if (ELIGIBLE_STAFF_ROLE_CODES.includes(normalizedCode)) {
      return true;
    }
    if (normalizedCode === 'CITIZEN') {
      return false;
    }
  }

  if (typeof roleDoc.name === 'string') {
    const normalizedName = roleDoc.name.trim().toLowerCase();
    return ELIGIBLE_STAFF_ROLE_NAMES.some((n) => n.toLowerCase() === normalizedName);
  }

  return false;
}

/**
 * Runs a multi-document update inside a MongoDB transaction when supported,
 * falling back cleanly when running against a standalone instance or unit-test mocks.
 *
 * @param {Function} workFn - async (session) => result
 * @param {Object} [options]
 * @returns {Promise<*>}
 */
async function runWithOptionalTransaction(workFn, options = {}) {
  if (options.session) {
    return workFn(options.session);
  }

  if (mongoose.connection.readyState !== 1 || typeof mongoose.startSession !== 'function') {
    return workFn(null);
  }

  let session = null;
  try {
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      result = await workFn(session);
    });
    return result;
  } catch (err) {
    // Fallback if MongoDB deployment is a standalone server without replica-set transaction support
    if (
      err &&
      (err.code === 20 ||
        /Transaction numbers are only allowed on a replica set/i.test(err.message || '') ||
        /not supported/i.test(err.message || ''))
    ) {
      return workFn(null);
    }
    throw err;
  } finally {
    if (session) {
      await session.endSession();
    }
  }
}

// ── Static Helper Methods ─────────────────────────────────────────────────────

/**
 * Validates that `userId` exists in `users`, is active, and holds an eligible staff role.
 *
 * @param {mongoose.Types.ObjectId|string} userId
 * @param {Object} [options]
 * @param {mongoose.Model} [options.userModel]
 * @param {mongoose.Model} [options.roleModel]
 * @param {Object} [options.session]
 * @returns {Promise<Object>} Validated user document
 */
departmentSchema.statics.validateEligibleStaffUser = async function (userId, options = {}) {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    throw new Error('Invalid User ObjectId reference.');
  }

  const UserModel = options.userModel || mongoose.models.User || require('./User');
  const RoleModel = options.roleModel || mongoose.models.Role || require('./Role');

  let query = UserModel.findById(userId);
  if (options.session && query && typeof query.session === 'function') {
    query = query.session(options.session);
  }

  let userDoc;
  if (query && typeof query.populate === 'function') {
    userDoc = await query.populate('role');
  } else {
    userDoc = await query;
  }

  if (!userDoc) {
    throw new Error(`Referenced user (${userId}) does not exist.`);
  }

  if (userDoc.isActive === false) {
    throw new Error(`User (${userId}) is inactive and cannot be assigned to a department.`);
  }

  if (userDoc.employment_status && userDoc.employment_status !== 'active') {
    throw new Error(
      `User (${userId}) has employment_status "${userDoc.employment_status}" and cannot be assigned to a department.`
    );
  }

  let roleDoc = userDoc.role;
  if (roleDoc && (typeof roleDoc !== 'object' || (!roleDoc.code && !roleDoc.name))) {
    if (mongoose.Types.ObjectId.isValid(roleDoc)) {
      roleDoc = await RoleModel.findById(roleDoc);
    }
  }

  if (!isRoleEligibleForDepartment(roleDoc)) {
    throw new Error(
      `User (${userId}) is not an eligible municipal staff member (citizens and inactive/non-staff roles cannot be assigned).`
    );
  }

  return userDoc;
};

/**
 * Retrieves all active departments.
 */
departmentSchema.statics.findActiveDepartments = function (filter = {}, options = {}) {
  return this.find({ ...filter, isActive: true }, null, options).sort({ departmentName: 1 });
};

/**
 * Retrieves a department by its normalized departmentCode.
 */
departmentSchema.statics.findByDepartmentCode = function (code, options = {}) {
  if (!code || typeof code !== 'string') {
    return null;
  }
  const normalizedCode = code.trim().toUpperCase();
  return this.findOne({ departmentCode: normalizedCode }, null, options);
};

/**
 * Retrieves a department by ID populated with assigned staffMembers (excluding passwordHash).
 */
departmentSchema.statics.findDepartmentWithStaff = function (departmentId, options = {}) {
  return this.findById(departmentId, null, options).populate({
    path: 'staffMembers',
    select: SAFE_USER_PROJECTION,
  });
};

/**
 * Retrieves a department by ID populated with its departmentLead (excluding passwordHash).
 */
departmentSchema.statics.findDepartmentWithLead = function (departmentId, options = {}) {
  return this.findById(departmentId, null, options).populate({
    path: 'departmentLead',
    select: SAFE_USER_PROJECTION,
  });
};

/**
 * Finds active (or specified) departments associated with a given staff userId
 * either as a member of `staffMembers` or as `departmentLead`.
 */
departmentSchema.statics.findDepartmentsByStaff = function (userId, options = {}) {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    throw new Error('Invalid User ObjectId reference.');
  }
  return this.find(
    {
      $or: [{ staffMembers: userId }, { departmentLead: userId }],
    },
    null,
    options
  );
};

// ── Instance Helper Methods ───────────────────────────────────────────────────

/**
 * Adds an eligible staff user to this department and syncs `user.department`.
 * Rejects inactive departments, ineligible users, and duplicate staff assignments.
 */
departmentSchema.methods.addStaff = async function (userId, options = {}) {
  if (this.isActive === false) {
    throw new Error('Cannot add staff members to an inactive department.');
  }

  const userDoc = await this.constructor.validateEligibleStaffUser(userId, options);
  const targetIdStr = userDoc._id.toString();

  const alreadyAssigned = (this.staffMembers || []).some(
    (id) => id && id.toString() === targetIdStr
  );
  if (alreadyAssigned) {
    throw new Error(`Staff member (${targetIdStr}) is already assigned to this department.`);
  }

  const UserModel = options.userModel || mongoose.models.User || require('./User');

  return runWithOptionalTransaction(async (session) => {
    this.staffMembers.push(userDoc._id);
    this.$locals.skipReferenceValidation = true;
    try {
      await this.save(session ? { session } : undefined);
    } finally {
      this.$locals.skipReferenceValidation = false;
    }

    await UserModel.updateOne(
      { _id: userDoc._id },
      { $set: { department: this._id } },
      session ? { session } : undefined
    );

    return this;
  }, options);
};

/**
 * Removes a staff member from this department and clears `user.department` if linked here.
 */
departmentSchema.methods.removeStaff = async function (userId, options = {}) {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    throw new Error('Invalid User ObjectId reference.');
  }

  const targetIdStr = userId.toString();
  const initialCount = (this.staffMembers || []).length;
  this.staffMembers = (this.staffMembers || []).filter(
    (id) => id && id.toString() !== targetIdStr
  );

  if (this.staffMembers.length === initialCount) {
    throw new Error(`User (${targetIdStr}) is not currently assigned to this department.`);
  }

  if (
    options.clearLeadIfRemoved &&
    this.departmentLead &&
    this.departmentLead.toString() === targetIdStr
  ) {
    this.departmentLead = null;
  }

  const UserModel = options.userModel || mongoose.models.User || require('./User');

  return runWithOptionalTransaction(async (session) => {
    this.$locals.skipReferenceValidation = true;
    try {
      await this.save(session ? { session } : undefined);
    } finally {
      this.$locals.skipReferenceValidation = false;
    }

    await UserModel.updateOne(
      { _id: userId, department: this._id },
      { $set: { department: null } },
      session ? { session } : undefined
    );

    return this;
  }, options);
};

/**
 * Assigns an eligible active staff member as `departmentLead`, ensuring they are
 * also linked in `staffMembers` and `user.department`.
 */
departmentSchema.methods.assignDepartmentLead = async function (userId, options = {}) {
  if (this.isActive === false) {
    throw new Error('Cannot assign a department lead to an inactive department.');
  }

  const userDoc = await this.constructor.validateEligibleStaffUser(userId, options);
  const targetIdStr = userDoc._id.toString();
  const UserModel = options.userModel || mongoose.models.User || require('./User');

  return runWithOptionalTransaction(async (session) => {
    this.departmentLead = userDoc._id;

    const alreadyInStaff = (this.staffMembers || []).some(
      (id) => id && id.toString() === targetIdStr
    );
    if (!alreadyInStaff && options.includeInStaff !== false) {
      this.staffMembers.push(userDoc._id);
    }

    this.$locals.skipReferenceValidation = true;
    try {
      await this.save(session ? { session } : undefined);
    } finally {
      this.$locals.skipReferenceValidation = false;
    }

    await UserModel.updateOne(
      { _id: userDoc._id },
      { $set: { department: this._id } },
      session ? { session } : undefined
    );

    return this;
  }, options);
};

// ── Duplicate Key Error Handling (MongoDB E11000) ─────────────────────────────
const handleDuplicateKeyError = (error, doc, next) => {
  if (error.name === 'MongoServerError' && error.code === 11000) {
    const field = Object.keys(error.keyPattern || {})[0] || 'department';
    next(new Error(`A department with that ${field} already exists.`));
  } else {
    next(error);
  }
};

departmentSchema.post('save', handleDuplicateKeyError);
departmentSchema.post('insertMany', handleDuplicateKeyError);
departmentSchema.post('findOneAndUpdate', handleDuplicateKeyError);
departmentSchema.post('updateOne', handleDuplicateKeyError);

// ── Foreign Reference Update Validation (TASK-DB-014) ─────────────────────────
const { attachReferenceValidation } = require('../utils/referenceValidator');
attachReferenceValidation(
  departmentSchema,
  [
    {
      field: 'departmentLead',
      ref: 'User',
      code: 'INVALID_EMPLOYEE_REFERENCE',
      label: 'department lead',
      required: false,
    },
    {
      field: 'staffMembers',
      ref: 'User',
      code: 'INVALID_EMPLOYEE_REFERENCE',
      label: 'staff member',
      required: false,
    },
  ],
  { attachValidateHook: false, attachUpdateHooks: true }
);

// ── Model Export (Hot-Reload Safe) ────────────────────────────────────────────
const Department = mongoose.models.Department || mongoose.model('Department', departmentSchema);

Department.ELIGIBLE_STAFF_ROLE_CODES = ELIGIBLE_STAFF_ROLE_CODES;
Department.isRoleEligibleForDepartment = isRoleEligibleForDepartment;

module.exports = Department;

