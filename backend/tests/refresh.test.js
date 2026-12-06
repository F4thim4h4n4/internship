'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const express = require('express');
const cookieParser = require('cookie-parser');
const { invokeApp } = require('./helpers/invokeApp');
const { createAuthController, buildRefreshCookieOptions } = require('../src/controllers/auth.controller');
const { createAuthRouter } = require('../src/routes/auth.routes');
const { errorHandler } = require('../src/middleware/errorHandler');
const { requestContextMiddleware } = require('../src/middleware/httpLogger');

describe('TASK-BE-006: Rotating refresh token API and secure cookie transport', () => {
  const originalEnv = process.env.NODE_ENV;
  const originalSecret = process.env.JWT_SECRET;

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-refresh-secret-key-at-least-32-chars';
  });

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    process.env.JWT_SECRET = originalSecret;
  });

  it('configures HttpOnly, Secure, and SameSite=None cookie tags in production', () => {
    process.env.NODE_ENV = 'production';
    const opts = buildRefreshCookieOptions();

    assert.equal(opts.httpOnly, true);
    assert.equal(opts.secure, true);
    assert.equal(opts.sameSite, 'none');
    assert.equal(opts.path, '/api/v1/auth');
  });

  it('issues refresh cookie on login, rotates token on /refresh, and blocks reuse of old token', async () => {
    process.env.NODE_ENV = 'production';
    const passwordHash = await bcrypt.hash('StrongPass#123', 10);
    const mockUser = {
      _id: '507f1f77bcf86cd799439055',
      name: 'Citizen Ali',
      email: 'ali@kottakkal.gov.in',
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
          async save() {
            return this;
          },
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
      body: { email: 'ali@kottakkal.gov.in', password: 'StrongPass#123' },
    });

    assert.equal(loginRes.status, 200);
    const setCookie1 = String(loginRes.headers['set-cookie']);
    assert.match(setCookie1, /HttpOnly/i);
    assert.match(setCookie1, /Secure/i);
    assert.match(setCookie1, /SameSite=None/i);

    const firstToken = setCookie1.match(/refreshToken=([^;]+)/)[1];

    const refreshRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: { cookie: `refreshToken=${firstToken}` },
    });

    assert.equal(refreshRes.status, 200);
    assert.ok(refreshRes.body.data.accessToken);
    const setCookie2 = String(refreshRes.headers['set-cookie']);
    const rotatedToken = setCookie2.match(/refreshToken=([^;]+)/)[1];
    assert.notEqual(rotatedToken, firstToken);

    // Replay the old token -> must trigger reuse detection and revoke family
    const replayRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: { cookie: `refreshToken=${firstToken}` },
    });

    assert.equal(replayRes.status, 401);
    assert.equal(replayRes.body.error.code, 'REFRESH_TOKEN_REUSED');
    assert.ok(sessions.every((s) => s.revoked_at !== null));
  });
});
