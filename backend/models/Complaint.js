'use strict';

/**
 * @file backend/models/Complaint.js
 * @description Mongoose schema and model for the SmartCity `complaints` collection.
 *
 * Task: TASK-DB-005 - Develop Complaint Mongoose Schema
 * Module: Database Architecture
 * Dependency: TASK-DB-001 (User Schema)
 *
 * Architecture alignment:
 *  - Reference: docs/architecture/database/SmartCity_DB_Architecture_v4.0_AI_Extension_Updated.md (Sections 2, 4, 5, 17)
 *  - Security Reference: docs/architecture/security/Security_Access_Control_Architecture_Document.md (Sections 3, 4, 7)
 *
 * Design & Integrity Principles:
 *  1. Strict Mode: `strict: true` prevents unexpected/unapproved fields from being persisted.
 *  2. Input Validation: Trims strings, rejects empty/whitespace values, enforces length and enum constraints.
 *  3. Geolocation Safety: Optional `location` subdocument validates finite latitude (-90..90) and longitude (-180..180).
 *  4. Attachment Safety: Stores only URI/storage path strings (never binary/base64 payloads).
 *  5. Citizen Linkage: References existing `User` model (`createdBy` ObjectId ref: 'User').
 *  6. Indexing: Single-field and compound indexes aligned with citizen, staff, and admin query patterns.
 *  7. Hot-Reload Safe: Prevents Mongoose model overwrite errors during repeated imports/tests.
 */

const mongoose = require('mongoose');
const {
  geoJsonPointSchema,
  normalizeGeoLocationInput,
  buildNearSphereFilter,
  buildWithinRadiusFilter,
  buildWithinGeometryFilter,
} = require('../utils/geoLocation');

const { Schema } = mongoose;

const COMPLAINT_STATUSES = Object.freeze(['Open', 'In Progress', 'Resolved']);
const MAX_ATTACHMENT_LENGTH = 500;
const DATA_URI_REGEX = /^data:/i;

const complaintSchema = new Schema(
  {
    category: {
      type: String,
      required: [true, 'Complaint category is required.'],
      trim: true,
      minlength: [2, 'Category must be at least 2 characters.'],
      maxlength: [100, 'Category must not exceed 100 characters.'],
      validate: {
        validator: function (value) {
          return typeof value === 'string' && value.trim().length >= 2;
        },
        message: 'Category cannot be empty.',
      },
    },

    description: {
      type: String,
      required: [true, 'Complaint description is required.'],
      trim: true,
      minlength: [10, 'Description must be at least 10 characters.'],
      maxlength: [2000, 'Description must not exceed 2000 characters.'],
      validate: {
        validator: function (value) {
          return typeof value === 'string' && value.trim().length >= 10;
        },
        message: 'Description cannot be empty and must be at least 10 characters.',
      },
    },

    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Citizen creator reference (createdBy) is required.'],
      index: true,
      validate: {
        validator: function (value) {
          return Boolean(value) && mongoose.Types.ObjectId.isValid(value);
        },
        message: 'createdBy must be a valid User ObjectId reference.',
      },
    },

    status: {
      type: String,
      required: [true, 'Complaint status is required.'],
      enum: {
        values: COMPLAINT_STATUSES,
        message: `"{VALUE}" is not a valid complaint status. Allowed values: ${COMPLAINT_STATUSES.join(', ')}.`,
      },
      default: 'Open',
      index: true,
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

    attachments: {
      type: [String],
      default: [],
      set: function (arr) {
        this._invalidAttachmentError = null;
        if (arr === undefined) {
          return [];
        }
        if (!Array.isArray(arr)) {
          this._invalidAttachmentError = 'Attachments must be an array of URI/path strings.';
          return [];
        }
        const cleaned = [];
        for (let i = 0; i < arr.length; i += 1) {
          const item = arr[i];
          if (typeof item !== 'string') {
            this._invalidAttachmentError = `Attachment at index ${i} must be a non-empty string URI or path.`;
            return [];
          }
          const trimmed = item.trim();
          if (!trimmed) {
            this._invalidAttachmentError = `Attachment at index ${i} cannot be empty.`;
            return [];
          }
          if (trimmed.length > MAX_ATTACHMENT_LENGTH) {
            this._invalidAttachmentError = `Attachment at index ${i} must not exceed ${MAX_ATTACHMENT_LENGTH} characters.`;
            return [];
          }
          if (DATA_URI_REGEX.test(trimmed)) {
            this._invalidAttachmentError = `Attachment at index ${i} cannot contain inline binary/data URI content; store a file URI or storage path instead.`;
            return [];
          }
          cleaned.push(trimmed);
        }
        return cleaned;
      },
    },
  },
  {
    collection: 'complaints',
    timestamps: true,
    versionKey: false,
    strict: true,
  }
);

// ── Compound & Geospatial Indexes for Common Portal Query Patterns ────────────
complaintSchema.index({ createdBy: 1, status: 1, createdAt: -1 });
complaintSchema.index({ status: 1, createdAt: -1 });
complaintSchema.index({ category: 1, status: 1 });
complaintSchema.index({ location: '2dsphere' }, { sparse: true });

// ── Pre-Validate Hook ─────────────────────────────────────────────────────────
complaintSchema.pre('validate', function () {
  if (this.category) {
    this.category = this.category.trim();
  }
  if (this.description) {
    this.description = this.description.trim();
  }
  if (this._invalidAttachmentError) {
    this.invalidate('attachments', this._invalidAttachmentError);
  }
  if (this._invalidLocationError) {
    this.invalidate('location', this._invalidLocationError);
  }
});

// ── Pre-Save User Reference Verification (when live MongoDB is connected) ─────
complaintSchema.pre('save', async function () {
  if (this.$locals.skipReferenceValidation || mongoose.connection.readyState !== 1) {
    return;
  }

  if (this.isModified('createdBy') && this.createdBy) {
    const UserModel = mongoose.models.User || require('./User');
    const exists = await UserModel.exists({ _id: this.createdBy });
    if (!exists) {
      throw new Error(`Referenced citizen user (${this.createdBy}) does not exist.`);
    }
  }
});

// ── Static Helper Methods ─────────────────────────────────────────────────────

/**
 * Retrieves complaints submitted by a specific citizen, sorted newest first.
 * @param {mongoose.Types.ObjectId|string} userId
 * @param {Object} [filter]
 */
complaintSchema.statics.findByCitizen = function (userId, filter = {}) {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    throw new Error('Invalid User ObjectId reference.');
  }
  return this.find({ ...filter, createdBy: userId }).sort({ createdAt: -1 });
};

/**
 * Retrieves complaints filtered by a valid status, sorted newest first.
 * @param {'Open'|'In Progress'|'Resolved'} status
 * @param {Object} [filter]
 */
complaintSchema.statics.findByStatus = function (status, filter = {}) {
  if (!COMPLAINT_STATUSES.includes(status)) {
    throw new Error(
      `Invalid status "${status}". Allowed values: ${COMPLAINT_STATUSES.join(', ')}.`
    );
  }
  return this.find({ ...filter, status }).sort({ createdAt: -1 });
};

/**
 * Finds complaints near [longitude, latitude] ordered by spherical distance.
 */
complaintSchema.statics.findNear = function (
  longitude,
  latitude,
  maxDistanceMeters = 5000,
  filter = {}
) {
  return this.find(buildNearSphereFilter(longitude, latitude, maxDistanceMeters, filter));
};

/**
 * Finds complaints within a circular radius (meters) of [longitude, latitude].
 */
complaintSchema.statics.findWithinRadius = function (
  longitude,
  latitude,
  radiusMeters,
  filter = {}
) {
  return this.find(buildWithinRadiusFilter(longitude, latitude, radiusMeters, filter));
};

/**
 * Finds complaints inside a GeoJSON polygon/boundary geometry.
 */
complaintSchema.statics.findWithinGeometry = function (geometry, filter = {}) {
  return this.find(buildWithinGeometryFilter(geometry, filter));
};

// ── Instance Helper Methods ───────────────────────────────────────────────────

/**
 * Updates complaint status after validating against allowed enum values.
 * @param {'Open'|'In Progress'|'Resolved'} nextStatus
 * @returns {Promise<Complaint>}
 */
complaintSchema.methods.updateStatus = async function (nextStatus) {
  if (!COMPLAINT_STATUSES.includes(nextStatus)) {
    throw new Error(
      `Invalid status "${nextStatus}". Allowed values: ${COMPLAINT_STATUSES.join(', ')}.`
    );
  }
  this.status = nextStatus;
  return this.save();
};

// ── Duplicate Key Error Handling (MongoDB E11000) ─────────────────────────────
const handleDuplicateKeyError = (error, doc, next) => {
  if (error.name === 'MongoServerError' && error.code === 11000) {
    const field = Object.keys(error.keyPattern || {})[0] || 'complaint';
    next(new Error(`A complaint with that ${field} already exists.`));
  } else {
    next(error);
  }
};

complaintSchema.post('save', handleDuplicateKeyError);
complaintSchema.post('insertMany', handleDuplicateKeyError);
complaintSchema.post('findOneAndUpdate', handleDuplicateKeyError);

// Enforce Mongoose query update validation (`runValidators: true`) by default (TASK-DB-015)
complaintSchema.pre(['findOneAndUpdate', 'updateOne', 'updateMany'], function enableUpdateValidators() {
  if (this.getOptions().runValidators === undefined) {
    this.setOptions({ runValidators: true });
  }
});

// ── Foreign Reference Bounds Validation (TASK-DB-014) ─────────────────────────
const { attachReferenceValidation } = require('../utils/referenceValidator');
attachReferenceValidation(complaintSchema, [
  {
    field: 'createdBy',
    ref: 'User',
    code: 'INVALID_USER_REFERENCE',
    label: 'reporting user',
    required: true,
  },
]);

// ── Model Export (Hot-Reload Safe) ────────────────────────────────────────────
const Complaint = mongoose.models.Complaint || mongoose.model('Complaint', complaintSchema);

Complaint.COMPLAINT_STATUSES = COMPLAINT_STATUSES;
Complaint.MAX_ATTACHMENT_LENGTH = MAX_ATTACHMENT_LENGTH;

module.exports = Complaint;
