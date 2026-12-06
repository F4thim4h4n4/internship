'use strict';

/**
 * @file backend/src/controllers/health.controller.js
 * @description System diagnostics and Render liveness/readiness health endpoints (TASK-BE-019).
 * Reports MongoDB connectivity, memory metrics, and uptime while strictly masking internal paths.
 */

const { getDatabaseHealth } = require('../config/database');
const { logger } = require('../config/logger');

function bytesToMB(bytes) {
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

function createHealthController(deps = {}) {
  const dbHealthFn = deps.getDatabaseHealth || getDatabaseHealth;

  function getLiveness(req, res) {
    res.status(200).json({
      success: true,
      status: 'ok',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      requestId: req.id,
    });
  }

  function getReadiness(req, res) {
    const db = dbHealthFn();
    const statusCode = db.connected ? 200 : 503;

    res.status(statusCode).json({
      success: db.connected,
      status: db.connected ? 'ready' : 'not_ready',
      database: {
        connected: db.connected,
        state: db.stateLabel,
      },
      timestamp: new Date().toISOString(),
      requestId: req.id,
    });
  }

  function getSystemDiagnostics(req, res) {
    const db = dbHealthFn();
    const mem = process.memoryUsage();
    const uptimeSeconds = Math.floor(process.uptime());

    const payload = {
      success: true,
      status: db.connected ? 'healthy' : 'degraded',
      service: 'kottakkal-backend',
      timestamp: new Date().toISOString(),
      uptimeSeconds,
      database: {
        connected: db.connected,
        state: db.stateLabel,
        maxPoolSize: db.maxPoolSize,
      },
      memory: {
        rssMB: bytesToMB(mem.rss),
        heapTotalMB: bytesToMB(mem.heapTotal),
        heapUsedMB: bytesToMB(mem.heapUsed),
        externalMB: bytesToMB(mem.external),
      },
      requestId: req.id,
      correlationId: req.correlationId,
    };

    logger.info('Health diagnostics queried', {
      requestId: req.id,
      correlationId: req.correlationId,
      dbConnected: db.connected,
      heapUsedMB: payload.memory.heapUsedMB,
      uptimeSeconds,
    });

    res.status(db.connected ? 200 : 503).json(payload);
  }

  return {
    getLiveness,
    getReadiness,
    getSystemDiagnostics,
  };
}

module.exports = {
  createHealthController,
  ...createHealthController(),
};
