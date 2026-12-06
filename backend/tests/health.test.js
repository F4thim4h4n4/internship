'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { invokeApp } = require('./helpers/invokeApp');
const { createApp } = require('../src/app');
const { createHealthController } = require('../src/controllers/health.controller');
const { requestContextMiddleware } = require('../src/middleware/httpLogger');

describe('TASK-BE-019: Health check and diagnostics endpoints', () => {
  it('returns 200 on /healthz liveness probe', async () => {
    const app = createApp({ disableRateLimit: true });
    const res = await invokeApp(app, { method: 'GET', url: '/healthz' });

    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
    assert.equal(typeof res.body.uptimeSeconds, 'number');
  });

  it('returns 503 degraded status when MongoDB is disconnected and masks system paths', async () => {
    const controller = createHealthController({
      getDatabaseHealth: () => ({ connected: false, readyState: 0, stateLabel: 'disconnected', maxPoolSize: 10 }),
    });
    const app = express();
    app.use(requestContextMiddleware);
    app.get('/api/v1/health', controller.getSystemDiagnostics);

    const res = await invokeApp(app, { method: 'GET', url: '/api/v1/health' });

    assert.equal(res.status, 503);
    assert.equal(res.body.status, 'degraded');
    assert.equal(res.body.database.connected, false);
    assert.equal(res.body.database.maxPoolSize, 10);
    assert.equal(typeof res.body.memory.heapUsedMB, 'number');
    assert.equal(typeof res.body.uptimeSeconds, 'number');
    assert.doesNotMatch(JSON.stringify(res.body), /C:\\|\/Users\/|mongodb\+srv/i);
  });

  it('returns 200 healthy status when MongoDB is connected', async () => {
    const controller = createHealthController({
      getDatabaseHealth: () => ({ connected: true, readyState: 1, stateLabel: 'connected', maxPoolSize: 10 }),
    });
    const app = express();
    app.use(requestContextMiddleware);
    app.get('/api/v1/health', controller.getSystemDiagnostics);

    const res = await invokeApp(app, { method: 'GET', url: '/api/v1/health' });

    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'healthy');
    assert.equal(res.body.database.connected, true);
  });
});
