'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { invokeApp } = require('./helpers/invokeApp');
const { createRateLimiter } = require('../src/middleware/rateLimiter');
const { requestContextMiddleware } = require('../src/middleware/httpLogger');

describe('TASK-BE-018: Rate limiting middleware', () => {
  it('allows requests under threshold and blocks excessive requests with 429', async () => {
    const app = express();
    app.set('trust proxy', 1);
    app.use(requestContextMiddleware);

    const testLimiter = createRateLimiter({
      windowMs: 60 * 1000,
      max: 2,
      limiterName: 'test-auth',
      message: 'Rate limit test triggered',
    });

    app.post('/auth/login', testLimiter, (_req, res) => {
      res.status(200).json({ success: true });
    });

    const r1 = await invokeApp(app, { method: 'POST', url: '/auth/login', remoteAddress: '10.0.0.5' });
    const r2 = await invokeApp(app, { method: 'POST', url: '/auth/login', remoteAddress: '10.0.0.5' });
    const r3 = await invokeApp(app, { method: 'POST', url: '/auth/login', remoteAddress: '10.0.0.5' });
    const rOtherIp = await invokeApp(app, { method: 'POST', url: '/auth/login', remoteAddress: '10.0.0.6' });

    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 429);
    assert.equal(r3.body.success, false);
    assert.equal(r3.body.error.code, 'RATE_LIMIT_EXCEEDED');
    assert.equal(rOtherIp.status, 200);
  });
});
