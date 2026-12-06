'use strict';

/**
 * @file backend/src/models/Complaint.js
 * @description Mongoose schema for `complaints` collection with GeoJSON Point
 * coordinates, attachment references, status lifecycle history, and feedback lock (TASK-BE-012).
 */

const mongoose = require('mongoose');

const { Schema } = mongoose;

const statusHistoryEntrySchema = new Schema(
  {
    old_status: { type: String, default: null },
    new_status: {
      type: String,
      enum: ['submitted', 'assigned', 'in_progress', 'resolved', 'rejected', 'closed'],
      required: true,
    },
    changed_by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    changed_at: { type: Date, default: Date.now },
    remarks: { type: String, default: '' },
  },
  { _id: false }
);

const complaintSchema = new Schema(
  {
    complaint_no: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    citizen_id: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 5,
      maxlength: 200,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      minlength: 10,
      maxlength: 3000,
    },
    category: {
      type: String,
      required: true,
      trim: true,
    },
    ward_id: {
      type: String,
      default: null,
      index: true,
    },
    department_id: {
      type: Schema.Types.ObjectId,
      ref: 'Department',
      default: null,
      index: true,
    },
    assigned_staff_id: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    priority: {
      type: String,
      enum: ['low', 'medium', 'high', 'critical'],
      default: 'medium',
      index: true,
    },
    status: {
      type: String,
      enum: ['submitted', 'assigned', 'in_progress', 'resolved', 'rejected', 'closed'],
      default: 'submitted',
      index: true,
    },
    location: {
      type: {
        type: String,
        enum: ['Point'],
        default: 'Point',
      },
      coordinates: {
        type: [Number], // [longitude, latitude]
        default: undefined,
      },
    },
    attachment_file_ids: [{ type: Schema.Types.ObjectId, ref: 'File' }],
    resolution_proof_ids: [{ type: Schema.Types.ObjectId, ref: 'File' }],
    public_note: { type: String, default: '' },
    officer_note: { type: String, default: '' },
    status_history: { type: [statusHistoryEntrySchema], default: [] },
    sla_due_at: { type: Date, default: null },
    feedback_locked: { type: Boolean, default: false },
    is_deleted: { type: Boolean, default: false, index: true },
  },
  {
    collection: 'complaints',
    timestamps: true,
    versionKey: false,
  }
);

complaintSchema.index({ location: '2dsphere' }, { sparse: true });

module.exports = mongoose.models.Complaint || mongoose.model('Complaint', complaintSchema);
