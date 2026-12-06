'use strict';

/**
 * @file backend/src/services/audit.service.js
 * @description Transactional audit logging service persisting tamper-evident
 * events to the `audit_logs` collection (TASK-BE-009).
 */

const crypto = require('crypto');
const mongoose = require('mongoose');
const AuditLog = require('../models/AuditLog');
const { auditLogger, sanitizeValue } = require('../config/logger');

const GENESIS_HASH = '0'.repeat(64);

function computeEventHash(previousHash, canonicalPayload) {
  const hmacKey = process.env.AUDIT_HMAC_SECRET || process.env.JWT_SECRET || 'kottakkal-audit-fallback-key';
  return crypto
    .createHmac('sha256', hmacKey)
    .update(`${previousHash}|${JSON.stringify(canonicalPayload)}`)
    .digest('hex');
}

function createAuditService(deps = {}) {
  const AuditModel = deps.AuditModel || AuditLog;
  const hasExplicitModel = Boolean(deps.AuditModel);

  async function recordAuditEvent(event) {
    const createdAt = event.createdAt ? new Date(event.createdAt) : new Date();
    const safeMetadata = sanitizeValue(event.metadata || {});

    let previousHash = GENESIS_HASH;
    const canPersist =
      hasExplicitModel || (mongoose.connection && mongoose.connection.readyState === 1);

    if (canPersist && typeof AuditModel.findOne === 'function') {
      const latest = await AuditModel.findOne({}, { event_hash: 1 })
        .sort({ created_at: -1 })
        .lean();
      if (latest && latest.event_hash) {
        previousHash = latest.event_hash;
      }
    }

    const canonicalPayload = {
      actor_user_id: String(event.actorUserId || 'anonymous'),
      module: event.module || 'system',
      action: event.action || 'unknown',
      method: event.method || 'SYSTEM',
      endpoint: event.endpoint || '',
      resource_id: event.resourceId ? String(event.resourceId) : null,
      outcome: event.outcome || 'success',
      created_at: createdAt.toISOString(),
    };

    const eventHash = computeEventHash(previousHash, canonicalPayload);

    const recordData = {
      actor_user_id: canonicalPayload.actor_user_id,
      actor_role: event.actorRole || 'PUBLIC',
      module: canonicalPayload.module,
      action: canonicalPayload.action,
      method: canonicalPayload.method,
      endpoint: canonicalPayload.endpoint,
      resource_type: event.resourceType || '',
      resource_id: canonicalPayload.resource_id,
      outcome: canonicalPayload.outcome,
      status_code: event.statusCode || 200,
      metadata: safeMetadata,
      previous_hash: previousHash,
      event_hash: eventHash,
      hash_algorithm: 'HMAC-SHA256',
      request_id: event.requestId || '',
      correlation_id: event.correlationId || '',
      ip_address: event.ipAddress || '',
      user_agent: event.userAgent || '',
      created_at: createdAt,
    };

    auditLogger.info(`Audit: ${recordData.module}.${recordData.action}`, {
      requestId: recordData.request_id,
      correlationId: recordData.correlation_id,
      actorUserId: recordData.actor_user_id,
      module: recordData.module,
      action: recordData.action,
      outcome: recordData.outcome,
      eventHash: recordData.event_hash,
    });

    if (canPersist) {
      return AuditModel.create(recordData);
    }

    return recordData;
  }

  return {
    recordAuditEvent,
  };
}

module.exports = {
  GENESIS_HASH,
  computeEventHash,
  createAuditService,
  ...createAuditService(),
};
