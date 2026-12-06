'use strict';

/**
 * @file backend/src/models/Notification.js
 * @description Mongoose schema for `notifications` collection (TASK-BE-017).
 */

const mongoose = require('mongoose');

const { Schema } = mongoose;

const notificationSchema = new Schema(
  {
    user_id: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    type: {
      type: String,
      enum: ['info', 'warning', 'alert', 'complaint_update', 'attendance'],
      default: 'info',
    },
    is_read: {
      type: Boolean,
      default: false,
      index: true,
    },
    read_at: {
      type: Date,
      default: null,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  {
    collection: 'notifications',
    timestamps: true,
    versionKey: false,
  }
);

module.exports =
  mongoose.models.Notification || mongoose.model('Notification', notificationSchema);
