'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { invokeApp } = require('./helpers/invokeApp');
const { createApp } = require('../src/app');
const { buildCorsOptions } = require('../src/config/cors');

describe('TASK-BE-001: Express setup with Helmet, CORS, and JSON parsing', () => {
  const app = createApp({
    corsOptions: buildCorsOptions({
      corsOrigin: 'https://kottakkal.vercel.app',
      nodeEnv: 'production',
    }),
  });

  it('responds successfully on GET /api/v1 with Helmet security headers and trace IDs', async () => {
    const res = await invokeApp(app, { method: 'GET', url: '/api/v1' });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.service, 'kottakkal-backend');
    assert.ok(res.headers['x-request-id']);
    assert.ok(res.headers['x-correlation-id']);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['x-powered-by'], undefined);
  });

  it('allows approved CORS origin and returns Access-Control-Allow-Origin', async () => {
    const res = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1',
      headers: { origin: 'https://kottakkal.vercel.app' },
    });

    assert.equal(res.status, 200);
    assert.equal(res.headers['access-control-allow-origin'], 'https://kottakkal.vercel.app');
    assert.equal(res.headers['access-control-allow-credentials'], 'true');
  });

  it('blocks unauthorized CORS origins with 403', async () => {
    const res = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1',
      headers: { origin: 'https://unauthorized-origin.example.com' },
    });

    assert.equal(res.status, 403);
    assert.equal(res.body.success, false);
    assert.equal(res.body.error.code, 'CORS_ORIGIN_DENIED');
  });

  it('returns structured 404 JSON for unknown routes', async () => {
    const res = await invokeApp(app, { method: 'GET', url: '/api/v1/does-not-exist' });

    assert.equal(res.status, 404);
    assert.equal(res.body.success, false);
    assert.equal(res.body.error.code, 'NOT_FOUND');
  });
});
