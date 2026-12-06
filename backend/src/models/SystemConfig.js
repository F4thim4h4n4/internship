'use strict';

/**
 * @file backend/src/models/SystemConfig.js
 * @description Mongoose schema for `system_configs` collection (TASK-BE-016).
 */

const mongoose = require('mongoose');

const { Schema } = mongoose;

const systemConfigSchema = new Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    value: {
      type: Schema.Types.Mixed,
      required: true,
    },
    description: {
      type: String,
      trim: true,
      default: '',
    },
    updated_by: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    collection: 'system_configs',
    timestamps: true,
    versionKey: false,
  }
);

module.exports =
  mongoose.models.SystemConfig || mongoose.model('SystemConfig', systemConfigSchema);
