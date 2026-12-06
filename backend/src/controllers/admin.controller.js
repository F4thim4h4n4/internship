'use strict';

/**
 * @file backend/src/controllers/admin.controller.js
 * @description Administrative configuration, department, SLA, and role allocation controller (TASK-BE-016).
 */

const mongoose = require('mongoose');
const Department = require('../models/Department');
const SystemConfig = require('../models/SystemConfig');
const User = require('../../models/User');
const AppError = require('../utils/AppError');
const { ROLE_CODES } = require('../config/rbacPolicy');
const { recordAuditEvent } = require('../services/audit.service');

const Role =
  mongoose.models.Role ||
  mongoose.model(
    'Role',
    new mongoose.Schema({ code: { type: String, required: true, unique: true }, name: String })
  );

function createAdminController(deps = {}) {
  const DepartmentModel = deps.DepartmentModel || Department;
  const SystemConfigModel = deps.SystemConfigModel || SystemConfig;
  const UserModel = deps.UserModel || User;
  const RoleModel = deps.RoleModel || Role;
  const auditFn = deps.recordAuditEvent || recordAuditEvent;

  async function listDepartments(req, res, next) {
    try {
      const departments = await DepartmentModel.find({}).sort({ name: 1 }).lean();
      return res.status(200).json({
        success: true,
        data: { departments },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  async function createDepartment(req, res, next) {
    try {
      const { code, name, description, slaHours } = req.body;
      const existing = await DepartmentModel.findOne({ code: code.toUpperCase() });
      if (existing) {
        return next(new AppError('Department code already exists.', 409, 'DUPLICATE_DEPARTMENT'));
      }

      const department = await DepartmentModel.create({
        code: code.toUpperCase(),
        name,
        description: description || '',
        sla_hours: slaHours || 48,
      });

      await auditFn({
        actorUserId: req.user.userId,
        actorRole: req.user.roleCode,
        module: 'admin',
        action: 'create_department',
        method: req.method,
        endpoint: req.originalUrl,
        resourceType: 'Department',
        resourceId: String(department._id),
        statusCode: 201,
        requestId: req.id,
        correlationId: req.correlationId,
        ipAddress: req.ip,
        metadata: { code: department.code, slaHours: department.sla_hours },
      });

      return res.status(201).json({
        success: true,
        data: { department },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  async function updateDepartment(req, res, next) {
    try {
      const department = await DepartmentModel.findOne({ _id: req.params.id });
      if (!department) {
        return next(new AppError('Department not found.', 404, 'DEPARTMENT_NOT_FOUND'));
      }

      const { name, description, slaHours, isActive } = req.body;
      if (name !== undefined) department.name = name;
      if (description !== undefined) department.description = description;
      if (slaHours !== undefined) department.sla_hours = slaHours;
      if (isActive !== undefined) department.is_active = isActive;

      if (typeof department.save === 'function') {
        await department.save();
      }

      await auditFn({
        actorUserId: req.user.userId,
        actorRole: req.user.roleCode,
        module: 'admin',
        action: 'update_department',
        method: req.method,
        endpoint: req.originalUrl,
        resourceType: 'Department',
        resourceId: String(department._id),
        statusCode: 200,
        requestId: req.id,
        correlationId: req.correlationId,
        ipAddress: req.ip,
      });

      return res.status(200).json({
        success: true,
        data: { department },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  async function listSystemConfigs(req, res, next) {
    try {
      const settings = await SystemConfigModel.find({}).sort({ key: 1 }).lean();
      return res.status(200).json({
        success: true,
        data: { settings },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  async function upsertSystemConfig(req, res, next) {
    try {
      const key = String(req.params.key || '').trim();
      const { value, description } = req.body;

      const setting = await SystemConfigModel.findOneAndUpdate(
        { key },
        {
          $set: {
            key,
            value,
            description: description || '',
            updated_by: req.user.userId,
          },
        },
        { upsert: true, new: true }
      );

      await auditFn({
        actorUserId: req.user.userId,
        actorRole: req.user.roleCode,
        module: 'admin',
        action: 'upsert_system_config',
        method: req.method,
        endpoint: req.originalUrl,
        resourceType: 'SystemConfig',
        resourceId: key,
        statusCode: 200,
        requestId: req.id,
        correlationId: req.correlationId,
        ipAddress: req.ip,
        metadata: { key },
      });

      return res.status(200).json({
        success: true,
        data: { setting },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  async function assignUserRole(req, res, next) {
    try {
      const { userId } = req.params;
      const { roleCode, departmentId } = req.body;
      const normalizedRole = String(roleCode || '').trim().toUpperCase();

      if (!Object.values(ROLE_CODES).includes(normalizedRole)) {
        return next(new AppError('Invalid role code specified.', 400, 'INVALID_ROLE_CODE'));
      }

      const [user, role] = await Promise.all([
        UserModel.findOne({ _id: userId }),
        RoleModel.findOne({ code: normalizedRole }),
      ]);

      if (!user) {
        return next(new AppError('User not found.', 404, 'USER_NOT_FOUND'));
      }
      if (!role) {
        return next(new AppError('Role definition not found in database.', 404, 'ROLE_NOT_FOUND'));
      }

      user.role = role._id;
      if (departmentId !== undefined) {
        user.department = departmentId || null;
      }

      if (typeof user.save === 'function') {
        await user.save();
      }

      await auditFn({
        actorUserId: req.user.userId,
        actorRole: req.user.roleCode,
        module: 'admin',
        action: 'assign_user_role',
        method: req.method,
        endpoint: req.originalUrl,
        resourceType: 'User',
        resourceId: String(userId),
        statusCode: 200,
        requestId: req.id,
        correlationId: req.correlationId,
        ipAddress: req.ip,
        metadata: { targetUserId: String(userId), roleCode: normalizedRole },
      });

      return res.status(200).json({
        success: true,
        data: {
          userId: String(user._id),
          roleCode: normalizedRole,
          departmentId: user.department || null,
        },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  return {
    listDepartments,
    createDepartment,
    updateDepartment,
    listSystemConfigs,
    upsertSystemConfig,
    assignUserRole,
  };
}

module.exports = createAdminController();
module.exports.createAdminController = createAdminController;
