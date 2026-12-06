'use strict';

/**
 * @file backend/src/controllers/fileTracking.controller.js
 * @description Public file tracking progress lookup and staff stage update controller (TASK-BE-013).
 * Explicitly suppresses internal admin remarks, officer private notes, and security audit logs
 * on public tracking responses.
 */

const FileTracking = require('../models/FileTracking');
const AppError = require('../utils/AppError');
const { recordAuditEvent } = require('../services/audit.service');

/**
 * Strips all internal/security/admin notes from a FileTracking record before public serialization.
 * @param {Object} doc
 */
function toPublicFileView(doc) {
  const history = Array.isArray(doc.history) ? doc.history : [];
  return {
    fileNo: doc.file_no,
    title: doc.title,
    currentStage: doc.current_stage,
    status: doc.status,
    currentDepartment: doc.department_name || 'Municipal Office',
    updatedAt: doc.updatedAt || null,
    timeline: history.map((entry) => ({
      stage: entry.stage,
      status: entry.status,
      department: entry.department_name || '',
      publicNote: entry.public_note || '',
      updatedAt: entry.updated_at,
    })),
  };
}

function createFileTrackingController(deps = {}) {
  const FileTrackingModel = deps.FileTrackingModel || FileTracking;
  const auditFn = deps.recordAuditEvent || recordAuditEvent;

  async function lookupPublicFileProgress(req, res, next) {
    try {
      const rawFileNo = String(req.params.fileNo || '').trim().toUpperCase();
      if (!/^[A-Z0-9-]{4,40}$/.test(rawFileNo)) {
        return next(new AppError('Invalid File Tracking ID format.', 400, 'INVALID_FILE_NO'));
      }

      const fileDoc = await FileTrackingModel.findOne({
        file_no: rawFileNo,
        public_tracking_enabled: true,
      }).lean();

      if (!fileDoc) {
        return next(new AppError('Tracking record not found or not publicly accessible.', 404, 'FILE_NOT_FOUND'));
      }

      return res.status(200).json({
        success: true,
        data: { file: toPublicFileView(fileDoc) },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  async function updateFileStage(req, res, next) {
    try {
      const rawFileNo = String(req.params.fileNo || '').trim().toUpperCase();
      const fileDoc = await FileTrackingModel.findOne({ file_no: rawFileNo });
      if (!fileDoc) {
        return next(new AppError('Tracking record not found.', 404, 'FILE_NOT_FOUND'));
      }

      const { stage, status, departmentName, publicNote, internalNote } = req.body;
      fileDoc.current_stage = stage;
      fileDoc.status = status;
      if (departmentName) {
        fileDoc.department_name = departmentName;
      }
      fileDoc.history.push({
        stage,
        status,
        department_name: departmentName || fileDoc.department_name,
        public_note: publicNote || '',
        internal_note: internalNote || '',
        updated_by: req.user.userId,
        updated_at: new Date(),
      });

      await fileDoc.save();

      await auditFn({
        actorUserId: req.user.userId,
        actorRole: req.user.roleCode,
        module: 'file_tracking',
        action: 'update_stage',
        method: req.method,
        endpoint: req.originalUrl,
        resourceType: 'file_tracking',
        resourceId: String(fileDoc._id),
        metadata: { fileNo: rawFileNo, stage, status },
        statusCode: 200,
        requestId: req.id,
        correlationId: req.correlationId,
        ipAddress: req.ip,
      });

      return res.status(200).json({
        success: true,
        message: 'File tracking stage updated.',
        data: { file: toPublicFileView(fileDoc) },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  return {
    lookupPublicFileProgress,
    updateFileStage,
  };
}

module.exports = {
  toPublicFileView,
  createFileTrackingController,
  ...createFileTrackingController(),
};
