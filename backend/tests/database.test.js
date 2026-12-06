'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const {
  DEFAULT_MAX_POOL_SIZE,
  classifyDbError,
  connectDatabase,
  getDatabaseHealth,
  resetHooksStateForTests,
} = require('../src/config/database');

describe('TASK-BE-002: Mongoose database connector', () => {
  beforeEach(() => {
    resetHooksStateForTests();
  });

  it('enforces maxPoolSize <= 10 and retries transient failures before succeeding', async () => {
    let attempts = 0;
    let capturedOpts = null;
    const mockConnection = new EventEmitter();
    mockConnection.readyState = 1;

    const mockMongoose = {
      connection: mockConnection,
      async connect(_uri, opts) {
        attempts += 1;
        capturedOpts = opts;
        if (attempts < 3) {
          throw new Error('Server selection timed out');
        }
        return mockMongoose;
      },
    };

    const silentLogger = { info: () => {}, warn: () => {}, error: () => {} };
    const delays = [];

    await connectDatabase({
      uri: 'mongodb://127.0.0.1:27017/test',
      maxPoolSize: 25, // Should be capped to 10
      maxRetries: 4,
      baseRetryDelayMs: 50,
      logger: silentLogger,
      mongooseInstance: mockMongoose,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
    });

    assert.equal(attempts, 3);
    assert.equal(capturedOpts.maxPoolSize, DEFAULT_MAX_POOL_SIZE);
    assert.deepEqual(delays, [50, 100]);
  });

  it('fails fast without retrying on credential/authentication errors', async () => {
    let attempts = 0;
    const mockConnection = new EventEmitter();
    const mockMongoose = {
      connection: mockConnection,
      async connect() {
        attempts += 1;
        const err = new Error('Authentication failed.');
        err.code = 8000;
        throw err;
      },
    };

    const silentLogger = { info: () => {}, warn: () => {}, error: () => {} };

    await assert.rejects(
      () =>
        connectDatabase({
          uri: 'mongodb+srv://bad:creds@cluster.mongodb.net/db',
          maxRetries: 5,
          logger: silentLogger,
          mongooseInstance: mockMongoose,
          sleepFn: async () => {},
        }),
      /Authentication failed/
    );

    assert.equal(attempts, 1);
  });

  it('registers disconnection and error hooks that report alerts', async () => {
    const errors = [];
    const warnings = [];
    const mockConnection = new EventEmitter();
    const mockMongoose = {
      connection: mockConnection,
      async connect() {
        return mockMongoose;
      },
    };

    await connectDatabase({
      uri: 'mongodb://127.0.0.1:27017/test',
      logger: {
        info: () => {},
        warn: (msg) => warnings.push(msg),
        error: (msg, meta) => errors.push({ msg, meta }),
      },
      mongooseInstance: mockMongoose,
    });

    mockConnection.emit('disconnected');
    mockConnection.emit('error', new Error('Too many connections on pool'));

    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /disconnected/i);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].meta.category, 'CONNECTION_LIMIT_ALERT');
  });

  it('classifies errors and reports database health accurately', () => {
    assert.equal(classifyDbError({ message: 'bad auth' }).category, 'CREDENTIAL_ERROR');
    assert.equal(
      classifyDbError({ message: 'MongoServerSelectionError: timed out' }).category,
      'NETWORK_OR_TIMEOUT'
    );

    const health = getDatabaseHealth({ connection: { readyState: 1 } });
    assert.equal(health.connected, true);
    assert.equal(health.stateLabel, 'connected');
    assert.equal(health.maxPoolSize, 10);
  });
});
