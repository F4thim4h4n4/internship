'use strict';

/**
 * @file backend/models/Notification.js
 * @description Mongoose schema and model for the SmartCity `notifications` collection.
 *
 * Task: TASK-DB-010 - System Notification Mongoose Schema
 * Module: Database Architecture
 * Dependency: TASK-DB-001 (User Schema)
 *
 * Architecture alignment:
 *  - Reference: docs/architecture/database/SmartCity_DB_Architecture_v4.0_AI_Extension_Updated.md (Sections 2, 4, 5, 22)
 *  - Security Reference: docs/architecture/security/Security_Access_Control_Architecture_Document.md (Sections 4, 7)
 *
 * Design & Integrity Principles:
 *  1. Role-Agnostic Delivery: Supports notifications for citizens, municipal staff, officers, and administrators.
 *  2. User Validation: Pre-save hook verifies the target `userId` exists in `users`.
 *  3. Read/Unread Lifecycle: Tracks `isRead` (default: `false`) and automatically maintains `readAt`.
 *  4. Fast Unread Queries: Compound index `{ userId: 1, isRead: 1, createdAt: -1 }` optimizes unread badge and feed queries.
 *  5. AI Operational Traceability: Supports v4.0 fields (`source_system`, `event_type`, `severity`,
 *     `review_queue_id`, `ai_audit_log_id`, `correlation_id`).
 *  6. Strict Mode: `strict: true` prevents unapproved fields from being stored.
 */

const mongoose = require('mongoose');

const { Schema } = mongoose;

const NOTIFICATION_TYPES = Object.freeze([
  'complaint_update',
  'complaint_assignment',
  'file_tracking',
  'attendance_alert',
  'ai_review',
  'feedback',
  'system',
]);

const NOTIFICATION_CHANNELS = Object.freeze(['in_app', 'email', 'sms', 'push']);
const NOTIFICATION_SEVERITIES = Object.freeze(['info', 'warning', 'critical']);
const RELATED_ENTITY_TYPES = Object.freeze([
  'Complaint',
  'ComplaintAssignment',
  'FileTracking',
  'Attendance',
  'Feedback',
  'User',
  'Department',
]);

const notificationSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Target user reference (userId) is required.'],
      index: true,
      validate: {
        validator: function (value) {
          return Boolean(value) && mongoose.Types.ObjectId.isValid(value);
        },
        message: 'userId must be a valid User ObjectId reference.',
      },
    },

    title: {
      type: String,
      required: [true, 'Notification title is required.'],
      trim: true,
      minlength: [2, 'Notification title must be at least 2 characters.'],
      maxlength: [150, 'Notification title must not exceed 150 characters.'],
      validate: {
        validator: function (value) {
          return typeof value === 'string' && value.trim().length >= 2;
        },
        message: 'Notification title cannot be empty.',
      },
    },

    message: {
      type: String,
      required: [true, 'Notification message is required.'],
      trim: true,
      minlength: [2, 'Notification message must be at least 2 characters.'],
      maxlength: [1000, 'Notification message must not exceed 1000 characters.'],
      validate: {
        validator: function (value) {
          return typeof value === 'string' && value.trim().length >= 2;
        },
        message: 'Notification message cannot be empty.',
      },
    },

    isRead: {
      type: Boolean,
      required: [true, 'Read status (isRead) is required.'],
      default: false,
      index: true,
    },

    readAt: {
      type: Date,
      default: null,
    },

    type: {
      type: String,
      trim: true,
      lowercase: true,
      enum: {
        values: NOTIFICATION_TYPES,
        message: `"{VALUE}" is not a valid notification type. Allowed values: ${NOTIFICATION_TYPES.join(', ')}.`,
      },
      default: 'system',
    },

    channel: {
      type: String,
      trim: true,
      lowercase: true,
      enum: {
        values: NOTIFICATION_CHANNELS,
        message: `"{VALUE}" is not a valid notification channel.`,
      },
      default: 'in_app',
    },

    relatedEntityType: {
      type: String,
      enum: {
        values: [...RELATED_ENTITY_TYPES, null],
        message: '"{VALUE}" is not a valid relatedEntityType.',
      },
      default: null,
    },

    relatedEntityId: {
      type: Schema.Types.ObjectId,
      default: null,
      validate: {
        validator: function (value) {
          return value === null || value === undefined || mongoose.Types.ObjectId.isValid(value);
        },
        message: 'relatedEntityId must be a valid ObjectId.',
      },
    },

    // AI & operational traceability fields aligned with DB Architecture v4.0 (Section 4: notifications)
    source_system: {
      type: String,
      trim: true,
      maxlength: 100,
      default: 'system',
    },

    event_type: {
      type: String,
      trim: true,
      maxlength: 120,
      default: undefined,
    },

    severity: {
      type: String,
      trim: true,
      lowercase: true,
      enum: {
        values: NOTIFICATION_SEVERITIES,
        message: `"{VALUE}" is not a valid severity. Allowed values: ${NOTIFICATION_SEVERITIES.join(', ')}.`,
      },
      default: 'info',
    },

    review_queue_id: {
      type: Schema.Types.ObjectId,
      default: undefined,
    },

    ai_audit_log_id: {
      type: Schema.Types.ObjectId,
      default: undefined,
    },

    correlation_id: {
      type: String,
      trim: true,
      maxlength: 120,
      default: undefined,
    },
  },
  {
    collection: 'notifications',
    timestamps: true,
    versionKey: false,
    strict: true,
  }
);

// ── Indexes ───────────────────────────────────────────────────────────────────
// Efficient retrieval of unread/read notifications per user sorted newest first
notificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });
// Filtering user notifications by type/category
notificationSchema.index({ userId: 1, type: 1, createdAt: -1 });
// AI & operational notification indexes (DB Architecture v4.0)
notificationSchema.index({ source_system: 1, createdAt: -1 });
notificationSchema.index({ event_type: 1, createdAt: -1 });
notificationSchema.index({ review_queue_id: 1 }, { sparse: true });
notificationSchema.index({ correlation_id: 1 }, { sparse: true });

// ── Pre-Validate Hook: Trim Strings & Sync readAt Timestamp ───────────────────
notificationSchema.pre('validate', function () {
  if (this.title) {
    this.title = this.title.trim();
  }
  if (this.message) {
    this.message = this.message.trim();
  }

  if (this.isRead === true && !this.readAt) {
    this.readAt = new Date();
  } else if (this.isRead === false && this.readAt !== null) {
    this.readAt = null;
  }
});

// ── Reference Validation & Pre-Save Hook ──────────────────────────────────────

/**
 * Verifies that `userId` references an existing user in the `users` collection.
 */
notificationSchema.methods.validateReferences = async function (options = {}) {
  const UserModel =
    options.userModel ||
    this.$locals.userModel ||
    mongoose.models.User ||
    require('./User');

  const userExists = await UserModel.exists({ _id: this.userId });
  if (!userExists) {
    throw new Error(`Referenced target user (${this.userId}) does not exist.`);
  }
};

notificationSchema.pre('save', async function () {
  const hasInjectedModels = Boolean(
    this.$locals.userModel || this.$locals.forceReferenceValidation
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
 * Marks this notification as read and updates `readAt`.
 */
notificationSchema.methods.markRead = async function () {
  this.isRead = true;
  this.readAt = new Date();
  return this.save();
};

/**
 * Marks this notification as unread and clears `readAt`.
 */
notificationSchema.methods.markUnread = async function () {
  this.isRead = false;
  this.readAt = null;
  return this.save();
};

// ── Static Query & Update Helpers ─────────────────────────────────────────────

/**
 * Retrieves all notifications for a user sorted newest first.
 */
notificationSchema.statics.findByUser = function (userId, filter = {}) {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    throw new Error('Invalid User ObjectId reference for userId.');
  }
  return this.find({ ...filter, userId }).sort({ createdAt: -1 });
};

/**
 * Retrieves unread notifications for a user sorted newest first.
 */
notificationSchema.statics.findUnreadByUser = function (userId, filter = {}) {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    throw new Error('Invalid User ObjectId reference for userId.');
  }
  return this.find({ ...filter, userId, isRead: false }).sort({ createdAt: -1 });
};

/**
 * Counts unread notifications for a user.
 */
notificationSchema.statics.countUnreadByUser = function (userId) {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    throw new Error('Invalid User ObjectId reference for userId.');
  }
  return this.countDocuments({ userId, isRead: false });
};

/**
 * Marks a single notification as read, scoped to `userId` for ownership safety.
 */
notificationSchema.statics.markAsRead = function (notificationId, userId) {
  if (!notificationId || !mongoose.Types.ObjectId.isValid(notificationId)) {
    throw new Error('Invalid Notification ObjectId.');
  }
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    throw new Error('Invalid User ObjectId reference for userId.');
  }
  return this.findOneAndUpdate(
    { _id: notificationId, userId },
    { $set: { isRead: true, readAt: new Date() } },
    { returnDocument: 'after' }
  );
};

/**
 * Marks all unread notifications for a user as read.
 */
notificationSchema.statics.markAllAsRead = function (userId) {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    throw new Error('Invalid User ObjectId reference for userId.');
  }
  return this.updateMany(
    { userId, isRead: false },
    { $set: { isRead: true, readAt: new Date() } }
  );
};

/**
 * Filters notifications by type, sorted newest first.
 */
notificationSchema.statics.findByType = function (type, filter = {}) {
  const normalized = typeof type === 'string' ? type.trim().toLowerCase() : '';
  if (!NOTIFICATION_TYPES.includes(normalized)) {
    throw new Error(
      `Invalid notification type "${type}". Allowed values: ${NOTIFICATION_TYPES.join(', ')}.`
    );
  }
  return this.find({ ...filter, type: normalized }).sort({ createdAt: -1 });
};

// ── Foreign Reference Update Validation (TASK-DB-014) ─────────────────────────
const { attachReferenceValidation } = require('../utils/referenceValidator');
attachReferenceValidation(
  notificationSchema,
  [
    {
      field: 'userId',
      ref: 'User',
      code: 'INVALID_USER_REFERENCE',
      label: 'user',
      required: true,
    },
  ],
  { attachValidateHook: false, attachUpdateHooks: true }
);

// ── Model Export (Hot-Reload Safe) ────────────────────────────────────────────
const Notification =
  mongoose.models.Notification || mongoose.model('Notification', notificationSchema);

Notification.NOTIFICATION_TYPES = NOTIFICATION_TYPES;
Notification.NOTIFICATION_CHANNELS = NOTIFICATION_CHANNELS;
Notification.NOTIFICATION_SEVERITIES = NOTIFICATION_SEVERITIES;

module.exports = Notification;
