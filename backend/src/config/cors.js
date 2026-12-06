'use strict';

/**
 * @file backend/src/config/cors.js
 * @description Production-hardened CORS policy configuration (TASK-BE-001 & TASK-INF-009).
 */

const cors = require('cors');

/**
 * Builds CORS options enforcing exact allowlisted origins in production
 * and optional project-scoped Vercel preview matching in staging.
 *
 * @param {Object} [options]
 * @param {string} [options.corsOrigin]
 * @param {boolean} [options.allowVercelPreviews]
 * @param {string} [options.vercelProjectSlug]
 * @param {string} [options.nodeEnv]
 * @param {Object} [options.securityLogger]
 * @returns {import('cors').CorsOptions}
 */
function buildCorsOptions(options = {}) {
  const nodeEnv = options.nodeEnv || process.env.NODE_ENV || 'development';
  const rawOrigins =
    options.corsOrigin !== undefined
      ? options.corsOrigin
      : process.env.CORS_ORIGIN || 'http://localhost:3000,http://localhost:5173';

  const exactAllowlist = new Set(
    rawOrigins
      .split(',')
      .map((origin) => origin.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );

  const allowVercelPreviews =
    nodeEnv !== 'production' &&
    (options.allowVercelPreviews !== undefined
      ? options.allowVercelPreviews
      : process.env.CORS_ALLOW_VERCEL_PREVIEWS === 'true');

  const vercelSlug = (
    options.vercelProjectSlug !== undefined
      ? options.vercelProjectSlug
      : process.env.VERCEL_PROJECT_SLUG || ''
  ).trim();

  const escapedSlug = vercelSlug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const previewRegex = escapedSlug
    ? new RegExp(`^https://${escapedSlug}(-[a-z0-9-]+)?\\.vercel\\.app$`)
    : null;

  return {
    origin(origin, callback) {
      // Allow non-browser / same-origin / health probe requests without Origin header
      if (!origin) {
        return callback(null, true);
      }

      const normalized = origin.replace(/\/+$/, '');

      if (exactAllowlist.has(normalized)) {
        return callback(null, true);
      }

      if (allowVercelPreviews && previewRegex && previewRegex.test(normalized)) {
        return callback(null, true);
      }

      if (options.securityLogger) {
        options.securityLogger.warn('CORS origin rejected', {
          eventCode: 'SEC-CORS-001',
          blockedOrigin: normalized,
        });
      }

      const err = new Error('Origin not allowed by CORS policy.');
      err.statusCode = 403;
      err.code = 'CORS_ORIGIN_DENIED';
      return callback(err, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Request-ID',
      'X-Correlation-ID',
      'Accept-Language',
    ],
    exposedHeaders: [
      'X-Request-ID',
      'X-Correlation-ID',
      'X-RateLimit-Remaining',
      'X-RateLimit-Reset',
    ],
    credentials: true,
    maxAge: 86400,
    optionsSuccessStatus: 204,
  };
}

module.exports = {
  buildCorsOptions,
  cors,
};
