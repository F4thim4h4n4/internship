'use strict';

/**
 * @file backend/src/routes/admin.routes.js
 * @description Administrative configuration, department, SLA, and role management routes (TASK-BE-016).
 */

const express = require('express');
const { z } = require('zod');
const controller = require('../controllers/admin.controller');
const { authenticate } = require('../middleware/authenticate');
const { authorizePermissions } = require('../middleware/authorize');
const { validate } = require('../middleware/validate');

const createDeptSchema = z.object({
  code: z.string().trim().min(2).max(20),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional(),
  slaHours: z.number().int().min(1).max(720).optional(),
});

const updateDeptSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(500).optional(),
    slaHours: z.number().int().min(1).max(720).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one field must be provided for update.',
  });

const upsertSettingSchema = z.object({
  value: z.union([z.string(), z.number(), z.boolean(), z.record(z.string(), z.unknown())]),
  description: z.string().trim().max(300).optional(),
});

const assignRoleSchema = z.object({
  roleCode: z.string().trim().min(2).max(40),
  departmentId: z.string().trim().nullable().optional(),
});

function createAdminRouter(ctrl = controller) {
  const router = express.Router();

  router.use(authenticate);

  router.get('/departments', authorizePermissions('admin:manage_departments'), ctrl.listDepartments);
  router.post(
    '/departments',
    authorizePermissions('admin:manage_departments'),
    validate({ body: createDeptSchema }),
    ctrl.createDepartment
  );
  router.patch(
    '/departments/:id',
    authorizePermissions('admin:manage_departments'),
    validate({ body: updateDeptSchema }),
    ctrl.updateDepartment
  );

  router.get('/settings', authorizePermissions('admin:manage_settings'), ctrl.listSystemConfigs);
  router.put(
    '/settings/:key',
    authorizePermissions('admin:manage_settings'),
    validate({ body: upsertSettingSchema }),
    ctrl.upsertSystemConfig
  );

  router.patch(
    '/users/:userId/role',
    authorizePermissions('admin:assign_roles'),
    validate({ body: assignRoleSchema }),
    ctrl.assignUserRole
  );

  return router;
}

module.exports = createAdminRouter();
module.exports.createAdminRouter = createAdminRouter;
