'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { validateEnv } = require('../src/config/env');

describe('TASK-BE-003: Environment configuration validation', () => {
  it('loads and normalizes valid environment variables using MONGODB_URI', () => {
    const config = validateEnv({
      NODE_ENV: 'development',
      PORT: '5000',
      MONGODB_URI: 'mongodb+srv://user:pass@cluster.mongodb.net/municipality_db',
      JWT_SECRET: 'dev-secret-key-at-least-32-chars-long!!',
      BCRYPT_SALT_ROUNDS: '12',
    });

    assert.equal(config.port, 5000);
    assert.equal(config.nodeEnv, 'development');
    assert.equal(config.mongoUri, 'mongodb+srv://user:pass@cluster.mongodb.net/municipality_db');
    assert.equal(config.bcryptSaltRounds, 12);
    assert.equal(config.jwtExpiresIn, '15m');
  });

  it('accepts MONGO_URI alias when MONGODB_URI is absent', () => {
    const config = validateEnv({
      PORT: '8080',
      MONGO_URI: 'mongodb://127.0.0.1:27017/municipality_db',
      JWT_SECRET: 'another-valid-secret-key-32-chars-min',
    });

    assert.equal(config.port, 8080);
    assert.equal(config.mongoUri, 'mongodb://127.0.0.1:27017/municipality_db');
  });

  it('throws startup error when PORT is missing', () => {
    assert.throws(
      () =>
        validateEnv({
          MONGODB_URI: 'mongodb://127.0.0.1:27017/test',
          JWT_SECRET: 'secret',
        }),
      /PORT/
    );
  });

  it('throws startup error when MONGODB_URI / MONGO_URI is missing', () => {
    assert.throws(
      () =>
        validateEnv({
          PORT: '5000',
          JWT_SECRET: 'secret',
        }),
      /MONGODB_URI/
    );
  });

  it('throws startup error when JWT_SECRET is missing', () => {
    assert.throws(
      () =>
        validateEnv({
          PORT: '5000',
          MONGODB_URI: 'mongodb://127.0.0.1:27017/test',
        }),
      /JWT_SECRET/
    );
  });

  it('enforces >= 32 character JWT_SECRET in production', () => {
    assert.throws(
      () =>
        validateEnv({
          NODE_ENV: 'production',
          PORT: '5000',
          MONGODB_URI: 'mongodb+srv://user:pass@cluster.mongodb.net/prod',
          JWT_SECRET: 'short-secret',
        }),
      /32 characters in production/
    );
  });
});
