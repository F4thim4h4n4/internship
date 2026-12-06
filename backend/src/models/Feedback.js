'use strict';

/**
 * @file backend/src/models/Feedback.js
 * @description Mongoose schema for `feedback` collection (TASK-BE-014).
 * Enforces one feedback rating (1-5) per completed complaint.
 */

const mongoose = require('mongoose');

const { Schema } = mongoose;

const feedbackSchema = new Schema(
  {
    complaint_id: {
      type: Schema.Types.ObjectId,
      ref: 'Complaint',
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
    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5,
    },
    comment: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: '',
    },
    submitted_at: {
      type: Date,
      default: Date.now,
    },
  },
  {
    collection: 'feedback',
    timestamps: true,
    versionKey: false,
  }
);

module.exports = mongoose.models.Feedback || mongoose.model('Feedback', feedbackSchema);
