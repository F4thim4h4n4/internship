'use strict';

/**
 * @file backend/src/controllers/audit.controller.js
 * @description Audit logs query controller for Admins and System Auditors (TASK-BE-009).
 */

const AuditLog = require('../models/AuditLog');

function createAuditController(deps = {}) {
  const AuditModel = deps.AuditModel || AuditLog;

  async function listAuditLogs(req, res, next) {
    try {
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
      const filter = {};

      if (req.query.module) {
        filter.module = String(req.query.module);
      }
      if (req.query.action) {
        filter.action = String(req.query.action);
      }
      if (req.query.actorUserId) {
        filter.actor_user_id = String(req.query.actorUserId);
      }

      const [logs, total] = await Promise.all([
        AuditModel.find(filter)
          .sort({ created_at: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        AuditModel.countDocuments(filter),
      ]);

      return res.status(200).json({
        success: true,
        data: {
          logs,
          pagination: {
            page,
            limit,
            total,
          },
        },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  return {
    listAuditLogs,
  };
}

module.exports = {
  createAuditController,
  ...createAuditController(),
};
