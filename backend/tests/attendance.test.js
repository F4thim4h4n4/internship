'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { invokeApp } = require('./helpers/invokeApp');
const { signAccessToken } = require('../src/utils/jwt');
const { createAttendanceController } = require('../src/controllers/attendance.controller');
const { createAttendanceRouter } = require('../src/routes/attendance.routes');
const { errorHandler } = require('../src/middleware/errorHandler');
const { requestContextMiddleware } = require('../src/middleware/httpLogger');

describe('TASK-BE-015: Staff attendance punch and biometric consent APIs', () => {
  const originalSecret = process.env.JWT_SECRET;

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-attendance-secret-key-at-least-32-chars';
  });

  afterEach(() => {
    process.env.JWT_SECRET = originalSecret;
  });

  function buildAttendanceApp() {
    const logs = [];
    const controller = createAttendanceController({
      AttendanceModel: {
        async create(doc) {
          const item = { _id: `att_${logs.length + 1}`, ...doc };
          logs.push(item);
          return item;
        },
        find: () => ({
          sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => logs }) }) }),
        }),
        countDocuments: async () => logs.length,
      },
      recordAuditEvent: async () => ({}),
    });

    const app = express();
    app.use(requestContextMiddleware);
    app.use(express.json());
    app.use('/api/v1/attendance', createAttendanceRouter(controller));
    app.use(errorHandler);
    return app;
  }

  it('blocks attendance punch without biometric consent and records valid verified punch', async () => {
    const app = buildAttendanceApp();
    const staffToken = signAccessToken({
      _id: '507f1f77bcf86cd799439021',
      name: 'Staff Member',
      role: { _id: '2', code: 'MUNICIPAL_STAFF' },
    });

    const noConsent = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/attendance/punch',
      headers: { authorization: `Bearer ${staffToken}` },
      body: {
        punchType: 'check_in',
        longitude: 75.991,
        latitude: 11.001,
        biometricConsent: false,
        faceVerified: true,
        faceConfidence: 0.94,
      },
    });
    assert.equal(noConsent.status, 403);
    assert.equal(noConsent.body.error.code, 'BIOMETRIC_CONSENT_REQUIRED');

    const okRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/attendance/punch',
      headers: { authorization: `Bearer ${staffToken}` },
      body: {
        punchType: 'check_in',
        longitude: 75.991,
        latitude: 11.001,
        biometricConsent: true,
        faceVerified: true,
        faceConfidence: 0.94,
      },
    });
    assert.equal(okRes.status, 201);
    assert.deepEqual(okRes.body.data.attendance.location.coordinates, [75.991, 11.001]);
    assert.equal(okRes.body.data.attendance.biometric_consent_verified, true);
  });
});
