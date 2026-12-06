'use strict';

/**
 * @file backend/src/controllers/complaint.controller.js
 * @description Grievance complaint CRUD, assignment, and ownership validation controller (TASK-BE-012).
 */

const crypto = require('crypto');
const Complaint = require('../models/Complaint');
const AppError = require('../utils/AppError');
const { recordAuditEvent } = require('../services/audit.service');

function generateComplaintNumber() {
  const prefix = process.env.TRACKING_REFERENCE_PREFIX || 'MC';
  const year = new Date().getFullYear();
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${year}-${suffix}`;
}

function isStaffOrHigher(roleCode) {
  return ['MUNICIPAL_STAFF', 'DEPARTMENT_OFFICER', 'ADMIN', 'ADMINISTRATOR', 'SUPER_ADMIN', 'SYSTEM_AUDITOR'].includes(
    String(roleCode || '').toUpperCase()
  );
}

function canViewComplaint(complaint, user) {
  const role = String(user.roleCode || '').toUpperCase();
  if (['ADMIN', 'ADMINISTRATOR', 'SUPER_ADMIN', 'SYSTEM_AUDITOR'].includes(role)) {
    return true;
  }
  if (role === 'DEPARTMENT_OFFICER') {
    return !complaint.department_id || String(complaint.department_id) === String(user.departmentId);
  }
  if (role === 'MUNICIPAL_STAFF') {
    return String(complaint.assigned_staff_id) === String(user.userId);
  }
  return String(complaint.citizen_id) === String(user.userId);
}

function sanitizeComplaintForUser(complaint, roleCode) {
  const obj = typeof complaint.toObject === 'function' ? complaint.toObject() : { ...complaint };
  if (!isStaffOrHigher(roleCode)) {
    delete obj.officer_note;
  }
  return obj;
}

function createComplaintController(deps = {}) {
  const ComplaintModel = deps.ComplaintModel || Complaint;
  const auditFn = deps.recordAuditEvent || recordAuditEvent;

  async function createComplaint(req, res, next) {
    try {
      const { title, description, category, wardId, departmentId, priority, location, attachments } = req.body;
      const citizenId = req.user.userId;

      const doc = await ComplaintModel.create({
        complaint_no: generateComplaintNumber(),
        citizen_id: citizenId,
        title,
        description,
        category,
        ward_id: wardId || null,
        department_id: departmentId || null,
        priority: priority || 'medium',
        status: 'submitted',
        location: location || undefined,
        attachment_file_ids: attachments || [],
        status_history: [
          {
            old_status: null,
            new_status: 'submitted',
            changed_by: citizenId,
            changed_at: new Date(),
            remarks: 'Complaint registered by citizen.',
          },
        ],
      });

      await auditFn({
        actorUserId: citizenId,
        actorRole: req.user.roleCode,
        module: 'complaints',
        action: 'create_complaint',
        method: req.method,
        endpoint: req.originalUrl,
        resourceType: 'complaint',
        resourceId: String(doc._id),
        statusCode: 201,
        requestId: req.id,
        correlationId: req.correlationId,
        ipAddress: req.ip,
      });

      return res.status(201).json({
        success: true,
        message: 'Complaint created successfully.',
        data: { complaint: sanitizeComplaintForUser(doc, req.user.roleCode) },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  async function listComplaints(req, res, next) {
    try {
      const role = String(req.user.roleCode || '').toUpperCase();
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));

      const filter = { is_deleted: false };
      if (req.query.status) {
        filter.status = req.query.status;
      }
      if (req.query.priority) {
        filter.priority = req.query.priority;
      }

      if (role === 'CITIZEN') {
        filter.citizen_id = req.user.userId;
      } else if (role === 'MUNICIPAL_STAFF') {
        filter.assigned_staff_id = req.user.userId;
      } else if (role === 'DEPARTMENT_OFFICER' && req.user.departmentId) {
        filter.department_id = req.user.departmentId;
      }

      const [items, total] = await Promise.all([
        ComplaintModel.find(filter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        ComplaintModel.countDocuments(filter),
      ]);

      return res.status(200).json({
        success: true,
        data: {
          complaints: items.map((c) => sanitizeComplaintForUser(c, role)),
          pagination: { page, limit, total },
        },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  async function getComplaintById(req, res, next) {
    try {
      const complaint = await ComplaintModel.findOne({ _id: req.params.id, is_deleted: false });
      if (!complaint) {
        return next(new AppError('Complaint not found.', 404, 'COMPLAINT_NOT_FOUND'));
      }

      if (!canViewComplaint(complaint, req.user)) {
        return next(
          new AppError('Access denied: you do not own or manage this complaint.', 403, 'FORBIDDEN')
        );
      }

      return res.status(200).json({
        success: true,
        data: { complaint: sanitizeComplaintForUser(complaint, req.user.roleCode) },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  async function updateComplaint(req, res, next) {
    try {
      const complaint = await ComplaintModel.findOne({ _id: req.params.id, is_deleted: false });
      if (!complaint) {
        return next(new AppError('Complaint not found.', 404, 'COMPLAINT_NOT_FOUND'));
      }

      if (complaint.feedback_locked) {
        return next(
          new AppError(
            'Complaint is locked after feedback submission and cannot be modified.',
            409,
            'COMPLAINT_LOCKED'
          )
        );
      }

      const role = String(req.user.roleCode || '').toUpperCase();
      const isAdmin = ['ADMIN', 'ADMINISTRATOR', 'SUPER_ADMIN'].includes(role);
      const isOfficer =
        role === 'DEPARTMENT_OFFICER' &&
        (!complaint.department_id || String(complaint.department_id) === String(req.user.departmentId));
      const isAssignedStaff =
        role === 'MUNICIPAL_STAFF' &&
        String(complaint.assigned_staff_id) === String(req.user.userId);
      const isOwner = String(complaint.citizen_id) === String(req.user.userId);

      if (!isAdmin && !isOfficer && !isAssignedStaff && !isOwner) {
        return next(
          new AppError(
            'Access denied: resource ownership validation failed for complaint update.',
            403,
            'FORBIDDEN'
          )
        );
      }

      if (role === 'CITIZEN') {
        if (complaint.status !== 'submitted') {
          return next(
            new AppError(
              'Citizens can only edit complaints while status is submitted.',
              403,
              'FORBIDDEN'
            )
          );
        }
        if (req.body.status || req.body.officerNote || req.body.resolutionProofIds) {
          return next(
            new AppError(
              'Citizens are not permitted to modify workflow status or officer notes.',
              403,
              'FORBIDDEN'
            )
          );
        }
      }

      const oldStatus = complaint.status;
      if (req.body.title !== undefined) complaint.title = req.body.title;
      if (req.body.description !== undefined) complaint.description = req.body.description;
      if (req.body.priority !== undefined) complaint.priority = req.body.priority;
      if (req.body.publicNote !== undefined) complaint.public_note = req.body.publicNote;
      if (req.body.officerNote !== undefined && isStaffOrHigher(role)) {
        complaint.officer_note = req.body.officerNote;
      }
      if (req.body.resolutionProofIds !== undefined && isStaffOrHigher(role)) {
        complaint.resolution_proof_ids = req.body.resolutionProofIds;
      }
      if (req.body.status !== undefined && isStaffOrHigher(role)) {
        complaint.status = req.body.status;
        complaint.status_history.push({
          old_status: oldStatus,
          new_status: req.body.status,
          changed_by: req.user.userId,
          changed_at: new Date(),
          remarks: req.body.publicNote || 'Status updated.',
        });
      }

      await complaint.save();

      await auditFn({
        actorUserId: req.user.userId,
        actorRole: role,
        module: 'complaints',
        action: 'update_complaint',
        method: req.method,
        endpoint: req.originalUrl,
        resourceType: 'complaint',
        resourceId: String(complaint._id),
        statusCode: 200,
        requestId: req.id,
        correlationId: req.correlationId,
        ipAddress: req.ip,
      });

      return res.status(200).json({
        success: true,
        message: 'Complaint updated successfully.',
        data: { complaint: sanitizeComplaintForUser(complaint, role) },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  async function assignComplaint(req, res, next) {
    try {
      const complaint = await ComplaintModel.findOne({ _id: req.params.id, is_deleted: false });
      if (!complaint) {
        return next(new AppError('Complaint not found.', 404, 'COMPLAINT_NOT_FOUND'));
      }

      const { assignedStaffId, departmentId, remarks } = req.body;
      const oldStatus = complaint.status;

      complaint.assigned_staff_id = assignedStaffId;
      if (departmentId) {
        complaint.department_id = departmentId;
      }
      if (complaint.status === 'submitted') {
        complaint.status = 'assigned';
      }
      complaint.status_history.push({
        old_status: oldStatus,
        new_status: complaint.status,
        changed_by: req.user.userId,
        changed_at: new Date(),
        remarks: remarks || `Assigned to staff ${assignedStaffId}.`,
      });

      await complaint.save();

      await auditFn({
        actorUserId: req.user.userId,
        actorRole: req.user.roleCode,
        module: 'complaints',
        action: 'assign_complaint',
        method: req.method,
        endpoint: req.originalUrl,
        resourceType: 'complaint',
        resourceId: String(complaint._id),
        metadata: { assignedStaffId, departmentId: departmentId || null },
        statusCode: 200,
        requestId: req.id,
        correlationId: req.correlationId,
        ipAddress: req.ip,
      });

      return res.status(200).json({
        success: true,
        message: 'Complaint assigned successfully.',
        data: { complaint: sanitizeComplaintForUser(complaint, req.user.roleCode) },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  return {
    createComplaint,
    listComplaints,
    getComplaintById,
    updateComplaint,
    assignComplaint,
  };
}

module.exports = {
  generateComplaintNumber,
  canViewComplaint,
  createComplaintController,
  ...createComplaintController(),
};
