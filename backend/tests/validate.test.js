'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { invokeApp } = require('./helpers/invokeApp');
const { validate } = require('../src/middleware/validate');
const { registerSchema, loginSchema } = require('../src/validators/auth.validator');
const {
  createComplaintSchema,
  complaintIdParamsSchema,
  listComplaintsQuerySchema,
} = require('../src/validators/complaint.validator');
const { errorHandler } = require('../src/middleware/errorHandler');

describe('TASK-BE-011: Validation middleware', () => {
  function buildValidationApp() {
    const app = express();
    app.use(express.json());

    app.post('/register', validate({ body: registerSchema }), (req, res) => {
      res.status(200).json({ body: req.body });
    });

    app.post('/login', validate({ body: loginSchema }), (req, res) => {
      res.status(200).json({ body: req.body });
    });

    app.post('/complaints', validate({ body: createComplaintSchema }), (req, res) => {
      res.status(201).json({ body: req.body });
    });

    app.get(
      '/complaints/:id',
      validate({ params: complaintIdParamsSchema, query: listComplaintsQuerySchema }),
      (req, res) => {
        res.status(200).json({ params: req.params, query: req.query });
      }
    );

    app.use(errorHandler);
    return app;
  }

  it('strips unrecognized and unauthorized privilege-escalation fields from req.body', async () => {
    const app = buildValidationApp();

    const res = await invokeApp(app, {
      method: 'POST',
      url: '/register',
      body: {
        name: 'Citizen User',
        email: '  CITIZEN@example.com ',
        password: 'StrongPassword123',
        role: 'SuperAdmin',
        isActive: true,
        unexpectedField: 'hack',
      },
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.body.email, 'citizen@example.com');
    assert.equal(res.body.body.role, undefined);
    assert.equal(res.body.body.isActive, undefined);
    assert.equal(res.body.body.unexpectedField, undefined);
  });

  it('rejects invalid registration/complaint inputs with structured 400 validation errors', async () => {
    const app = buildValidationApp();

    const res = await invokeApp(app, {
      method: 'POST',
      url: '/complaints',
      body: {
        title: 'Bad',
        description: 'Short',
        category: 'W',
        location: { type: 'Point', coordinates: [200, 12] },
      },
    });

    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.ok(Array.isArray(res.body.error.details));
    assert.ok(res.body.error.details.length >= 3);
  });

  it('blocks NoSQL $ operator injection keys in request payloads', async () => {
    const app = buildValidationApp();

    const res = await invokeApp(app, {
      method: 'POST',
      url: '/login',
      body: {
        email: { $ne: null },
        password: 'password123',
      },
    });

    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'UNSAFE_INPUT_REJECTED');
  });

  it('validates route params and query filters while stripping unknown query keys', async () => {
    const app = buildValidationApp();

    const res = await invokeApp(app, {
      method: 'GET',
      url: '/complaints/507f1f77bcf86cd799439011?status=submitted&page=2&extra=ignore',
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.params.id, '507f1f77bcf86cd799439011');
    assert.equal(res.body.query.status, 'submitted');
    assert.equal(res.body.query.page, 2);
    assert.equal(res.body.query.extra, undefined);
  });
});
