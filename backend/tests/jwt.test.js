'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const express = require('express');
const jwt = require('jsonwebtoken');
const { invokeApp } = require('./helpers/invokeApp');
const { signAccessToken, verifyAccessToken } = require('../src/utils/jwt');
const { authenticate } = require('../src/middleware/authenticate');
const { createAuthController } = require('../src/controllers/auth.controller');
const { createAuthRouter } = require('../src/routes/auth.routes');
const { errorHandler } = require('../src/middleware/errorHandler');
const { requestContextMiddleware } = require('../src/middleware/httpLogger');

describe('TASK-BE-005: JWT access token issuance and verification middleware', () => {
  const originalSecret = process.env.JWT_SECRET;
  const originalExpiry = process.env.JWT_EXPIRES_IN;

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-jwt-secret-key-with-at-least-32-chars';
    delete process.env.JWT_EXPIRES_IN;
  });

  afterEach(() => {
    process.env.JWT_SECRET = originalSecret;
    if (originalExpiry === undefined) {
      delete process.env.JWT_EXPIRES_IN;
    } else {
      process.env.JWT_EXPIRES_IN = originalExpiry;
    }
  });

  it('signs access token with userId, role, name, departmentId and 15-minute expiry', () => {
    const token = signAccessToken({
      _id: '507f1f77bcf86cd799439011',
      name: 'Officer Ravi',
      role: { _id: '507f1f77bcf86cd799439012', code: 'DEPARTMENT_OFFICER' },
      departmentId: '507f1f77bcf86cd799439013',
    });

    const decoded = verifyAccessToken(token);
    assert.equal(decoded.userId, '507f1f77bcf86cd799439011');
    assert.equal(decoded.name, 'Officer Ravi');
    assert.equal(decoded.role, '507f1f77bcf86cd799439012');
    assert.equal(decoded.roleCode, 'DEPARTMENT_OFFICER');
    assert.equal(decoded.departmentId, '507f1f77bcf86cd799439013');
    assert.equal(decoded.exp - decoded.iat, 900); // 15 minutes
  });

  it('issues JWT on login and authenticates /api/v1/auth/me with Bearer token', async () => {
    const passwordHash = await bcrypt.hash('StrongPass#123', 10);
    const mockUser = {
      _id: '507f1f77bcf86cd799439055',
      name: 'Staff Priya',
      email: 'priya@kottakkal.gov.in',
      passwordHash,
      role: { _id: '507f1f77bcf86cd799439066', code: 'MUNICIPAL_STAFF', name: 'Municipal Staff' },
      departmentId: '507f1f77bcf86cd799439077',
      isActive: true,
      toJSON() {
        return { _id: this._id, name: this.name, email: this.email, role: this.role };
      },
    };

    const mockUserModel = {
      findOne: () => ({
        lean: async () => mockUser,
        populate: async () => mockUser,
      }),
    };

    const controller = createAuthController({ UserModel: mockUserModel });
    const app = express();
    app.use(requestContextMiddleware);
    app.use(express.json());
    app.use('/api/v1/auth', createAuthRouter(controller));
    app.use(errorHandler);

    const loginRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/login',
      body: { email: 'priya@kottakkal.gov.in', password: 'StrongPass#123' },
    });

    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.data.expiresIn, '15m');
    assert.ok(loginRes.body.data.accessToken);

    const meRes = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${loginRes.body.data.accessToken}` },
    });

    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.data.user.userId, '507f1f77bcf86cd799439055');
    assert.equal(meRes.body.data.user.departmentId, '507f1f77bcf86cd799439077');
  });

  it('rejects missing or expired JWT tokens with 401', async () => {
    const app = express();
    app.use(requestContextMiddleware);
    app.get('/protected', authenticate, (_req, res) => res.json({ ok: true }));
    app.use(errorHandler);

    const missingRes = await invokeApp(app, { method: 'GET', url: '/protected' });
    assert.equal(missingRes.status, 401);
    assert.equal(missingRes.body.error.code, 'AUTHENTICATION_REQUIRED');

    const expiredToken = jwt.sign(
      { userId: '123', roleCode: 'CITIZEN' },
      process.env.JWT_SECRET,
      { expiresIn: -10, issuer: 'kottakkal-smas-api' }
    );
    const expiredRes = await invokeApp(app, {
      method: 'GET',
      url: '/protected',
      headers: { authorization: `Bearer ${expiredToken}` },
    });
    assert.equal(expiredRes.status, 401);
    assert.equal(expiredRes.body.error.code, 'TOKEN_EXPIRED');
  });
});
