'use strict';

/**
 * @file backend/src/models/Department.js
 * @description Mongoose schema for municipal `departments` collection (TASK-BE-016).
 */

const mongoose = require('mongoose');

const { Schema } = mongoose;

const departmentSchema = new Schema(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
      default: '',
    },
    sla_hours: {
      type: Number,
      min: 1,
      max: 720,
      default: 48,
    },
    is_active: {
      type: Boolean,
      default: true,
    },
  },
  {
    collection: 'departments',
    timestamps: true,
    versionKey: false,
  }
);

module.exports = mongoose.models.Department || mongoose.model('Department', departmentSchema);
