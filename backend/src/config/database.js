'use strict';

/**
 * @file backend/src/config/database.js
 * @description Mongoose database connector with auto-retry, event hooks,
 * and connection pool size limits (TASK-BE-002).
 */

const mongoose = require('mongoose');

const DEFAULT_MAX_POOL_SIZE = 10;
const DEFAULT_MIN_POOL_SIZE = 2;
const DEFAULT_MAX_RETRIES = 5;
const DEFAULT_BASE_RETRY_DELAY_MS = 1000;

/**
 * Classifies Mongoose/MongoDB driver errors to surface actionable alerts
 * for authentication failures, credential limits, or network timeouts.
 *
 * @param {Error} err
 * @returns {{ category: string, alertMessage: string }}
 */
function classifyDbError(err) {
  const message = (err && err.message ? err.message : '').toLowerCase();
  const code = err && err.code;

  if (
    code === 18 ||
    code === 8000 ||
    message.includes('authentication failed') ||
    message.includes('auth failed') ||
    message.includes('bad auth')
  ) {
    return {
      category: 'CREDENTIAL_ERROR',
      alertMessage: 'MongoDB authentication failed: verify MONGODB_URI credentials and RBAC role.',
    };
  }

  if (
    message.includes('connection limit') ||
    message.includes('too many connections') ||
    message.includes('max incoming connections') ||
    message.includes('pool')
  ) {
    return {
      category: 'CONNECTION_LIMIT_ALERT',
      alertMessage: 'MongoDB connection pool or Atlas tier connection limit reached.',
    };
  }

  if (
    message.includes('server selection') ||
    message.includes('timed out') ||
    message.includes('econnrefused') ||
    message.includes('enotfound')
  ) {
    return {
      category: 'NETWORK_OR_TIMEOUT',
      alertMessage: 'MongoDB server unreachable or network selection timed out.',
    };
  }

  return {
    category: 'CONNECTION_ERROR',
    alertMessage: err && err.message ? err.message : 'Unknown MongoDB connection error.',
  };
}

let hooksRegistered = false;

/**
 * Registers connection lifecycle event hooks on the Mongoose connection.
 * Safe to invoke repeatedly; attaches listeners only once per connection object.
 *
 * @param {import('mongoose').Connection} connection
 * @param {Object} [logger]
 */
function registerConnectionHooks(connection, logger = console) {
  if (!connection || hooksRegistered) {
    return;
  }

  connection.on('connected', () => {
    logger.info('MongoDB connection established (maxPoolSize=10).');
  });

  connection.on('reconnected', () => {
    logger.info('MongoDB connection re-established.');
  });

  connection.on('disconnected', () => {
    logger.warn('MongoDB disconnected. Waiting for driver or retry recovery.');
  });

  connection.on('close', () => {
    logger.info('MongoDB connection closed.');
  });

  connection.on('error', (err) => {
    const { category, alertMessage } = classifyDbError(err);
    logger.error(`MongoDB event hook [${category}]: ${alertMessage}`, {
      category,
      errorName: err && err.name,
      errorMessage: err && err.message,
    });
  });

  hooksRegistered = true;
}

/**
 * Connects to MongoDB via Mongoose with bounded connection pool and auto-retry backoff.
 *
 * @param {Object} options
 * @param {string} options.uri
 * @param {string} [options.dbName]
 * @param {number} [options.maxPoolSize=10]
 * @param {number} [options.minPoolSize=2]
 * @param {number} [options.maxRetries=5]
 * @param {number} [options.baseRetryDelayMs=1000]
 * @param {Object} [options.logger=console]
 * @param {Object} [options.mongooseInstance=mongoose]
 * @param {Function} [options.sleepFn]
 * @returns {Promise<import('mongoose').Mongoose>}
 */
async function connectDatabase(options = {}) {
  const {
    uri,
    dbName,
    maxPoolSize = DEFAULT_MAX_POOL_SIZE,
    minPoolSize = DEFAULT_MIN_POOL_SIZE,
    maxRetries = DEFAULT_MAX_RETRIES,
    baseRetryDelayMs = DEFAULT_BASE_RETRY_DELAY_MS,
    logger = console,
    mongooseInstance = mongoose,
    sleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = options;

  if (!uri || typeof uri !== 'string') {
    throw new Error('Database connection error: MONGODB_URI must be provided.');
  }

  // Enforce ceiling of 10 connections per TASK-BE-002
  const boundedMaxPool = Math.min(Math.max(1, Number(maxPoolSize) || DEFAULT_MAX_POOL_SIZE), 10);
  const boundedMinPool = Math.min(Math.max(0, Number(minPoolSize) || 0), boundedMaxPool);

  registerConnectionHooks(mongooseInstance.connection, logger);

  const connectOpts = {
    maxPoolSize: boundedMaxPool,
    minPoolSize: boundedMinPool,
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 45000,
    autoIndex: process.env.NODE_ENV !== 'production',
  };

  if (dbName) {
    connectOpts.dbName = dbName;
  }

  let lastError;
  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    try {
      await mongooseInstance.connect(uri, connectOpts);
      return mongooseInstance;
    } catch (err) {
      lastError = err;
      const { category, alertMessage } = classifyDbError(err);

      logger.error(
        `MongoDB connection attempt ${attempt}/${maxRetries} failed [${category}]: ${alertMessage}`,
        { attempt, maxRetries, category }
      );

      // Do not retry bad credentials endlessly — fail fast on auth error
      if (category === 'CREDENTIAL_ERROR' || attempt === maxRetries) {
        break;
      }

      const delayMs = baseRetryDelayMs * Math.pow(2, attempt - 1);
      logger.warn(`Retrying MongoDB connection in ${delayMs}ms...`);
      await sleepFn(delayMs);
    }
  }

  throw lastError;
}

/**
 * Gracefully disconnects Mongoose from MongoDB.
 * @param {Object} [mongooseInstance=mongoose]
 * @returns {Promise<void>}
 */
async function disconnectDatabase(mongooseInstance = mongoose) {
  if (mongooseInstance.connection && mongooseInstance.connection.readyState !== 0) {
    await mongooseInstance.disconnect();
  }
}

/**
 * Returns normalized connection status for diagnostics and health checks.
 * @param {Object} [mongooseInstance=mongoose]
 * @returns {{ connected: boolean, readyState: number, stateLabel: string, maxPoolSize: number }}
 */
function getDatabaseHealth(mongooseInstance = mongoose) {
  const stateMap = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };

  const readyState =
    mongooseInstance.connection && typeof mongooseInstance.connection.readyState === 'number'
      ? mongooseInstance.connection.readyState
      : 0;

  return {
    connected: readyState === 1,
    readyState,
    stateLabel: stateMap[readyState] || 'unknown',
    maxPoolSize: DEFAULT_MAX_POOL_SIZE,
  };
}

function resetHooksStateForTests() {
  hooksRegistered = false;
}

module.exports = {
  DEFAULT_MAX_POOL_SIZE,
  classifyDbError,
  registerConnectionHooks,
  connectDatabase,
  disconnectDatabase,
  getDatabaseHealth,
  resetHooksStateForTests,
};
