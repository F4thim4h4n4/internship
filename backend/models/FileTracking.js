'use strict';

/**
 * @file backend/models/FileTracking.js
 * @description Mongoose schema and model for the SmartCity `file_tracking` collection.
 *
 * Task: TASK-DB-007 - File Tracking and Progress Steps Schema
 * Module: Database Architecture
 * Dependencies: TASK-DB-004 (Department Schema), TASK-DB-005 (Complaint Schema), TASK-DB-001 (User Schema)
 *
 * Architecture alignment:
 *  - Reference: docs/architecture/database/SmartCity_DB_Architecture_v4.0_AI_Extension_Updated.md (Sections 2, 3, 19)
 *
 * Design & Integrity Principles:
 *  1. Collision-Free Tracking Number: Atomic counter generation (`MUN-FILE-<YYYY>-<NNNNN>`) + unique DB index.
 *  2. Department Validation: Validates `sourceDepartment` != `targetDepartment` and verifies existence in `departments`.
 *  3. Chronological Timeline Sequencing: Enforces non-decreasing timestamps, valid initial/transition states,
 *     required transfer departments on `Forwarded` steps, and consistency between `currentStatus` and latest step.
 *  4. Append-Only History: `addTimelineStep()` appends new progress entries without erasing prior steps.
 *  5. Safe Metadata: Optional structured metadata (`fileTitle`, `fileDescription`, `fileType`, `referenceNumber`, `attachments`)
 *     plus optional `relatedComplaint` linkage (no inline binary/data URI payloads).
 *  6. Strict Mode: `strict: true` prevents unapproved fields from being stored.
 */

const mongoose = require('mongoose');

const { Schema } = mongoose;

const FILE_WORKFLOW_STATUSES = Object.freeze([
  'Created',
  'Submitted',
  'Under Review',
  'Forwarded',
  'Approved',
  'Rejected',
  'Completed',
  'On Hold',
]);

const INITIAL_WORKFLOW_STATUSES = Object.freeze(['Created', 'Submitted']);
const TERMINAL_WORKFLOW_STATUSES = Object.freeze(['Completed', 'Rejected']);
const TRACKING_NUMBER_REGEX = /^[A-Z0-9-]+$/;
const MAX_ATTACHMENT_LENGTH = 500;
const DATA_URI_REGEX = /^data:/i;

let offlineSequenceCounter = 0;

/**
 * Generates a unique sequential tracking number in the format `MUN-FILE-YYYY-NNNNN`.
 * Uses an atomic MongoDB `counters` document when connected to a live database,
 * or a monotonic in-process counter when running offline/unit tests.
 */
async function generateNextTrackingNumber(options = {}) {
  const year = new Date().getUTCFullYear();

  if (typeof options.counterGenerator === 'function') {
    const seq = await options.counterGenerator(year);
    return `MUN-FILE-${year}-${String(seq).padStart(5, '0')}`;
  }

  if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
    const countersCollection = mongoose.connection.db.collection('counters');
    const result = await countersCollection.findOneAndUpdate(
      { _id: `file_tracking_${year}` },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' }
    );
    const doc = result && result.value !== undefined ? result.value : result;
    const seq = doc && typeof doc.seq === 'number' ? doc.seq : 1;
    return `MUN-FILE-${year}-${String(seq).padStart(5, '0')}`;
  }

  offlineSequenceCounter += 1;
  return `MUN-FILE-${year}-${String(offlineSequenceCounter).padStart(5, '0')}`;
}

// ── Timeline Entry Subdocument Schema ─────────────────────────────────────────
const timelineEntrySchema = new Schema(
  {
    department: {
      type: Schema.Types.ObjectId,
      ref: 'Department',
      required: [true, 'Timeline entry department is required.'],
      validate: {
        validator: function (value) {
          return Boolean(value) && mongoose.Types.ObjectId.isValid(value);
        },
        message: 'Timeline department must be a valid Department ObjectId.',
      },
    },

    status: {
      type: String,
      required: [true, 'Timeline entry status is required.'],
      trim: true,
      enum: {
        values: FILE_WORKFLOW_STATUSES,
        message: `"{VALUE}" is not a valid workflow status. Allowed values: ${FILE_WORKFLOW_STATUSES.join(', ')}.`,
      },
    },

    remarks: {
      type: String,
      trim: true,
      maxlength: [1000, 'Timeline remarks must not exceed 1000 characters.'],
      default: '',
    },

    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: undefined,
      validate: {
        validator: function (value) {
          return value === undefined || value === null || mongoose.Types.ObjectId.isValid(value);
        },
        message: 'updatedBy must be a valid User ObjectId reference.',
      },
    },

    timestamp: {
      type: Date,
      required: [true, 'Timeline entry timestamp is required.'],
      default: Date.now,
      validate: {
        validator: function (value) {
          return value instanceof Date && !Number.isNaN(value.getTime());
        },
        message: 'Timeline entry timestamp must be a valid Date.',
      },
    },

    fromDepartment: {
      type: Schema.Types.ObjectId,
      ref: 'Department',
      default: undefined,
      validate: {
        validator: function (value) {
          return value === undefined || value === null || mongoose.Types.ObjectId.isValid(value);
        },
        message: 'fromDepartment must be a valid Department ObjectId.',
      },
    },

    toDepartment: {
      type: Schema.Types.ObjectId,
      ref: 'Department',
      default: undefined,
      validate: {
        validator: function (value) {
          return value === undefined || value === null || mongoose.Types.ObjectId.isValid(value);
        },
        message: 'toDepartment must be a valid Department ObjectId.',
      },
    },
  },
  {
    _id: false,
    strict: true,
  }
);

// ── Metadata Subdocument Schema ───────────────────────────────────────────────
const metadataSchema = new Schema(
  {
    fileTitle: {
      type: String,
      trim: true,
      minlength: [2, 'fileTitle must be at least 2 characters when provided.'],
      maxlength: [200, 'fileTitle must not exceed 200 characters.'],
    },
    fileDescription: {
      type: String,
      trim: true,
      maxlength: [2000, 'fileDescription must not exceed 2000 characters.'],
    },
    fileType: {
      type: String,
      trim: true,
      minlength: [2, 'fileType must be at least 2 characters when provided.'],
      maxlength: [100, 'fileType must not exceed 100 characters.'],
    },
    referenceNumber: {
      type: String,
      trim: true,
      maxlength: [100, 'referenceNumber must not exceed 100 characters.'],
    },
    attachments: {
      type: [String],
      default: undefined,
      set: function (arr) {
        this._invalidMetadataAttachmentError = null;
        if (arr === undefined) {
          return undefined;
        }
        if (!Array.isArray(arr)) {
          this._invalidMetadataAttachmentError = 'metadata.attachments must be an array of URI strings.';
          return [];
        }
        const cleaned = [];
        for (let i = 0; i < arr.length; i += 1) {
          const item = arr[i];
          if (typeof item !== 'string' || !item.trim()) {
            this._invalidMetadataAttachmentError = `metadata.attachments[${i}] must be a non-empty URI/path string.`;
            return [];
          }
          const trimmed = item.trim();
          if (trimmed.length > MAX_ATTACHMENT_LENGTH) {
            this._invalidMetadataAttachmentError = `metadata.attachments[${i}] must not exceed ${MAX_ATTACHMENT_LENGTH} characters.`;
            return [];
          }
          if (DATA_URI_REGEX.test(trimmed)) {
            this._invalidMetadataAttachmentError = `metadata.attachments[${i}] cannot contain inline binary/data URI content.`;
            return [];
          }
          cleaned.push(trimmed);
        }
        return cleaned;
      },
    },
  },
  {
    _id: false,
    strict: true,
  }
);

metadataSchema.pre('validate', function () {
  if (this._invalidMetadataAttachmentError) {
    this.invalidate('attachments', this._invalidMetadataAttachmentError);
  }
});

// ── Main FileTracking Schema ──────────────────────────────────────────────────
const fileTrackingSchema = new Schema(
  {
    trackingNumber: {
      type: String,
      required: [true, 'Tracking number is required.'],
      unique: true,
      trim: true,
      uppercase: true,
      minlength: [5, 'Tracking number must be at least 5 characters.'],
      maxlength: [60, 'Tracking number must not exceed 60 characters.'],
      validate: {
        validator: function (value) {
          return typeof value === 'string' && value.trim().length > 0 && TRACKING_NUMBER_REGEX.test(value);
        },
        message: (props) =>
          `"${props.value}" is not a valid trackingNumber. Use uppercase letters, digits, and hyphens.`,
      },
      set: function (value) {
        if (typeof value === 'string' && value.trim() === '') {
          this._emptyTrackingNumberProvided = true;
          return '';
        }
        this._emptyTrackingNumberProvided = false;
        return typeof value === 'string' ? value.trim().toUpperCase() : value;
      },
    },

    sourceDepartment: {
      type: Schema.Types.ObjectId,
      ref: 'Department',
      required: [true, 'Source department is required.'],
      index: true,
      validate: {
        validator: function (value) {
          return Boolean(value) && mongoose.Types.ObjectId.isValid(value);
        },
        message: 'sourceDepartment must be a valid Department ObjectId reference.',
      },
    },

    targetDepartment: {
      type: Schema.Types.ObjectId,
      ref: 'Department',
      required: [true, 'Target department is required.'],
      index: true,
      validate: {
        validator: function (value) {
          return Boolean(value) && mongoose.Types.ObjectId.isValid(value);
        },
        message: 'targetDepartment must be a valid Department ObjectId reference.',
      },
    },

    transferDate: {
      type: Date,
      required: [true, 'Transfer date is required.'],
      default: Date.now,
      index: true,
      validate: {
        validator: function (value) {
          return value instanceof Date && !Number.isNaN(value.getTime());
        },
        message: 'transferDate must be a valid Date.',
      },
    },

    currentStatus: {
      type: String,
      required: [true, 'Current status is required.'],
      trim: true,
      enum: {
        values: FILE_WORKFLOW_STATUSES,
        message: `"{VALUE}" is not a valid currentStatus. Allowed values: ${FILE_WORKFLOW_STATUSES.join(', ')}.`,
      },
      default: 'Created',
      index: true,
    },

    timeline: {
      type: [timelineEntrySchema],
      default: [],
    },

    metadata: {
      type: metadataSchema,
      default: undefined,
    },

    // Optional cross-reference to Complaint (TASK-DB-005 integration)
    relatedComplaint: {
      type: Schema.Types.ObjectId,
      ref: 'Complaint',
      default: undefined,
      validate: {
        validator: function (value) {
          return value === undefined || value === null || mongoose.Types.ObjectId.isValid(value);
        },
        message: 'relatedComplaint must be a valid Complaint ObjectId reference.',
      },
    },
  },
  {
    collection: 'file_tracking',
    timestamps: true,
    versionKey: false,
    strict: true,
  }
);

// ── Indexes ───────────────────────────────────────────────────────────────────
fileTrackingSchema.index({ targetDepartment: 1, currentStatus: 1, transferDate: -1 });
fileTrackingSchema.index({ sourceDepartment: 1, transferDate: -1 });
fileTrackingSchema.index({ 'timeline.department': 1, 'timeline.timestamp': -1 });
fileTrackingSchema.index({ relatedComplaint: 1 }, { sparse: true });

// ── Pre-Validate Hook: Auto-Generation, Department Rules & Timeline Sequencing ─
fileTrackingSchema.pre('validate', async function () {
  if (this._emptyTrackingNumberProvided) {
    this.invalidate('trackingNumber', 'Tracking number cannot be empty.');
  } else if (!this.trackingNumber && this.isNew) {
    this.trackingNumber = await generateNextTrackingNumber({
      counterGenerator: this.$locals.counterGenerator,
    });
  }

  // Validate sourceDepartment !== targetDepartment
  if (
    this.sourceDepartment &&
    this.targetDepartment &&
    this.sourceDepartment.toString() === this.targetDepartment.toString()
  ) {
    this.invalidate(
      'targetDepartment',
      'targetDepartment cannot be the same as sourceDepartment.'
    );
  }

  // Validate timeline sequencing and consistency with currentStatus
  if (Array.isArray(this.timeline) && this.timeline.length > 0) {
    // Rule 3: First entry must represent a valid initial workflow event
    if (!INITIAL_WORKFLOW_STATUSES.includes(this.timeline[0].status)) {
      this.invalidate(
        'timeline',
        `First timeline entry status must be an initial workflow state (${INITIAL_WORKFLOW_STATUSES.join(' or ')}), received "${this.timeline[0].status}".`
      );
    }

    let previousTime = null;
    for (let i = 0; i < this.timeline.length; i += 1) {
      const entry = this.timeline[i];
      if (!entry) {
        continue;
      }

      // Rule 1 & 2: Chronological timestamps (non-decreasing)
      if (entry.timestamp instanceof Date && !Number.isNaN(entry.timestamp.getTime())) {
        const currentTime = entry.timestamp.getTime();
        if (previousTime !== null && currentTime < previousTime) {
          this.invalidate(
            'timeline',
            `Timeline entry at index ${i} has a timestamp earlier than the previous entry.`
          );
          break;
        }
        previousTime = currentTime;
      }

      // Rule 6: Forwarded transfer events require fromDepartment and toDepartment
      if (entry.status === 'Forwarded') {
        if (!entry.fromDepartment || !entry.toDepartment) {
          this.invalidate(
            'timeline',
            `Timeline entry at index ${i} with status "Forwarded" requires both fromDepartment and toDepartment.`
          );
          break;
        }
        if (entry.fromDepartment.toString() === entry.toDepartment.toString()) {
          this.invalidate(
            'timeline',
            `Timeline entry at index ${i} cannot forward from a department to itself.`
          );
          break;
        }
      }

      // Rule 8: Terminal statuses (Completed/Rejected) cannot transition further
      if (i > 0 && TERMINAL_WORKFLOW_STATUSES.includes(this.timeline[i - 1].status)) {
        this.invalidate(
          'timeline',
          `Invalid workflow transition at index ${i}: cannot add step "${entry.status}" after terminal status "${this.timeline[i - 1].status}".`
        );
        break;
      }
    }

    // Rule 7: currentStatus must match the latest timeline entry's status
    const latestEntry = this.timeline[this.timeline.length - 1];
    if (latestEntry && latestEntry.status && this.currentStatus !== latestEntry.status) {
      this.invalidate(
        'currentStatus',
        `currentStatus ("${this.currentStatus}") must match the latest timeline status ("${latestEntry.status}").`
      );
    }
  }
});

// ── Reference Validation Method & Pre-Save Middleware ─────────────────────────

/**
 * Validates that all referenced Department, User, and Complaint documents exist.
 */
fileTrackingSchema.methods.validateReferences = async function (options = {}) {
  const DepartmentModel =
    options.departmentModel ||
    this.$locals.departmentModel ||
    mongoose.models.Department ||
    require('./Department');
  const UserModel =
    options.userModel ||
    this.$locals.userModel ||
    mongoose.models.User ||
    require('./User');
  const ComplaintModel =
    options.complaintModel ||
    this.$locals.complaintModel ||
    mongoose.models.Complaint ||
    require('./Complaint');

  // Collect all unique department IDs to check
  const deptIds = new Set([
    this.sourceDepartment && this.sourceDepartment.toString(),
    this.targetDepartment && this.targetDepartment.toString(),
  ]);
  const userIds = new Set();

  for (const entry of this.timeline || []) {
    if (entry.department) deptIds.add(entry.department.toString());
    if (entry.fromDepartment) deptIds.add(entry.fromDepartment.toString());
    if (entry.toDepartment) deptIds.add(entry.toDepartment.toString());
    if (entry.updatedBy) userIds.add(entry.updatedBy.toString());
  }

  for (const deptId of deptIds) {
    if (!deptId) continue;
    const exists = await DepartmentModel.exists({ _id: deptId });
    if (!exists) {
      throw new Error(`Referenced department (${deptId}) does not exist.`);
    }
  }

  for (const userId of userIds) {
    const exists = await UserModel.exists({ _id: userId });
    if (!exists) {
      throw new Error(`Referenced user (${userId}) in timeline updatedBy does not exist.`);
    }
  }

  if (this.relatedComplaint) {
    const complaintExists = await ComplaintModel.exists({ _id: this.relatedComplaint });
    if (!complaintExists) {
      throw new Error(`Referenced complaint (${this.relatedComplaint}) does not exist.`);
    }
  }
};

fileTrackingSchema.pre('save', async function () {
  const hasInjectedModels = Boolean(
    this.$locals.departmentModel ||
      this.$locals.userModel ||
      this.$locals.complaintModel ||
      this.$locals.forceReferenceValidation
  );

  if (this.$locals.skipReferenceValidation) {
    return;
  }

  if (mongoose.connection.readyState !== 1 && !hasInjectedModels) {
    return;
  }

  await this.validateReferences();
});

// ── Instance Methods ──────────────────────────────────────────────────────────

/**
 * Appends a new step to `timeline` while preserving all prior steps, updates `currentStatus`
 * (and `transferDate`/`targetDepartment` for Forwarded transfers), and validates/saves.
 *
 * @param {Object} step
 * @param {Object} [options]
 * @returns {Promise<FileTracking>}
 */
fileTrackingSchema.methods.addTimelineStep = async function (step, options = {}) {
  if (!step || typeof step !== 'object') {
    throw new Error('Timeline step object is required.');
  }

  const nextStep = {
    ...step,
    timestamp: step.timestamp ? new Date(step.timestamp) : new Date(),
  };

  this.timeline.push(nextStep);
  this.currentStatus = nextStep.status;

  if (nextStep.status === 'Forwarded' && nextStep.toDepartment) {
    this.targetDepartment = nextStep.toDepartment;
    this.transferDate = nextStep.timestamp;
  }

  if (options.departmentModel) this.$locals.departmentModel = options.departmentModel;
  if (options.userModel) this.$locals.userModel = options.userModel;
  if (options.complaintModel) this.$locals.complaintModel = options.complaintModel;

  return this.save();
};

// ── Static Helper Methods ─────────────────────────────────────────────────────

/**
 * Finds a file tracking record by its tracking number.
 */
fileTrackingSchema.statics.findByTrackingNumber = function (trackingNumber) {
  if (!trackingNumber || typeof trackingNumber !== 'string' || !trackingNumber.trim()) {
    throw new Error('A valid trackingNumber is required.');
  }
  return this.findOne({ trackingNumber: trackingNumber.trim().toUpperCase() });
};

/**
 * Retrieves all files transferred from a particular source department, sorted newest transfer first.
 */
fileTrackingSchema.statics.findBySourceDepartment = function (departmentId, filter = {}) {
  if (!departmentId || !mongoose.Types.ObjectId.isValid(departmentId)) {
    throw new Error('Invalid Department ObjectId reference for sourceDepartment.');
  }
  return this.find({ ...filter, sourceDepartment: departmentId }).sort({ transferDate: -1 });
};

/**
 * Retrieves all files received by a particular target department, sorted newest transfer first.
 */
fileTrackingSchema.statics.findByTargetDepartment = function (departmentId, filter = {}) {
  if (!departmentId || !mongoose.Types.ObjectId.isValid(departmentId)) {
    throw new Error('Invalid Department ObjectId reference for targetDepartment.');
  }
  return this.find({ ...filter, targetDepartment: departmentId }).sort({ transferDate: -1 });
};

/**
 * Filters file tracking records by current workflow status.
 */
fileTrackingSchema.statics.findByCurrentStatus = function (status, filter = {}) {
  if (!FILE_WORKFLOW_STATUSES.includes(status)) {
    throw new Error(
      `Invalid status "${status}". Allowed values: ${FILE_WORKFLOW_STATUSES.join(', ')}.`
    );
  }
  return this.find({ ...filter, currentStatus: status }).sort({ transferDate: -1 });
};

/**
 * Retrieves the complete timeline projection for a file by trackingNumber or _id.
 */
fileTrackingSchema.statics.getTimeline = function (trackingNumberOrId) {
  if (!trackingNumberOrId) {
    throw new Error('trackingNumber or ObjectId is required.');
  }
  const queryFilter = mongoose.Types.ObjectId.isValid(trackingNumberOrId)
    ? { _id: trackingNumberOrId }
    : { trackingNumber: trackingNumberOrId.toString().trim().toUpperCase() };

  return this.findOne(queryFilter).select('trackingNumber currentStatus sourceDepartment targetDepartment transferDate timeline');
};

/**
 * Retrieves files sorted by latest transfer date descending.
 */
fileTrackingSchema.statics.findSortedByLatestTransfer = function (filter = {}) {
  return this.find(filter).sort({ transferDate: -1, createdAt: -1 });
};

// ── Duplicate Key Error Handling (MongoDB E11000) ─────────────────────────────
const handleDuplicateKeyError = (error, doc, next) => {
  if (error.name === 'MongoServerError' && error.code === 11000) {
    const field = Object.keys(error.keyPattern || {})[0] || 'trackingNumber';
    next(new Error(`A file tracking record with that ${field} already exists.`));
  } else {
    next(error);
  }
};

fileTrackingSchema.post('save', handleDuplicateKeyError);
fileTrackingSchema.post('insertMany', handleDuplicateKeyError);
fileTrackingSchema.post('findOneAndUpdate', handleDuplicateKeyError);

// ── Foreign Reference Update Validation (TASK-DB-014) ─────────────────────────
const { attachReferenceValidation } = require('../utils/referenceValidator');
attachReferenceValidation(
  fileTrackingSchema,
  [
    {
      field: 'sourceDepartment',
      ref: 'Department',
      code: 'INVALID_DEPARTMENT_REFERENCE',
      label: 'source department',
      required: true,
    },
    {
      field: 'targetDepartment',
      ref: 'Department',
      code: 'INVALID_DEPARTMENT_REFERENCE',
      label: 'target department',
      required: true,
    },
    {
      field: 'relatedComplaint',
      ref: 'Complaint',
      code: 'INVALID_COMPLAINT_REFERENCE',
      label: 'complaint',
      required: false,
    },
    {
      field: 'timeline.department',
      ref: 'Department',
      code: 'INVALID_DEPARTMENT_REFERENCE',
      label: 'timeline department',
      required: false,
    },
    {
      field: 'timeline.updatedBy',
      ref: 'User',
      code: 'INVALID_EMPLOYEE_REFERENCE',
      label: 'updating employee',
      required: false,
    },
  ],
  { attachValidateHook: false, attachUpdateHooks: true }
);

// ── Model Export (Hot-Reload Safe) ────────────────────────────────────────────
const FileTracking =
  mongoose.models.FileTracking || mongoose.model('FileTracking', fileTrackingSchema);

FileTracking.FILE_WORKFLOW_STATUSES = FILE_WORKFLOW_STATUSES;
FileTracking.INITIAL_WORKFLOW_STATUSES = INITIAL_WORKFLOW_STATUSES;
FileTracking.generateNextTrackingNumber = generateNextTrackingNumber;

module.exports = FileTracking;
