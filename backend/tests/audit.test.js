'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { invokeApp } = require('./helpers/invokeApp');
const { createAuditService, GENESIS_HASH } = require('../src/services/audit.service');
const { auditRouteAccess } = require('../src/middleware/auditMiddleware');
const { createAuditController } = require('../src/controllers/audit.controller');
const { createAuditRouter } = require('../src/routes/audit.routes');
const { signAccessToken } = require('../src/utils/jwt');
const { errorHandler } = require('../src/middleware/errorHandler');
const { requestContextMiddleware } = require('../src/middleware/httpLogger');

describe('TASK-BE-009: Audit logging service and middleware', () => {
  it('writes hash-chained audit records and redacts sensitive metadata', async () => {
    const records = [];
    const mockAuditModel = {
      findOne() {
        return {
          sort() {
            return {
              lean: async () => (records.length ? records[records.length - 1] : null),
            };
          },
        };
      },
      async create(doc) {
        records.push(doc);
        return doc;
      },
    };

    const service = createAuditService({ AuditModel: mockAuditModel });

    const first = await service.recordAuditEvent({
      actorUserId: 'user_1',
      actorRole: 'ADMIN',
      module: 'admin',
      action: 'update_sla',
      method: 'PATCH',
      endpoint: '/api/v1/admin/sla',
      metadata: { password: 'secret', aadhaar: '1234-5678-9012', note: 'Ref 1234-5678-9012' },
    });

    const second = await service.recordAuditEvent({
      actorUserId: 'user_1',
      actorRole: 'ADMIN',
      module: 'admin',
      action: 'assign_role',
      method: 'POST',
      endpoint: '/api/v1/admin/roles',
    });

    assert.equal(first.previous_hash, GENESIS_HASH);
    assert.equal(first.metadata.password, '[REDACTED]');
    assert.equal(first.metadata.aadhaar, '[REDACTED]');
    assert.equal(first.metadata.note, 'Ref XXXX-XXXX-XXXX');
    assert.equal(second.previous_hash, first.event_hash);
    assert.notEqual(second.event_hash, first.event_hash);
  });

  it('hooks route finish event to capture userId, method, endpoint, and status', async () => {
    const captured = [];
    const app = express();
    app.use(requestContextMiddleware);
    app.use((req, _res, next) => {
      req.user = { userId: 'staff_42', roleCode: 'MUNICIPAL_STAFF' };
      next();
    });
    app.post(
      '/complaints/:id/resolve',
      auditRouteAccess('complaints', 'resolve', {
        auditRecorder: async (evt) => {
          captured.push(evt);
        },
      }),
      (_req, res) => res.status(200).json({ success: true })
    );

    const res = await invokeApp(app, { method: 'POST', url: '/complaints/abc123/resolve' });
    assert.equal(res.status, 200);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].actorUserId, 'staff_42');
    assert.equal(captured[0].method, 'POST');
    assert.equal(captured[0].endpoint, '/complaints/abc123/resolve');
    assert.equal(captured[0].outcome, 'success');
  });

  it('restricts GET /api/v1/audit-logs to Admin and System Auditor roles', async () => {
    process.env.JWT_SECRET = 'test-audit-secret-key-with-at-least-32-chars';
    const mockAuditModel = {
      find() {
        return {
          sort() {
            return {
              skip() {
                return {
                  limit() {
                    return { lean: async () => [{ action: 'login' }] };
                  },
                };
              },
            };
          },
        };
      },
      countDocuments: async () => 1,
    };

    const app = express();
    app.use(requestContextMiddleware);
    app.use('/api/v1/audit-logs', createAuditRouter(createAuditController({ AuditModel: mockAuditModel })));
    app.use(errorHandler);

    const citizenToken = signAccessToken({ _id: '1', name: 'C', role: { _id: 'r1', code: 'CITIZEN' } });
    const auditorToken = signAccessToken({ _id: '2', name: 'A', role: { _id: 'r2', code: 'SYSTEM_AUDITOR' } });

    const denied = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1/audit-logs',
      headers: { authorization: `Bearer ${citizenToken}` },
    });
    assert.equal(denied.status, 403);

    const allowed = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1/audit-logs',
      headers: { authorization: `Bearer ${auditorToken}` },
    });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.body.data.logs.length, 1);
  });
});
