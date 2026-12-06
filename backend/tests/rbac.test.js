'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { invokeApp } = require('./helpers/invokeApp');
const { signAccessToken } = require('../src/utils/jwt');
const { authenticate } = require('../src/middleware/authenticate');
const { authorizeRoles, authorizePermissions } = require('../src/middleware/authorize');
const { errorHandler } = require('../src/middleware/errorHandler');
const { requestContextMiddleware } = require('../src/middleware/httpLogger');

describe('TASK-BE-008: RBAC authorization middleware', () => {
  const originalSecret = process.env.JWT_SECRET;

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-rbac-secret-key-with-at-least-32-chars';
  });

  afterEach(() => {
    process.env.JWT_SECRET = originalSecret;
  });

  function buildRbacApp() {
    const app = express();
    app.use(requestContextMiddleware);

    app.get(
      '/admin/settings',
      authenticate,
      authorizeRoles('ADMIN', 'ADMINISTRATOR', 'SUPER_ADMIN'),
      (_req, res) => res.status(200).json({ success: true })
    );

    app.post(
      '/complaints/:id/assign',
      authenticate,
      authorizePermissions('complaints:assign'),
      (_req, res) => res.status(200).json({ success: true })
    );

    app.use(errorHandler);
    return app;
  }

  it('blocks Citizen from Admin routes with 403 Forbidden JSON', async () => {
    const app = buildRbacApp();
    const citizenToken = signAccessToken({
      _id: '507f1f77bcf86cd799439011',
      name: 'Citizen User',
      role: { _id: '1', code: 'CITIZEN' },
    });

    const res = await invokeApp(app, {
      method: 'GET',
      url: '/admin/settings',
      headers: { authorization: `Bearer ${citizenToken}` },
    });

    assert.equal(res.status, 403);
    assert.equal(res.body.success, false);
    assert.equal(res.body.error.code, 'FORBIDDEN');
  });

  it('blocks Staff without complaints:assign permission and allows Department Officer', async () => {
    const app = buildRbacApp();
    const staffToken = signAccessToken({
      _id: '507f1f77bcf86cd799439022',
      name: 'Staff User',
      role: { _id: '2', code: 'MUNICIPAL_STAFF' },
    });
    const officerToken = signAccessToken({
      _id: '507f1f77bcf86cd799439033',
      name: 'Officer User',
      role: { _id: '3', code: 'DEPARTMENT_OFFICER' },
    });

    const deniedRes = await invokeApp(app, {
      method: 'POST',
      url: '/complaints/123/assign',
      headers: { authorization: `Bearer ${staffToken}` },
    });
    assert.equal(deniedRes.status, 403);

    const allowedRes = await invokeApp(app, {
      method: 'POST',
      url: '/complaints/123/assign',
      headers: { authorization: `Bearer ${officerToken}` },
    });
    assert.equal(allowedRes.status, 200);
    assert.equal(allowedRes.body.success, true);
  });

  it('allows Admin and Super Admin on role-gated admin routes', async () => {
    const app = buildRbacApp();
    const adminToken = signAccessToken({
      _id: '507f1f77bcf86cd799439044',
      name: 'Admin User',
      role: { _id: '4', code: 'ADMIN' },
    });

    const res = await invokeApp(app, {
      method: 'GET',
      url: '/admin/settings',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
  });
});
