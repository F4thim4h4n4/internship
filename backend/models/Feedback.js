'use strict';

/**
 * @file backend/models/Feedback.js
 * @description Mongoose schema and model for the SmartCity `feedback` collection.
 *
 * Task: TASK-DB-008 - Citizen Feedback Mongoose Schema
 * Module: Database Architecture
 * Dependencies: TASK-DB-005 (Complaint Schema), TASK-DB-001 (User Schema)
 *
 * Architecture alignment:
 *  - Reference: docs/architecture/database/SmartCity_DB_Architecture_v4.0_AI_Extension_Updated.md (Sections 2, 4, 6, 20)
 *  - Security Reference: docs/architecture/security/Security_Access_Control_Architecture_Document.md (Sections 4, 7)
 *
 * Design & Integrity Principles:
 *  1. Complaint Resolution Gate: Feedback is accepted only for resolved/closed complaints.
 *  2. Ownership Enforcement: Verifies `citizenId` exists and matches `complaint.createdBy`.
 *     Optionally verifies `this.$locals.authenticatedUserId` so client-supplied IDs cannot spoof ownership.
 *  3. Strict Integer Rating: Accepts only integer numbers from 1 to 5 (rejects strings, decimals, <1, >5).
 *  4. Single Submission per Complaint: Unique index on `complaintId` prevents duplicate feedback records.
 *  5. Strict Schema Mode: `strict: true` prevents unapproved fields from being stored.
 *  6. Hot-Reload Safe: Guarded model compilation avoiding Mongoose overwrite errors.
 */

const mongoose = require('mongoose');

const { Schema } = mongoose;

const ELIGIBLE_COMPLAINT_STATUSES = Object.freeze(['Resolved', 'Closed']);
const MIN_RATING = 1;
const MAX_RATING = 5;

const feedbackSchema = new Schema(
  {
    complaintId: {
      type: Schema.Types.ObjectId,
      ref: 'Complaint',
      required: [true, 'Complaint reference (complaintId) is required.'],
      unique: true,
      validate: {
        validator: function (value) {
          return Boolean(value) && mongoose.Types.ObjectId.isValid(value);
        },
        message: 'complaintId must be a valid Complaint ObjectId reference.',
      },
    },

    citizenId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Citizen reference (citizenId) is required.'],
      index: true,
      validate: {
        validator: function (value) {
          return Boolean(value) && mongoose.Types.ObjectId.isValid(value);
        },
        message: 'citizenId must be a valid User ObjectId reference.',
      },
    },

    rating: {
      type: Number,
      required: [true, 'Rating is required.'],
      min: [MIN_RATING, `Rating must be at least ${MIN_RATING}.`],
      max: [MAX_RATING, `Rating must not exceed ${MAX_RATING}.`],
      set: function (value) {
        this._invalidRatingError = null;
        if (value === undefined || value === null) {
          return value;
        }
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          this._invalidRatingError =
            'Rating must be a finite integer between 1 and 5 (strings and non-numeric values are not allowed).';
          return undefined;
        }
        if (!Number.isInteger(value)) {
          this._invalidRatingError =
            'Rating must be a whole integer between 1 and 5 (decimal ratings are not allowed).';
          return undefined;
        }
        return value;
      },
      validate: {
        validator: function (value) {
          return (
            typeof value === 'number' &&
            Number.isInteger(value) &&
            value >= MIN_RATING &&
            value <= MAX_RATING
          );
        },
        message: 'Rating must be an integer between 1 and 5.',
      },
    },

    description: {
      type: String,
      trim: true,
      maxlength: [1000, 'Feedback description must not exceed 1000 characters.'],
      default: '',
    },
  },
  {
    collection: 'feedback',
    timestamps: true,
    versionKey: false,
    strict: true,
  }
);

// ── Indexes ───────────────────────────────────────────────────────────────────
feedbackSchema.index({ rating: 1 });
feedbackSchema.index({ citizenId: 1, createdAt: -1 });
feedbackSchema.index({ rating: 1, createdAt: -1 });

// ── Pre-Validate Hook ─────────────────────────────────────────────────────────
feedbackSchema.pre('validate', function () {
  if (this.description) {
    this.description = this.description.trim();
  }
  if (this._invalidRatingError) {
    this.invalidate('rating', this._invalidRatingError);
  }
});

// ── Eligibility & Ownership Validation ────────────────────────────────────────

/**
 * Verifies that:
 *  1. `authenticatedUserId` (if supplied via controller/service) matches `citizenId`.
 *  2. The referenced `Complaint` exists and is in an eligible resolved/closed status.
 *  3. The referenced `User` (`citizenId`) exists and is active.
 *  4. `citizenId` matches `complaint.createdBy` (rejects unrelated citizens).
 *
 * @param {Object} [options]
 * @param {mongoose.Model} [options.complaintModel]
 * @param {mongoose.Model} [options.userModel]
 */
feedbackSchema.methods.validateFeedbackEligibility = async function (options = {}) {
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

  // Guard against client-spoofed citizenId when authenticated context is provided
  if (
    this.$locals.authenticatedUserId &&
    this.citizenId &&
    this.$locals.authenticatedUserId.toString() !== this.citizenId.toString()
  ) {
    throw new Error('citizenId does not match the authenticated user.');
  }

  // 1. Verify complaint exists
  const complaintDoc = await ComplaintModel.findById(this.complaintId);
  if (!complaintDoc) {
    throw new Error(`Referenced complaint (${this.complaintId}) does not exist.`);
  }

  // 2. Verify complaint status is Resolved / Closed
  const normalizedStatus =
    typeof complaintDoc.status === 'string' ? complaintDoc.status.trim().toLowerCase() : '';
  const eligibleLower = ELIGIBLE_COMPLAINT_STATUSES.map((s) => s.toLowerCase());

  if (!eligibleLower.includes(normalizedStatus)) {
    throw new Error(
      `Feedback can only be submitted for a resolved or closed complaint (current status: "${complaintDoc.status}").`
    );
  }

  if (complaintDoc.locked_after_feedback === true) {
    throw new Error('Feedback has already been locked for this complaint.');
  }

  // 3. Verify citizen exists and is active
  const citizenDoc = await UserModel.findById(this.citizenId);
  if (!citizenDoc) {
    throw new Error(`Referenced citizen user (${this.citizenId}) does not exist.`);
  }
  if (citizenDoc.isActive === false) {
    throw new Error(`Citizen user (${this.citizenId}) is inactive and cannot submit feedback.`);
  }

  // 4. Verify feedback submitter is the complaint creator
  if (
    !complaintDoc.createdBy ||
    complaintDoc.createdBy.toString() !== this.citizenId.toString()
  ) {
    throw new Error(
      'Unauthorized feedback submission: only the citizen who created the complaint can submit feedback.'
    );
  }

  return { complaintDoc, citizenDoc };
};

/**
 * Async Mongoose 9 pre-save validation hook.
 * Executes automatically when connected to MongoDB or when test models/force flag are supplied.
 */
feedbackSchema.pre('save', async function () {
  const hasInjectedModels = Boolean(
    this.$locals.complaintModel ||
      this.$locals.userModel ||
      this.$locals.forceReferenceValidation
  );

  if (this.$locals.skipReferenceValidation) {
    return;
  }

  if (mongoose.connection.readyState !== 1 && !hasInjectedModels) {
    return;
  }

  await this.validateFeedbackEligibility();
});

// ── Static Helper Methods ─────────────────────────────────────────────────────

/**
 * Finds feedback submitted for a specific complaint.
 */
feedbackSchema.statics.findByComplaint = function (complaintId) {
  if (!complaintId || !mongoose.Types.ObjectId.isValid(complaintId)) {
    throw new Error('Invalid Complaint ObjectId reference.');
  }
  return this.findOne({ complaintId });
};

/**
 * Retrieves all feedback submitted by a specific citizen, sorted newest first.
 */
feedbackSchema.statics.findByCitizen = function (citizenId, filter = {}) {
  if (!citizenId || !mongoose.Types.ObjectId.isValid(citizenId)) {
    throw new Error('Invalid User ObjectId reference for citizenId.');
  }
  return this.find({ ...filter, citizenId }).sort({ createdAt: -1 });
};

/**
 * Filters feedback records by exact integer rating (1–5), sorted newest first.
 */
feedbackSchema.statics.findByRating = function (rating, filter = {}) {
  if (
    typeof rating !== 'number' ||
    !Number.isInteger(rating) ||
    rating < MIN_RATING ||
    rating > MAX_RATING
  ) {
    throw new Error(`Invalid rating "${rating}". Rating must be an integer between 1 and 5.`);
  }
  return this.find({ ...filter, rating }).sort({ createdAt: -1 });
};

/**
 * Computes average satisfaction rating and total feedback count.
 */
feedbackSchema.statics.getAverageRating = async function (matchFilter = {}) {
  const results = await this.aggregate([
    { $match: matchFilter },
    { $project: { _id: 0, rating: 1 } },
    {
      $group: {
        _id: null,
        averageRating: { $avg: '$rating' },
        totalCount: { $sum: 1 },
      },
    },
  ]);

  if (!results || results.length === 0) {
    return { averageRating: 0, totalCount: 0 };
  }

  return {
    averageRating: Number(results[0].averageRating.toFixed(2)),
    totalCount: results[0].totalCount,
  };
};

// ── Duplicate Key Error Handling (MongoDB E11000) ─────────────────────────────
const handleDuplicateKeyError = (error, doc, next) => {
  if (error.name === 'MongoServerError' && error.code === 11000) {
    const field = Object.keys(error.keyPattern || {})[0] || 'complaintId';
    if (field === 'complaintId') {
      next(new Error('Feedback has already been submitted for this complaint.'));
    } else {
      next(new Error(`Duplicate feedback entry for ${field}.`));
    }
  } else {
    next(error);
  }
};

feedbackSchema.post('save', handleDuplicateKeyError);
feedbackSchema.post('insertMany', handleDuplicateKeyError);
feedbackSchema.post('findOneAndUpdate', handleDuplicateKeyError);

// ── Foreign Reference Update Validation (TASK-DB-014) ─────────────────────────
const { attachReferenceValidation } = require('../utils/referenceValidator');
attachReferenceValidation(
  feedbackSchema,
  [
    {
      field: 'complaintId',
      ref: 'Complaint',
      code: 'INVALID_COMPLAINT_REFERENCE',
      label: 'complaint',
      required: true,
    },
    {
      field: 'citizenId',
      ref: 'User',
      code: 'INVALID_USER_REFERENCE',
      label: 'citizen user',
      required: true,
    },
  ],
  { attachValidateHook: false, attachUpdateHooks: true }
);

// ── Model Export (Hot-Reload Safe) ────────────────────────────────────────────
const Feedback = mongoose.models.Feedback || mongoose.model('Feedback', feedbackSchema);

Feedback.ELIGIBLE_COMPLAINT_STATUSES = ELIGIBLE_COMPLAINT_STATUSES;
Feedback.MIN_RATING = MIN_RATING;
Feedback.MAX_RATING = MAX_RATING;

module.exports = Feedback;
