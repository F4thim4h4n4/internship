'use strict';

/**
 * @file backend/src/app.js
 * @description Express.js application factory with Helmet, CORS, JSON parsing,
 * correlation logging, and base API routing (TASK-BE-001).
 */

const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const { cors, buildCorsOptions } = require('./config/cors');
const { logger, securityLogger } = require('./config/logger');
const { httpLoggerMiddleware } = require('./middleware/httpLogger');

/**
 * Creates and configures the Express application instance.
 *
 * @param {Object} [options]
 * @param {Object} [options.corsOptions]
 * @returns {import('express').Express}
 */
function createApp(options = {}) {
  const app = express();

  // Trust first reverse proxy (Render / Vercel / Nginx) for accurate client IPs & HTTPS cookies
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Attach requestId and correlationId early so CORS/error logs carry trace IDs
  app.use(httpLoggerMiddleware);

  // Security headers via Helmet
  app.use(
    helmet({
      contentSecurityPolicy: false, // Swagger UI / API JSON responses handled safely
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  // Strict CORS policy
  const corsOptions = options.corsOptions || buildCorsOptions({ securityLogger });
  app.use(cors(corsOptions));

  // Body & cookie parsers with payload size bounds
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(cookieParser());

  // Base API discovery route
  app.get('/api/v1', (req, res) => {
    res.status(200).json({
      success: true,
      service: 'kottakkal-backend',
      version: 'v1',
      requestId: req.id,
      correlationId: req.correlationId,
      message: 'Smart Municipal Assistance System API is operational.',
    });
  });

  // 404 Not Found handler
  app.use((req, res) => {
    res.status(404).json({
      success: false,
      error: 'NotFound',
      message: `Route ${req.method} ${req.originalUrl} not found.`,
      requestId: req.id,
      correlationId: req.correlationId,
    });
  });

  // Error handling hook
  app.use((err, req, res, _next) => {
    const statusCode = err.statusCode || 500;
    const isProd = process.env.NODE_ENV === 'production';

    if (statusCode >= 500) {
      logger.error(`Unhandled error on ${req.method} ${req.originalUrl}: ${err.message}`, {
        requestId: req.id,
        correlationId: req.correlationId,
        statusCode,
        stack: err.stack,
      });
    } else {
      logger.warn(`Request error [${statusCode}] on ${req.method} ${req.originalUrl}: ${err.message}`, {
        requestId: req.id,
        correlationId: req.correlationId,
        statusCode,
      });
    }

    res.status(statusCode).json({
      success: false,
      error: err.code || err.name || 'Error',
      message:
        statusCode >= 500 && isProd
          ? 'An internal system error occurred.'
          : err.message || 'Request failed.',
      requestId: req.id,
      correlationId: req.correlationId,
      ...(isProd || statusCode < 500 ? {} : { stack: err.stack }),
    });
  });

  return app;
}

const app = createApp();

module.exports = app;
module.exports.createApp = createApp;
