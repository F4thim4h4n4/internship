'use strict';

/**
 * @file backend/src/middleware/httpLogger.js
 * @description Request correlation context and Morgan HTTP logging bridge to Winston.
 */

const crypto = require('crypto');
const morgan = require('morgan');
const { logger } = require('../config/logger');

function requestContextMiddleware(req, res, next) {
  const incomingCorrelation = req.headers['x-correlation-id'];
  req.id = crypto.randomUUID();
  req.correlationId =
    typeof incomingCorrelation === 'string' && incomingCorrelation.trim()
      ? incomingCorrelation.trim().slice(0, 128)
      : req.id;

  res.setHeader('X-Request-ID', req.id);
  res.setHeader('X-Correlation-ID', req.correlationId);
  next();
}

morgan.token('id', (req) => req.id || '-');
morgan.token('correlation-id', (req) => req.correlationId || '-');
morgan.token('userId', (req) => (req.user && (req.user._id || req.user.userId)) || 'anonymous');

const skipLogRules = (req) => {
  const url = req.originalUrl || req.url || '';
  if (url === '/healthz' || url === '/livez' || url === '/readyz') {
    return true;
  }
  return Boolean(url.match(/\.(css|js|png|jpg|jpeg|gif|ico|woff|woff2|svg)$/));
};

const stream = {
  write(message) {
    try {
      const data = JSON.parse(message);
      logger.http(`HTTP ${data.method} ${data.endpoint}`, data);
    } catch {
      logger.http(message.trim());
    }
  },
};

const httpLogFormat = JSON.stringify({
  requestId: ':id',
  correlationId: ':correlation-id',
  userId: ':userId',
  ip: ':remote-addr',
  method: ':method',
  endpoint: ':url',
  statusCode: ':status',
  responseTime: ':response-time',
  userAgent: ':user-agent',
});

const httpLoggerMiddleware = [
  requestContextMiddleware,
  morgan(httpLogFormat, { skip: skipLogRules, stream }),
];

module.exports = {
  requestContextMiddleware,
  httpLoggerMiddleware,
};
