'use strict';

/**
 * @file backend/models/Attendance.js
 * @description Mongoose schema and model for the SmartCity `attendance` collection.
 *
 * Task: TASK-DB-009 - Staff Attendance Mongoose Schema
 * Module: Database Architecture
 * Dependency: TASK-DB-001 (User Schema)
 *
 * Architecture alignment:
 *  - Reference: docs/architecture/database/SmartCity_DB_Architecture_v4.0_AI_Extension_Updated.md (Sections 2, 4, 5, 9, 21)
 *  - Security Reference: docs/architecture/security/Security_Access_Control_Architecture_Document.md (Sections 4, 7, 8)
 *
 * Design & Privacy Principles:
 *  1. Official Verification Enum: Uses `['face', 'manual', 'device_card', 'supervisor_override']`
 *     defined in DB Architecture v4.0 (`attendance.verification_method`). Rejects `'GPS'` alone.
 *  2. Biometric Consent Gate: `biometricConsent` defaults to `false`; `'face'` verification is rejected
 *     unless `biometricConsent === true`.
 *  3. Authorized Manual Workflow: `'manual'` and `'supervisor_override'` require an authorized supervisor
 *     (`verificationDetails.verifiedBy !== employeeId`) and non-empty remarks/fallback reason.
 *  4. No Raw Biometrics: Stores metadata/reference IDs only—never raw facial images, templates, or embeddings.
 *  5. UTC Consistency & Clock-Skew Protection: Normalizes `attendanceDate` to UTC midnight and rejects
 *     future `punchIn` timestamps beyond 5 minutes of clock skew.
 *  6. Duplicate Prevention: Enforces partial unique index on `{ employeeId: 1 }` where `punchOut: null`
 *     plus compound shift-aware unique index `{ employeeId: 1, attendanceDate: 1, shift_id: 1 }`.
 *  7. Strict Mode: `strict: true` prevents unapproved fields from being stored.
 */

const mongoose = require('mongoose');
const {
  geoJsonPointSchema,
  normalizeGeoLocationInput,
  buildNearSphereFilter,
} = require('../utils/geoLocation');

const { Schema } = mongoose;

// Official verification methods from SmartCity_DB_Architecture_v4.0_AI_Extension_Updated.md (Section 4: attendance)
const VERIFICATION_TYPES = Object.freeze([
  'face',
  'manual',
  'device_card',
  'supervisor_override',
]);

const LIVENESS_RESULTS = Object.freeze(['passed', 'failed', 'not_required', 'manual_override']);
const CONFIDENCE_DECISIONS = Object.freeze([
  'high_confidence',
  'low_confidence',
  'rejected',
  'manual_required',
]);
const REVIEW_STATUSES = Object.freeze(['pending', 'approved', 'rejected', 'escalated']);

// 5-minute clock-skew tolerance for punchIn timestamps
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

// Staff roles eligible to log attendance (citizens rejected)
const ELIGIBLE_STAFF_ROLE_CODES = Object.freeze([
  'MUNICIPAL_STAFF',
  'DEPARTMENT_OFFICER',
  'ADMIN',
  'ADMINISTRATOR',
  'STAFF',
]);

const ELIGIBLE_STAFF_ROLE_NAMES = Object.freeze([
  'Municipal Staff',
  'Department Officer',
  'Staff',
  'Admin',
  'Administrator',
]);

// Supervisor/manager roles authorized to verify manual attendance or overrides
const AUTHORIZED_VERIFIER_ROLE_CODES = Object.freeze([
  'DEPARTMENT_OFFICER',
  'ADMIN',
  'ADMINISTRATOR',
  'SUPER_ADMIN',
]);

const AUTHORIZED_VERIFIER_ROLE_NAMES = Object.freeze([
  'Department Officer',
  'Admin',
  'Administrator',
  'Super Admin',
]);

/**
 * Normalizes a Date into UTC midnight (00:00:00.000Z) to prevent timezone-related duplicates.
 * @param {Date} date
 * @returns {Date}
 */
function normalizeToUtcMidnight(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

const verificationDetailsSchema = new Schema(
  {
    verifiedAt: {
      type: Date,
      default: undefined,
      validate: {
        validator: function (value) {
          return value === undefined || value === null || (value instanceof Date && !Number.isNaN(value.getTime()));
        },
        message: 'verifiedAt must be a valid Date.',
      },
    },
    verifiedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: undefined,
      validate: {
        validator: function (value) {
          return value === undefined || value === null || mongoose.Types.ObjectId.isValid(value);
        },
        message: 'verifiedBy must be a valid User ObjectId reference.',
      },
    },
    remarks: {
      type: String,
      trim: true,
      maxlength: [500, 'Verification remarks must not exceed 500 characters.'],
      default: '',
    },
    confidenceScore: {
      type: Number,
      min: [0, 'confidenceScore must be between 0 and 1.'],
      max: [1, 'confidenceScore must be between 0 and 1.'],
      default: undefined,
      validate: {
        validator: function (value) {
          return (
            value === undefined ||
            value === null ||
            (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1)
          );
        },
        message: 'confidenceScore must be a finite number between 0 and 1.',
      },
    },
    // Traceability metadata aligned with DB Architecture v4.0 (no raw images/embeddings)
    faceMatchScore: {
      type: Number,
      min: 0,
      max: 1,
      default: undefined,
    },
    livenessScore: {
      type: Number,
      min: 0,
      max: 1,
      default: undefined,
    },
    livenessResult: {
      type: String,
      enum: LIVENESS_RESULTS,
      default: undefined,
    },
    confidenceDecision: {
      type: String,
      enum: CONFIDENCE_DECISIONS,
      default: undefined,
    },
    templateId: {
      type: Schema.Types.ObjectId,
      ref: 'FaceTemplate',
      default: undefined,
    },
    consentId: {
      type: Schema.Types.ObjectId,
      ref: 'BiometricConsent',
      default: undefined,
    },
    manualFallbackUsed: {
      type: Boolean,
      default: undefined,
    },
    fallbackReason: {
      type: String,
      trim: true,
      maxlength: 300,
      default: undefined,
    },
    reviewStatus: {
      type: String,
      enum: REVIEW_STATUSES,
      default: undefined,
    },
  },
  {
    _id: false,
    strict: true,
  }
);

const attendanceSchema = new Schema(
  {
    employeeId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Employee reference (employeeId) is required.'],
      index: true,
      validate: {
        validator: function (value) {
          return Boolean(value) && mongoose.Types.ObjectId.isValid(value);
        },
        message: 'employeeId must be a valid User ObjectId reference.',
      },
    },

    punchIn: {
      type: Date,
      required: [true, 'Punch-in timestamp (punchIn) is required.'],
      default: Date.now,
      validate: {
        validator: function (value) {
          if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
            return false;
          }
          // Prevent future punchIn beyond permitted clock-skew tolerance
          return value.getTime() <= Date.now() + MAX_CLOCK_SKEW_MS;
        },
        message: 'punchIn must be a valid Date and cannot be in the future beyond clock-skew tolerance.',
      },
    },

    punchOut: {
      type: Date,
      default: null,
      validate: {
        validator: function (value) {
          if (value === null || value === undefined) {
            return true;
          }
          if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
            return false;
          }
          if (this.punchIn instanceof Date && !Number.isNaN(this.punchIn.getTime())) {
            return value.getTime() > this.punchIn.getTime();
          }
          return true;
        },
        message: 'punchOut must be a valid Date strictly after punchIn.',
      },
    },

    attendanceDate: {
      type: Date,
      index: true,
      validate: {
        validator: function (value) {
          return value instanceof Date && !Number.isNaN(value.getTime());
        },
        message: 'attendanceDate must be a valid Date.',
      },
    },

    location: {
      type: geoJsonPointSchema,
      default: undefined,
      set: function (value) {
        const normalized = normalizeGeoLocationInput(value);
        this._invalidLocationError = normalized.error;
        return normalized.value;
      },
    },

    verificationType: {
      type: String,
      required: [true, 'Verification type (verificationType) is required.'],
      trim: true,
      lowercase: true,
      enum: {
        values: VERIFICATION_TYPES,
        message: `"{VALUE}" is not a valid verificationType. Official architecture values: ${VERIFICATION_TYPES.join(', ')}.`,
      },
      index: true,
    },

    biometricConsent: {
      type: Boolean,
      required: [true, 'Biometric consent flag is required.'],
      default: false,
    },

    verificationDetails: {
      type: verificationDetailsSchema,
      default: undefined,
    },

    // Optional shift/device fields aligned with DB Architecture v4.0 (Section 4: attendance)
    shift_id: {
      type: Schema.Types.ObjectId,
      default: null,
    },

    device_id: {
      type: Schema.Types.ObjectId,
      default: undefined,
    },

    location_verified: {
      type: Boolean,
      default: undefined,
    },

    late_flag: {
      type: Boolean,
      default: false,
    },
  },
  {
    collection: 'attendance',
    timestamps: true,
    versionKey: false,
    strict: true,
  }
);

// ── Indexes ───────────────────────────────────────────────────────────────────
// 1. Prevent simultaneous active attendance sessions (punchOut === null) per employee
attendanceSchema.index(
  { employeeId: 1 },
  {
    unique: true,
    partialFilterExpression: { punchOut: null },
    name: 'idx_unique_active_attendance_session',
  }
);

// 2. Shift-aware daily uniqueness (single record per employee + UTC date + shift)
attendanceSchema.index(
  { employeeId: 1, attendanceDate: 1, shift_id: 1 },
  {
    unique: true,
    name: 'idx_unique_employee_daily_shift_attendance',
  }
);

// 3. Employee attendance history sorted by punchIn
attendanceSchema.index({ employeeId: 1, punchIn: -1 });
// 4. Daily attendance queries by verification method
attendanceSchema.index({ verificationType: 1, attendanceDate: -1 });
// 5. Geospatial index on optional GPS coordinates (sparse skips non-GPS/manual entries)
attendanceSchema.index({ location: '2dsphere' }, { sparse: true });

// ── Compatibility Virtuals (DB Architecture v4.0 snake_case aliases) ──────────
attendanceSchema.virtual('verification_method')
  .get(function () {
    return this.verificationType;
  })
  .set(function (value) {
    this.verificationType = value;
  });

// ── Pre-Validate Hook: UTC Date Normalization & Verification Rules ────────────
attendanceSchema.pre('validate', function () {
  if (this._invalidLocationError) {
    this.invalidate('location', this._invalidLocationError);
  }

  // Derive or normalize attendanceDate to UTC midnight (00:00:00.000Z)
  if (!this.attendanceDate && this.punchIn instanceof Date && !Number.isNaN(this.punchIn.getTime())) {
    this.attendanceDate = normalizeToUtcMidnight(this.punchIn);
  } else if (
    this.attendanceDate instanceof Date &&
    !Number.isNaN(this.attendanceDate.getTime())
  ) {
    this.attendanceDate = normalizeToUtcMidnight(this.attendanceDate);
  }

  // Biometric consent required for face verification
  if (this.verificationType === 'face' && this.biometricConsent !== true) {
    this.invalidate(
      'biometricConsent',
      'Explicit biometric consent (biometricConsent: true) is required for face verification.'
    );
  }

  // Authorized workflow required for manual or supervisor_override verification
  if (this.verificationType === 'manual' || this.verificationType === 'supervisor_override') {
    const details = this.verificationDetails;
    const hasRemarks = Boolean(
      details &&
        ((typeof details.remarks === 'string' && details.remarks.trim().length > 0) ||
          (typeof details.fallbackReason === 'string' && details.fallbackReason.trim().length > 0))
    );

    if (!details || !details.verifiedBy) {
      this.invalidate(
        'verificationDetails',
        `Manual/override attendance (${this.verificationType}) requires verificationDetails.verifiedBy (authorized supervisor).`
      );
    } else if (
      this.employeeId &&
      details.verifiedBy.toString() === this.employeeId.toString()
    ) {
      this.invalidate(
        'verificationDetails',
        'Employees cannot self-verify manual or supervisor override attendance.'
      );
    } else if (!hasRemarks) {
      this.invalidate(
        'verificationDetails',
        `Manual/override attendance (${this.verificationType}) requires non-empty remarks or fallbackReason.`
      );
    }
  }
});

// ── Role & Reference Validation Helpers ───────────────────────────────────────

function matchesRole(roleDoc, allowedCodes, allowedNames) {
  if (!roleDoc || typeof roleDoc !== 'object' || roleDoc.isActive === false) {
    return false;
  }
  if (typeof roleDoc.code === 'string') {
    const code = roleDoc.code.trim().toUpperCase();
    if (allowedCodes.includes(code)) {
      return true;
    }
    if (code === 'CITIZEN') {
      return false;
    }
  }
  if (typeof roleDoc.name === 'string') {
    const name = roleDoc.name.trim().toLowerCase();
    return allowedNames.some((n) => n.toLowerCase() === name);
  }
  return false;
}

async function resolveUserAndRole(userId, UserModel, RoleModel) {
  const query = UserModel.findById(userId);
  const userDoc =
    query && typeof query.populate === 'function' ? await query.populate('role') : await query;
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

/**
 * Validates employee existence & staff role, verifier authorization (for manual/override),
 * and checks for duplicate active attendance sessions.
 */
attendanceSchema.methods.validateAttendanceReferences = async function (options = {}) {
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
  const AttendanceModel =
    options.attendanceModel ||
    this.$locals.attendanceModel ||
    this.constructor;

  // 1. Validate employee user exists, is active, and holds an eligible staff role
  const { userDoc: employee, roleDoc: empRole } = await resolveUserAndRole(
    this.employeeId,
    UserModel,
    RoleModel
  );
  if (!employee) {
    throw new Error(`Referenced employee user (${this.employeeId}) does not exist.`);
  }
  if (employee.isActive === false) {
    throw new Error(`Employee user (${this.employeeId}) is inactive.`);
  }
  if (employee.employment_status && employee.employment_status !== 'active') {
    throw new Error(
      `Employee user (${this.employeeId}) has employment_status "${employee.employment_status}".`
    );
  }
  if (!matchesRole(empRole, ELIGIBLE_STAFF_ROLE_CODES, ELIGIBLE_STAFF_ROLE_NAMES)) {
    throw new Error(
      `User (${this.employeeId}) is not an authorized municipal staff member (citizens cannot log staff attendance).`
    );
  }

  // 2. Validate supervisor/verifier when manual or supervisor_override verification is used
  if (
    (this.verificationType === 'manual' || this.verificationType === 'supervisor_override') &&
    this.verificationDetails &&
    this.verificationDetails.verifiedBy
  ) {
    const { userDoc: verifier, roleDoc: verifierRole } = await resolveUserAndRole(
      this.verificationDetails.verifiedBy,
      UserModel,
      RoleModel
    );
    if (!verifier) {
      throw new Error(
        `Referenced verifier user (${this.verificationDetails.verifiedBy}) does not exist.`
      );
    }
    if (verifier.isActive === false) {
      throw new Error(`Verifier user (${this.verificationDetails.verifiedBy}) is inactive.`);
    }
    if (!matchesRole(verifierRole, AUTHORIZED_VERIFIER_ROLE_CODES, AUTHORIZED_VERIFIER_ROLE_NAMES)) {
      throw new Error(
        `User (${this.verificationDetails.verifiedBy}) is not authorized to approve manual attendance.`
      );
    }
  }

  // 3. Prevent duplicate active sessions (punchOut === null)
  if (this.punchOut === null || this.punchOut === undefined) {
    const activeConflict = await AttendanceModel.exists({
      employeeId: this.employeeId,
      punchOut: null,
      _id: { $ne: this._id },
    });
    if (activeConflict) {
      throw new Error(
        `Employee (${this.employeeId}) already has an active attendance session without punchOut.`
      );
    }
  }
};

attendanceSchema.pre('save', async function () {
  const hasInjectedModels = Boolean(
    this.$locals.userModel ||
      this.$locals.roleModel ||
      this.$locals.attendanceModel ||
      this.$locals.forceReferenceValidation
  );

  if (this.$locals.skipReferenceValidation) {
    return;
  }

  if (mongoose.connection.readyState !== 1 && !hasInjectedModels) {
    return;
  }

  await this.validateAttendanceReferences();
});

// ── Instance Methods ──────────────────────────────────────────────────────────

/**
 * Records punch-out on an existing active attendance session while preserving punch-in data.
 * @param {Date} [punchOutTime]
 * @returns {Promise<Attendance>}
 */
attendanceSchema.methods.punchOutSession = async function (punchOutTime = new Date()) {
  if (this.punchOut !== null && this.punchOut !== undefined) {
    throw new Error('Attendance session has already been punched out.');
  }
  this.punchOut = punchOutTime;
  return this.save();
};

// ── Static Query & Workflow Helpers ───────────────────────────────────────────

/**
 * Retrieves all attendance records for a specific employee, sorted by punchIn descending.
 */
attendanceSchema.statics.findByEmployee = function (employeeId, filter = {}) {
  if (!employeeId || !mongoose.Types.ObjectId.isValid(employeeId)) {
    throw new Error('Invalid User ObjectId reference for employeeId.');
  }
  return this.find({ ...filter, employeeId }).sort({ punchIn: -1 });
};

/**
 * Retrieves attendance records for a specific calendar date (normalized to UTC midnight).
 */
attendanceSchema.statics.findByDate = function (dateInput, filter = {}) {
  const parsed = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('Invalid date provided to findByDate.');
  }
  const utcDate = normalizeToUtcMidnight(parsed);
  return this.find({ ...filter, attendanceDate: utcDate }).sort({ punchIn: -1 });
};

/**
 * Finds an employee's currently active attendance session (punchOut === null).
 */
attendanceSchema.statics.findActiveSession = function (employeeId) {
  if (!employeeId || !mongoose.Types.ObjectId.isValid(employeeId)) {
    throw new Error('Invalid User ObjectId reference for employeeId.');
  }
  return this.findOne({ employeeId, punchOut: null });
};

/**
 * Retrieves all employees who currently have an open session (have not punched out).
 */
attendanceSchema.statics.findEmployeesNotPunchedOut = function (filter = {}) {
  return this.find({ ...filter, punchOut: null }).sort({ punchIn: -1 });
};

/**
 * Filters attendance records by verification type, sorted by punchIn descending.
 */
attendanceSchema.statics.findByVerificationType = function (verificationType, filter = {}) {
  const normalized =
    typeof verificationType === 'string' ? verificationType.trim().toLowerCase() : '';
  if (!VERIFICATION_TYPES.includes(normalized)) {
    throw new Error(
      `Invalid verificationType "${verificationType}". Allowed values: ${VERIFICATION_TYPES.join(', ')}.`
    );
  }
  return this.find({ ...filter, verificationType: normalized }).sort({ punchIn: -1 });
};

/**
 * Retrieves attendance history sorted by punchIn timestamp.
 */
attendanceSchema.statics.getHistorySortedByPunchIn = function (filter = {}, sortOrder = 'desc') {
  const dir = sortOrder === 'asc' ? 1 : -1;
  return this.find(filter).sort({ punchIn: dir });
};

/**
 * Finds GPS-verified attendance logs near [longitude, latitude] using 2dsphere index.
 */
attendanceSchema.statics.findNear = function (
  longitude,
  latitude,
  maxDistanceMeters = 500,
  filter = {}
) {
  return this.find(buildNearSphereFilter(longitude, latitude, maxDistanceMeters, filter));
};

// ── Duplicate Key Error Handling (MongoDB E11000) ─────────────────────────────
const handleDuplicateKeyError = (error, doc, next) => {
  if (error.name === 'MongoServerError' && error.code === 11000) {
    if (error.message && error.message.includes('idx_unique_active_attendance_session')) {
      next(new Error('Employee already has an active attendance session without punchOut.'));
    } else {
      next(new Error('Duplicate attendance record for this employee, date, and shift.'));
    }
  } else {
    next(error);
  }
};

attendanceSchema.post('save', handleDuplicateKeyError);
attendanceSchema.post('insertMany', handleDuplicateKeyError);
attendanceSchema.post('findOneAndUpdate', handleDuplicateKeyError);

// Enforce Mongoose query update validation (`runValidators: true`) by default (TASK-DB-015)
attendanceSchema.pre(['findOneAndUpdate', 'updateOne', 'updateMany'], function enableUpdateValidators() {
  if (this.getOptions().runValidators === undefined) {
    this.setOptions({ runValidators: true });
  }
});

// ── Foreign Reference Update Validation (TASK-DB-014) ─────────────────────────
const { attachReferenceValidation } = require('../utils/referenceValidator');
attachReferenceValidation(
  attendanceSchema,
  [
    {
      field: 'employeeId',
      ref: 'User',
      code: 'INVALID_EMPLOYEE_REFERENCE',
      label: 'employee',
      required: true,
    },
    {
      field: 'verificationDetails.verifiedBy',
      ref: 'User',
      code: 'INVALID_EMPLOYEE_REFERENCE',
      label: 'verifying supervisor',
      required: false,
    },
  ],
  { attachValidateHook: false, attachUpdateHooks: true }
);

// ── Model Export (Hot-Reload Safe) ────────────────────────────────────────────
const Attendance = mongoose.models.Attendance || mongoose.model('Attendance', attendanceSchema);

Attendance.VERIFICATION_TYPES = VERIFICATION_TYPES;
Attendance.MAX_CLOCK_SKEW_MS = MAX_CLOCK_SKEW_MS;
Attendance.normalizeToUtcMidnight = normalizeToUtcMidnight;

module.exports = Attendance;
