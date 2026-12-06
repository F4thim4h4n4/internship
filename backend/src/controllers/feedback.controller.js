'use strict';

/**
 * @file backend/src/controllers/feedback.controller.js
 * @description Complaint feedback submission and locking controller (TASK-BE-014).
 */

const Feedback = require('../models/Feedback');
const Complaint = require('../models/Complaint');
const AppError = require('../utils/AppError');
const { recordAuditEvent } = require('../services/audit.service');

const COMPLETED_STATUSES = new Set(['resolved', 'closed']);

function createFeedbackController(deps = {}) {
  const FeedbackModel = deps.FeedbackModel || Feedback;
  const ComplaintModel = deps.ComplaintModel || Complaint;
  const auditFn = deps.recordAuditEvent || recordAuditEvent;

  async function submitFeedback(req, res, next) {
    try {
      const { complaintId, rating, comment } = req.body;
      const userId = req.user.userId;

      const complaint = await ComplaintModel.findOne({
        _id: complaintId,
        is_deleted: { $ne: true },
      });

      if (!complaint) {
        return next(new AppError('Complaint not found.', 404, 'COMPLAINT_NOT_FOUND'));
      }

      if (String(complaint.citizen_id) !== String(userId)) {
        return next(
          new AppError(
            'You can only submit feedback for your own complaints.',
            403,
            'FORBIDDEN_OWNERSHIP'
          )
        );
      }

      const status = String(complaint.status || '').toLowerCase();
      if (!COMPLETED_STATUSES.has(status)) {
        return next(
          new AppError(
            'Feedback can only be submitted once the complaint is resolved or closed.',
            400,
            'COMPLAINT_NOT_COMPLETED'
          )
        );
      }

      const existing = await FeedbackModel.findOne({ complaint_id: complaintId });
      if (complaint.feedback_locked || existing) {
        return next(
          new AppError(
            'Feedback has already been submitted and locked for this complaint.',
            409,
            'FEEDBACK_ALREADY_SUBMITTED'
          )
        );
      }

      const created = await FeedbackModel.create({
        complaint_id: complaintId,
        citizen_id: userId,
        rating,
        comment: comment || '',
      });

      complaint.feedback_locked = true;
      if (typeof complaint.save === 'function') {
        await complaint.save();
      }

      await auditFn({
        actorUserId: userId,
        actorRole: req.user.roleCode,
        module: 'feedback',
        action: 'submit_feedback',
        method: req.method,
        endpoint: req.originalUrl,
        resourceType: 'Feedback',
        resourceId: String(created._id),
        statusCode: 201,
        requestId: req.id,
        correlationId: req.correlationId,
        ipAddress: req.ip,
        metadata: { complaintId: String(complaintId), rating },
      });

      return res.status(201).json({
        success: true,
        data: { feedback: created },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  async function listFeedback(req, res, next) {
    try {
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
      const skip = (page - 1) * limit;

      const [items, total] = await Promise.all([
        FeedbackModel.find({}).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        FeedbackModel.countDocuments({}),
      ]);

      return res.status(200).json({
        success: true,
        data: {
          feedback: items,
          pagination: { page, limit, total, pages: Math.ceil(total / limit) || 1 },
        },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  return {
    submitFeedback,
    listFeedback,
  };
}

module.exports = createFeedbackController();
module.exports.createFeedbackController = createFeedbackController;
