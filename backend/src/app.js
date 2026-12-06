'use strict';

/**
 * @file backend/src/app.js
 * @description Express.js application factory with Helmet, CORS, JSON parsing,
 * correlation logging, and base API routing (TASK-BE-001).
 */

const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const swaggerUi = require('swagger-ui-express');
const openApiSpec = require('./config/openapi');
const { cors, buildCorsOptions } = require('./config/cors');
const { securityLogger } = require('./config/logger');
const { httpLoggerMiddleware } = require('./middleware/httpLogger');
const { apiLimiter } = require('./middleware/rateLimiter');
const { getLiveness, getReadiness } = require('./controllers/health.controller');
const healthRoutes = require('./routes/health.routes');
const authRoutes = require('./routes/auth.routes');
const auditRoutes = require('./routes/audit.routes');
const complaintRoutes = require('./routes/complaint.routes');
const fileTrackingRoutes = require('./routes/fileTracking.routes');
const feedbackRoutes = require('./routes/feedback.routes');
const attendanceRoutes = require('./routes/attendance.routes');
const adminRoutes = require('./routes/admin.routes');
const notificationRoutes = require('./routes/notification.routes');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');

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

  // Render liveness & readiness probes (excluded from rate limiting)
  app.get('/healthz', getLiveness);
  app.get('/readyz', getReadiness);

  // Baseline IP rate limiting across versioned API endpoints
  if (!options.disableRateLimit) {
    app.use('/api/v1', apiLimiter);
  }

  app.use('/api/v1/health', healthRoutes);
  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/audit-logs', auditRoutes);
  app.use('/api/v1/complaints', complaintRoutes);
  app.use('/api/v1/file-tracking', fileTrackingRoutes);
  app.use('/api/v1/feedback', feedbackRoutes);
  app.use('/api/v1/attendance', attendanceRoutes);
  app.use('/api/v1/admin', adminRoutes);
  app.use('/api/v1/notifications', notificationRoutes);

  // Swagger/OpenAPI documentation endpoints (TASK-BE-020)
  app.get('/api-docs.json', (_req, res) => res.status(200).json(openApiSpec));
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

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

  // 404 Not Found handler & centralized error handler
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();

module.exports = app;
module.exports.createApp = createApp;
