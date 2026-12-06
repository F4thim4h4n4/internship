'use strict';

/**
 * @file backend/src/models/FileTracking.js
 * @description Mongoose schema for `file_tracking` collection with strict separation
 * between public timeline notes and internal/audit notes (TASK-BE-013).
 */

const mongoose = require('mongoose');

const { Schema } = mongoose;

const trackingHistorySchema = new Schema(
  {
    stage: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: ['received', 'in_review', 'forwarded', 'approved', 'rejected', 'completed'],
      required: true,
    },
    department_name: { type: String, default: '' },
    public_note: { type: String, default: '' },
    internal_note: { type: String, default: '' },
    security_audit_note: { type: String, default: '' },
    updated_by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updated_at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const fileTrackingSchema = new Schema(
  {
    file_no: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    title: { type: String, required: true, trim: true },
    current_stage: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: ['received', 'in_review', 'forwarded', 'approved', 'rejected', 'completed'],
      default: 'received',
    },
    department_id: { type: Schema.Types.ObjectId, ref: 'Department', default: null },
    department_name: { type: String, default: 'General Administration' },
    public_tracking_enabled: { type: Boolean, default: true, index: true },
    internal_admin_remarks: { type: String, default: '' },
    security_audit_notes: { type: String, default: '' },
    history: { type: [trackingHistorySchema], default: [] },
  },
  {
    collection: 'file_tracking',
    timestamps: true,
    versionKey: false,
  }
);

module.exports = mongoose.models.FileTracking || mongoose.model('FileTracking', fileTrackingSchema);
