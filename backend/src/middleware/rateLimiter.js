'use strict';

/**
 * @file backend/src/middleware/rateLimiter.js
 * @description IP-based rate limiting middleware for brute-force and abuse protection (TASK-BE-018).
 */

const rateLimit = require('express-rate-limit');
const { securityLogger } = require('../config/logger');

/**
 * Factory creating a standardized `express-rate-limit` middleware.
 *
 * @param {Object} options
 * @param {number} [options.windowMs=900000] - Time window in ms (default 15 mins)
 * @param {number} [options.max=100] - Max requests per IP per window
 * @param {string} [options.message] - Error message returned on HTTP 429
 * @param {string} [options.limiterName='api'] - Identifier for security logs
 * @returns {import('express').RequestHandler}
 */
function createRateLimiter(options = {}) {
  const {
    windowMs = 15 * 60 * 1000,
    max = 100,
    message = 'Too many requests from this IP. Please try again later.',
    limiterName = 'api',
  } = options;

  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler(req, res) {
      securityLogger.warn('API rate limit exceeded', {
        eventCode: 'SEC-RATE-001',
        limiter: limiterName,
        ip: req.ip,
        method: req.method,
        endpoint: req.originalUrl,
        requestId: req.id,
        correlationId: req.correlationId,
      });

      res.status(429).json({
        success: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message,
        },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    },
  });
}

// Strict brute-force limiter for login, signup, refresh, and password reset endpoints
const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  limiterName: 'auth',
  message: 'Too many authentication attempts from this IP. Please try again after 15 minutes.',
});

// Feedback submission limiter
const feedbackLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  limiterName: 'feedback',
  message: 'Too many feedback submissions from this IP. Please try again later.',
});

// Public lookup / file-tracking limiter
const publicLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  limiterName: 'public',
  message: 'Too many public lookup requests from this IP. Please slow down.',
});

// General baseline API limiter
const apiLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 200,
  limiterName: 'api',
});

module.exports = {
  createRateLimiter,
  authLimiter,
  feedbackLimiter,
  publicLimiter,
  apiLimiter,
};
