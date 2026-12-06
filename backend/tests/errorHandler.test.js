'use strict';

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { invokeApp } = require('./helpers/invokeApp');
const AppError = require('../src/utils/AppError');
const { notFoundHandler, errorHandler, normalizeError } = require('../src/middleware/errorHandler');
const { requestContextMiddleware } = require('../src/middleware/httpLogger');

describe('TASK-BE-010: Centralized error handler middleware', () => {
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
  });

  function buildTestApp() {
    const app = express();
    app.use(requestContextMiddleware);
    app.get('/boom', () => {
      throw new Error('Sensitive DB connection string leaked in error');
    });
    app.get('/app-error', () => {
      throw new AppError('Complaint not found', 404, 'COMPLAINT_NOT_FOUND');
    });
    app.use(notFoundHandler);
    app.use(errorHandler);
    return app;
  }

  it('redacts stack traces and internal 500 messages in production', async () => {
    process.env.NODE_ENV = 'production';
    const app = buildTestApp();

    const res = await invokeApp(app, { method: 'GET', url: '/boom' });

    assert.equal(res.status, 500);
    assert.equal(res.body.success, false);
    assert.equal(res.body.error.code, 'INTERNAL_ERROR');
    assert.equal(res.body.error.stack, undefined);
    assert.doesNotMatch(res.body.error.message, /Sensitive DB/);
  });

  it('includes stack trace in non-production environments for 500 errors', async () => {
    process.env.NODE_ENV = 'development';
    const app = buildTestApp();

    const res = await invokeApp(app, { method: 'GET', url: '/boom' });

    assert.equal(res.status, 500);
    assert.ok(res.body.error.stack);
    assert.match(res.body.error.message, /Sensitive DB/);
  });

  it('returns uniform JSON for AppError and normalizes Mongoose/JWT errors', async () => {
    process.env.NODE_ENV = 'production';
    const app = buildTestApp();

    const res = await invokeApp(app, { method: 'GET', url: '/app-error' });
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'COMPLAINT_NOT_FOUND');
    assert.equal(res.body.error.message, 'Complaint not found');

    assert.equal(normalizeError({ code: 11000, keyValue: { email: 'a@b.com' } }).statusCode, 409);
    assert.equal(normalizeError({ name: 'CastError', path: 'id' }).statusCode, 400);
    assert.equal(normalizeError({ name: 'TokenExpiredError' }).statusCode, 401);
  });
});
