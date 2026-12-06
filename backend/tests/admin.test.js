'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { invokeApp } = require('./helpers/invokeApp');
const { signAccessToken } = require('../src/utils/jwt');
const { createAdminController } = require('../src/controllers/admin.controller');
const { createAdminRouter } = require('../src/routes/admin.routes');
const { errorHandler } = require('../src/middleware/errorHandler');
const { requestContextMiddleware } = require('../src/middleware/httpLogger');

describe('TASK-BE-016: Admin department, SLA settings, and role allocation APIs', () => {
  const originalSecret = process.env.JWT_SECRET;

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-admin-secret-key-at-least-32-chars!!';
  });

  afterEach(() => {
    process.env.JWT_SECRET = originalSecret;
  });

  function buildAdminApp() {
    const depts = [];
    const settings = new Map();
    const users = [
      {
        _id: 'user_staff_1',
        role: 'role_citizen',
        department: null,
        async save() {
          return this;
        },
      },
    ];

    const controller = createAdminController({
      DepartmentModel: {
        find: () => ({ sort: () => ({ lean: async () => depts }) }),
        async findOne(filter) {
          return depts.find((d) => d.code === filter.code || String(d._id) === String(filter._id)) || null;
        },
        async create(doc) {
          const item = { _id: `dept_${depts.length + 1}`, ...doc };
          depts.push(item);
          return item;
        },
      },
      SystemConfigModel: {
        find: () => ({ sort: () => ({ lean: async () => Array.from(settings.values()) }) }),
        async findOneAndUpdate(filter, update) {
          const record = { key: filter.key, ...update.$set };
          settings.set(filter.key, record);
          return record;
        },
      },
      UserModel: {
        async findOne(filter) {
          return users.find((u) => String(u._id) === String(filter._id)) || null;
        },
      },
      RoleModel: {
        async findOne(filter) {
          return filter.code === 'DEPARTMENT_OFFICER'
            ? { _id: 'role_officer', code: 'DEPARTMENT_OFFICER' }
            : null;
        },
      },
      recordAuditEvent: async () => ({}),
    });

    const app = express();
    app.use(requestContextMiddleware);
    app.use(express.json());
    app.use('/api/v1/admin', createAdminRouter(controller));
    app.use(errorHandler);
    return app;
  }

  it('blocks non-admin access and allows admin to manage departments, SLA settings, and roles', async () => {
    const app = buildAdminApp();
    const citizenToken = signAccessToken({
      _id: 'cit_1',
      name: 'Citizen',
      role: { _id: '1', code: 'CITIZEN' },
    });
    const adminToken = signAccessToken({
      _id: 'adm_1',
      name: 'Admin',
      role: { _id: '4', code: 'ADMIN' },
    });

    const denied = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/admin/departments',
      headers: { authorization: `Bearer ${citizenToken}` },
      body: { code: 'WATER', name: 'Water Supply', slaHours: 24 },
    });
    assert.equal(denied.status, 403);

    const deptRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/admin/departments',
      headers: { authorization: `Bearer ${adminToken}` },
      body: { code: 'WATER', name: 'Water Supply', slaHours: 24 },
    });
    assert.equal(deptRes.status, 201);
    assert.equal(deptRes.body.data.department.sla_hours, 24);

    const settingRes = await invokeApp(app, {
      method: 'PUT',
      url: '/api/v1/admin/settings/DEFAULT_SLA_HOURS',
      headers: { authorization: `Bearer ${adminToken}` },
      body: { value: 48, description: 'Default complaint SLA window' },
    });
    assert.equal(settingRes.status, 200);
    assert.equal(settingRes.body.data.setting.value, 48);

    const roleRes = await invokeApp(app, {
      method: 'PATCH',
      url: '/api/v1/admin/users/user_staff_1/role',
      headers: { authorization: `Bearer ${adminToken}` },
      body: { roleCode: 'DEPARTMENT_OFFICER', departmentId: 'dept_1' },
    });
    assert.equal(roleRes.status, 200);
    assert.equal(roleRes.body.data.roleCode, 'DEPARTMENT_OFFICER');
  });
});
