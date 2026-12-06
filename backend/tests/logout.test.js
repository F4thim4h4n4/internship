'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const express = require('express');
const cookieParser = require('cookie-parser');
const { invokeApp } = require('./helpers/invokeApp');
const { createAuthController } = require('../src/controllers/auth.controller');
const { createAuthRouter } = require('../src/routes/auth.routes');
const { errorHandler } = require('../src/middleware/errorHandler');
const { requestContextMiddleware } = require('../src/middleware/httpLogger');

describe('TASK-BE-007: Logout API and session revocation', () => {
  const originalEnv = process.env.NODE_ENV;
  const originalSecret = process.env.JWT_SECRET;

  beforeEach(() => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'test-logout-secret-key-at-least-32-chars';
  });

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    process.env.JWT_SECRET = originalSecret;
  });

  it('clears refresh cookie and revokes active session so refresh fails after logout', async () => {
    const passwordHash = await bcrypt.hash('StrongPass#123', 10);
    const mockUser = {
      _id: '507f1f77bcf86cd799439055',
      name: 'Citizen Fatima',
      email: 'fatima@kottakkal.gov.in',
      passwordHash,
      role: { _id: '507f1f77bcf86cd799439066', code: 'CITIZEN', name: 'Citizen' },
      isActive: true,
      toJSON() {
        return { _id: this._id, name: this.name, email: this.email };
      },
    };

    const sessions = [];
    let idSeq = 1;
    const mockSessionModel = {
      async create(doc) {
        const record = {
          _id: `sess_${idSeq++}`,
          revoked_at: null,
          revoke_reason: null,
          ...doc,
        };
        sessions.push(record);
        return record;
      },
      async findOne(query) {
        return sessions.find((s) => s.refresh_token_hash === query.refresh_token_hash) || null;
      },
      async updateMany(filter, update) {
        for (const s of sessions) {
          if (s.token_family_id === filter.token_family_id && s.revoked_at === null) {
            Object.assign(s, update.$set);
          }
        }
      },
    };

    const mockUserModel = {
      findOne: () => ({
        lean: async () => mockUser,
        populate: async () => mockUser,
      }),
      findById: () => ({
        populate: async () => mockUser,
      }),
    };

    const controller = createAuthController({
      UserModel: mockUserModel,
      AuthSessionModel: mockSessionModel,
    });

    const app = express();
    app.use(requestContextMiddleware);
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api/v1/auth', createAuthRouter(controller));
    app.use(errorHandler);

    const loginRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/login',
      body: { email: 'fatima@kottakkal.gov.in', password: 'StrongPass#123' },
    });

    const refreshToken = String(loginRes.headers['set-cookie']).match(/refreshToken=([^;]+)/)[1];

    const logoutRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { cookie: `refreshToken=${refreshToken}` },
    });

    assert.equal(logoutRes.status, 200);
    assert.equal(logoutRes.body.success, true);
    const clearedCookie = String(logoutRes.headers['set-cookie']);
    assert.match(clearedCookie, /refreshToken=;/);
    assert.equal(sessions[0].revoke_reason, 'USER_LOGOUT');

    // Verify refresh fails after logout
    const refreshAfterLogout = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: { cookie: `refreshToken=${refreshToken}` },
    });

    assert.equal(refreshAfterLogout.status, 401);
  });
});
