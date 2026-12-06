'use strict';

/**
 * @file backend/src/models/AuthSession.js
 * @description Mongoose schema for `auth_sessions` supporting hashed refresh tokens,
 * token-family rotation, reuse detection, and TTL expiration (TASK-BE-006).
 */

const mongoose = require('mongoose');

const { Schema } = mongoose;

const authSessionSchema = new Schema(
  {
    user_id: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    refresh_token_hash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    token_family_id: {
      type: String,
      required: true,
      index: true,
    },
    device_info: {
      userAgent: { type: String, default: '' },
    },
    ip_address: {
      type: String,
      default: '',
    },
    issued_at: {
      type: Date,
      default: Date.now,
    },
    expires_at: {
      type: Date,
      required: true,
      index: { expireAfterSeconds: 0 },
    },
    revoked_at: {
      type: Date,
      default: null,
    },
    revoke_reason: {
      type: String,
      default: null,
    },
  },
  {
    collection: 'auth_sessions',
    timestamps: false,
    versionKey: false,
  }
);

module.exports = mongoose.models.AuthSession || mongoose.model('AuthSession', authSessionSchema);
