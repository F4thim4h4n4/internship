'use strict';

/**
 * @file backend/src/controllers/attendance.controller.js
 * @description Staff attendance punch and consent validation controller (TASK-BE-015).
 */

const Attendance = require('../models/Attendance');
const AppError = require('../utils/AppError');
const { recordAuditEvent } = require('../services/audit.service');

function createAttendanceController(deps = {}) {
  const AttendanceModel = deps.AttendanceModel || Attendance;
  const auditFn = deps.recordAuditEvent || recordAuditEvent;

  async function punchAttendance(req, res, next) {
    try {
      const {
        punchType,
        longitude,
        latitude,
        biometricConsent,
        faceVerified,
        faceConfidence,
        manualFallback,
        fallbackReason,
      } = req.body;

      if (biometricConsent !== true) {
        return next(
          new AppError(
            'Explicit biometric consent is required before recording attendance.',
            403,
            'BIOMETRIC_CONSENT_REQUIRED'
          )
        );
      }

      const threshold = Number(process.env.FACE_RECOGNITION_THRESHOLD) || 0.8;
      if (faceVerified !== true && manualFallback !== true) {
        return next(
          new AppError(
            'Face recognition verification failed or missing (or provide manualFallback).',
            400,
            'FACE_VERIFICATION_REQUIRED'
          )
        );
      }

      if (faceVerified === true && typeof faceConfidence === 'number' && faceConfidence < threshold) {
        return next(
          new AppError(
            `Face confidence ${faceConfidence} is below threshold ${threshold}.`,
            400,
            'FACE_CONFIDENCE_BELOW_THRESHOLD'
          )
        );
      }

      const record = await AttendanceModel.create({
        staff_id: req.user.userId,
        department_id: req.user.departmentId || null,
        punch_type: punchType,
        punched_at: new Date(),
        location: {
          type: 'Point',
          coordinates: [longitude, latitude],
        },
        biometric_consent_verified: true,
        face_verified: Boolean(faceVerified),
        face_confidence: typeof faceConfidence === 'number' ? faceConfidence : null,
        manual_fallback: Boolean(manualFallback),
        fallback_reason: manualFallback ? fallbackReason || 'Manual fallback approved' : '',
      });

      await auditFn({
        actorUserId: req.user.userId,
        actorRole: req.user.roleCode,
        module: 'attendance',
        action: `attendance_${punchType}`,
        method: req.method,
        endpoint: req.originalUrl,
        resourceType: 'Attendance',
        resourceId: String(record._id),
        statusCode: 201,
        requestId: req.id,
        correlationId: req.correlationId,
        ipAddress: req.ip,
        metadata: {
          punchType,
          faceVerified: Boolean(faceVerified),
          manualFallback: Boolean(manualFallback),
        },
      });

      return res.status(201).json({
        success: true,
        data: { attendance: record },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  async function listAttendance(req, res, next) {
    try {
      const role = String(req.user.roleCode || '').toUpperCase();
      const filter = {};
      if (role === 'MUNICIPAL_STAFF') {
        filter.staff_id = req.user.userId;
      } else if (role === 'DEPARTMENT_OFFICER' && req.user.departmentId) {
        filter.department_id = req.user.departmentId;
      }

      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
      const skip = (page - 1) * limit;

      const [records, total] = await Promise.all([
        AttendanceModel.find(filter).sort({ punched_at: -1 }).skip(skip).limit(limit).lean(),
        AttendanceModel.countDocuments(filter),
      ]);

      return res.status(200).json({
        success: true,
        data: {
          attendance: records,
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
    punchAttendance,
    listAttendance,
  };
}

module.exports = createAttendanceController();
module.exports.createAttendanceController = createAttendanceController;
