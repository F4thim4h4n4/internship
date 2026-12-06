'use strict';

/**
 * @file backend/src/config/env.js
 * @description Environment configuration loader and startup validator (TASK-BE-003).
 *
 * Loads `.env` from `backend/.env` or project root `.env` in non-production
 * environments, validates mandatory runtime keys (`MONGODB_URI`/`MONGO_URI`,
 * `JWT_SECRET`, `PORT`), and raises a descriptive startup exception if any
 * required variable is missing or malformed.
 */

const fs = require('fs');
const path = require('path');
const { z } = require('zod');

/**
 * Loads environment variables from `.env` files if present and not overridden.
 * @param {string} [customEnvPath]
 */
function loadDotenv(customEnvPath) {
  if (process.env.NODE_ENV === 'test' && !customEnvPath) {
    return;
  }

  let dotenv;
  try {
    dotenv = require('dotenv');
  } catch {
    return;
  }

  const candidatePaths = customEnvPath
    ? [customEnvPath]
    : [
        path.resolve(__dirname, '../../.env'),
        path.resolve(__dirname, '../../../.env'),
      ];

  for (const envPath of candidatePaths) {
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath, quiet: true });
      break;
    }
  }
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'staging', 'production', 'test']).default('development'),
    PORT: z.coerce
      .number({ invalid_type_error: 'PORT must be a valid integer.' })
      .int('PORT must be an integer.')
      .min(1, 'PORT must be >= 1.')
      .max(65535, 'PORT must be <= 65535.'),
    MONGODB_URI: z.string().trim().min(1).optional(),
    MONGO_URI: z.string().trim().min(1).optional(),
    DB_NAME: z.string().trim().min(1).default('municipality_db'),
    JWT_SECRET: z.string().trim().min(1, 'JWT_SECRET is required.'),
    JWT_EXPIRES_IN: z.string().trim().min(1).default('15m'),
    JWT_REFRESH_EXPIRES_IN: z.string().trim().min(1).default('7d'),
    BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),
    CORS_ORIGIN: z.string().trim().default('http://localhost:3000,http://localhost:5173'),
    CORS_ALLOW_VERCEL_PREVIEWS: z
      .enum(['true', 'false'])
      .default('false')
      .transform((val) => val === 'true'),
    VERCEL_PROJECT_SLUG: z.string().trim().default(''),
    LOG_LEVEL: z
      .enum(['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly'])
      .default('info'),
    LOG_DIR: z.string().trim().optional(),
    FACE_RECOGNITION_THRESHOLD: z.coerce.number().min(0).max(1).default(0.8),
    TRACKING_REFERENCE_PREFIX: z.string().trim().min(1).default('MC'),
    AUDIT_HMAC_SECRET: z.string().trim().optional(),
    GEMINI_API_KEY: z.string().trim().optional(),
  })
  .superRefine((data, ctx) => {
    const mongoUri = data.MONGODB_URI || data.MONGO_URI;
    if (!mongoUri) {
      ctx.addIssue({
        code: 'custom',
        path: ['MONGODB_URI'],
        message: 'MONGODB_URI (or MONGO_URI) is required.',
      });
    } else if (!/^mongodb(\+srv)?:\/\//.test(mongoUri)) {
      ctx.addIssue({
        code: 'custom',
        path: ['MONGODB_URI'],
        message: 'MONGODB_URI must start with "mongodb://" or "mongodb+srv://".',
      });
    }

    if (data.NODE_ENV === 'production' && data.JWT_SECRET.length < 32) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET must be at least 32 characters in production.',
      });
    }
  });

/**
 * Validates raw environment object and returns normalized configuration.
 * Throws a startup Error with clear details on missing or invalid keys.
 *
 * @param {NodeJS.ProcessEnv} [rawEnv=process.env]
 * @returns {Object} Validated immutable configuration object
 */
function validateEnv(rawEnv = process.env) {
  if (!rawEnv || rawEnv.PORT === undefined || String(rawEnv.PORT).trim() === '') {
    throw new Error(
      'Startup configuration error: Missing required environment variable PORT.'
    );
  }

  const parsed = envSchema.safeParse(rawEnv);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Startup configuration error: ${details}`);
  }

  const data = parsed.data;
  const mongoUri = data.MONGODB_URI || data.MONGO_URI;

  return Object.freeze({
    nodeEnv: data.NODE_ENV,
    isProduction: data.NODE_ENV === 'production',
    isTest: data.NODE_ENV === 'test',
    port: data.PORT,
    mongoUri,
    dbName: data.DB_NAME,
    jwtSecret: data.JWT_SECRET,
    jwtExpiresIn: data.JWT_EXPIRES_IN,
    jwtRefreshExpiresIn: data.JWT_REFRESH_EXPIRES_IN,
    bcryptSaltRounds: data.BCRYPT_SALT_ROUNDS,
    corsOrigin: data.CORS_ORIGIN,
    corsAllowVercelPreviews: data.CORS_ALLOW_VERCEL_PREVIEWS,
    vercelProjectSlug: data.VERCEL_PROJECT_SLUG,
    logLevel: data.LOG_LEVEL,
    logDir: data.LOG_DIR || path.resolve(__dirname, '../../logs'),
    faceRecognitionThreshold: data.FACE_RECOGNITION_THRESHOLD,
    trackingReferencePrefix: data.TRACKING_REFERENCE_PREFIX,
    auditHmacSecret: data.AUDIT_HMAC_SECRET || data.JWT_SECRET,
    geminiApiKey: data.GEMINI_API_KEY || '',
  });
}

let cachedConfig = null;

/**
 * Loads dotenv and validates environment variables once, caching the result.
 * @param {{ reload?: boolean, envPath?: string, rawEnv?: NodeJS.ProcessEnv }} [options]
 * @returns {Object}
 */
function loadEnvConfig(options = {}) {
  if (cachedConfig && !options.reload && !options.rawEnv) {
    return cachedConfig;
  }

  if (!options.rawEnv) {
    loadDotenv(options.envPath);
  }

  const config = validateEnv(options.rawEnv || process.env);
  if (!options.rawEnv) {
    cachedConfig = config;
  }
  return config;
}

function resetEnvConfigCache() {
  cachedConfig = null;
}

module.exports = {
  loadDotenv,
  validateEnv,
  loadEnvConfig,
  resetEnvConfigCache,
};
