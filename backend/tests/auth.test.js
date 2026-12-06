'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const express = require('express');
const { invokeApp } = require('./helpers/invokeApp');
const { createAuthController, getSaltRounds, MIN_BCRYPT_ROUNDS } = require('../src/controllers/auth.controller');
const { createAuthRouter } = require('../src/routes/auth.routes');
const { errorHandler } = require('../src/middleware/errorHandler');
const { requestContextMiddleware } = require('../src/middleware/httpLogger');

describe('TASK-BE-004: Authentication signup & login APIs', () => {
  const originalSecret = process.env.JWT_SECRET;

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-auth-secret-key-with-at-least-32-chars';
  });

  afterEach(() => {
    process.env.JWT_SECRET = originalSecret;
  });
  function buildMockAuthApp() {
    const users = [];
    const citizenRoleId = '507f1f77bcf86cd799439011';

    const mockUserModel = {
      findOne(query) {
        const found = users.find((u) => u.email === query.email) || null;
        return {
          lean: async () => (found ? { ...found } : null),
          populate: async () => (found ? { ...found, role: { _id: citizenRoleId, name: 'Citizen', code: 'CITIZEN' } } : null),
        };
      },
      async create(doc) {
        const created = {
          _id: '507f1f77bcf86cd799439099',
          ...doc,
          toJSON() {
            const copy = { ...this };
            delete copy.passwordHash;
            return copy;
          },
        };
        users.push(created);
        return created;
      },
    };

    const controller = createAuthController({
      UserModel: mockUserModel,
      resolveCitizenRoleId: async () => citizenRoleId,
    });

    const app = express();
    app.use(requestContextMiddleware);
    app.use(express.json());
    app.use('/api/v1/auth', createAuthRouter(controller));
    app.use(errorHandler);
    return { app, users };
  }

  it('enforces bcrypt salt rounds >= 10', () => {
    assert.ok(getSaltRounds() >= MIN_BCRYPT_ROUNDS);
  });

  it('registers a new citizen with bcrypt passwordHash and strips passwordHash from response', async () => {
    const { app, users } = buildMockAuthApp();

    const res = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/register',
      body: {
        name: 'Ameen Citizen',
        email: 'ameen@kottakkal.gov.in',
        password: 'StrongPassword#2026',
      },
    });

    assert.equal(res.status, 201);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.user.email, 'ameen@kottakkal.gov.in');
    assert.equal(res.body.data.user.passwordHash, undefined);
    assert.ok(users[0].passwordHash.startsWith('$2'));
    assert.ok(await bcrypt.compare('StrongPassword#2026', users[0].passwordHash));
  });

  it('rejects duplicate email registration with 409', async () => {
    const { app } = buildMockAuthApp();

    await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/register',
      body: {
        name: 'Ameen Citizen',
        email: 'ameen@kottakkal.gov.in',
        password: 'StrongPassword#2026',
      },
    });

    const dupRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/register',
      body: {
        name: 'Ameen Duplicate',
        email: 'ameen@kottakkal.gov.in',
        password: 'StrongPassword#2026',
      },
    });

    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.body.error.code, 'EMAIL_ALREADY_EXISTS');
  });

  it('logs in registered user with valid credentials and rejects wrong password with 401', async () => {
    const { app } = buildMockAuthApp();

    await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/register',
      body: {
        name: 'Ameen Citizen',
        email: 'ameen@kottakkal.gov.in',
        password: 'StrongPassword#2026',
      },
    });

    const badLogin = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/login',
      body: {
        email: 'ameen@kottakkal.gov.in',
        password: 'WrongPassword',
      },
    });
    assert.equal(badLogin.status, 401);

    const goodLogin = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/login',
      body: {
        email: 'ameen@kottakkal.gov.in',
        password: 'StrongPassword#2026',
      },
    });
    assert.equal(goodLogin.status, 200);
    assert.equal(goodLogin.body.success, true);
    assert.equal(goodLogin.body.data.user.passwordHash, undefined);
  });
});
