'use strict';

/**
 * @file backend/src/models/AuditLog.js
 * @description Mongoose schema for tamper-evident `audit_logs` collection (TASK-BE-009).
 */

const mongoose = require('mongoose');

const { Schema } = mongoose;

const auditLogSchema = new Schema(
  {
    actor_user_id: {
      type: String,
      default: 'anonymous',
      index: true,
    },
    actor_role: {
      type: String,
      default: 'PUBLIC',
    },
    module: {
      type: String,
      required: true,
      index: true,
    },
    action: {
      type: String,
      required: true,
      index: true,
    },
    method: {
      type: String,
      default: 'SYSTEM',
    },
    endpoint: {
      type: String,
      default: '',
    },
    resource_type: {
      type: String,
      default: '',
    },
    resource_id: {
      type: String,
      default: null,
    },
    outcome: {
      type: String,
      enum: ['success', 'failure', 'blocked'],
      default: 'success',
    },
    status_code: {
      type: Number,
      default: 200,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
    previous_hash: {
      type: String,
      required: true,
    },
    event_hash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    hash_algorithm: {
      type: String,
      default: 'HMAC-SHA256',
    },
    request_id: {
      type: String,
      default: '',
    },
    correlation_id: {
      type: String,
      default: '',
    },
    ip_address: {
      type: String,
      default: '',
    },
    user_agent: {
      type: String,
      default: '',
    },
    created_at: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  {
    collection: 'audit_logs',
    timestamps: false,
    versionKey: false,
  }
);

module.exports = mongoose.models.AuditLog || mongoose.model('AuditLog', auditLogSchema);
