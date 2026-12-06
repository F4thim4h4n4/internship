'use strict';

/**
 * @file backend/src/models/Attendance.js
 * @description Mongoose schema for `attendance_logs` collection (TASK-BE-015).
 * Tracks staff check-in/check-out punches, geo coordinates, biometric consent, and face verification.
 */

const mongoose = require('mongoose');

const { Schema } = mongoose;

const attendanceSchema = new Schema(
  {
    staff_id: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    department_id: {
      type: Schema.Types.ObjectId,
      ref: 'Department',
      default: null,
      index: true,
    },
    punch_type: {
      type: String,
      enum: ['check_in', 'check_out'],
      required: true,
    },
    punched_at: {
      type: Date,
      default: Date.now,
      index: true,
    },
    location: {
      type: {
        type: String,
        enum: ['Point'],
        default: 'Point',
      },
      coordinates: {
        type: [Number],
        required: true,
      },
    },
    biometric_consent_verified: {
      type: Boolean,
      required: true,
    },
    face_verified: {
      type: Boolean,
      required: true,
    },
    face_confidence: {
      type: Number,
      min: 0,
      max: 1,
      default: null,
    },
    manual_fallback: {
      type: Boolean,
      default: false,
    },
    fallback_reason: {
      type: String,
      trim: true,
      maxlength: 300,
      default: '',
    },
  },
  {
    collection: 'attendance_logs',
    timestamps: true,
    versionKey: false,
  }
);

attendanceSchema.index({ location: '2dsphere' });

module.exports = mongoose.models.Attendance || mongoose.model('Attendance', attendanceSchema);
