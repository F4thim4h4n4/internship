'use strict';

/**
 * @file backend/src/routes/audit.routes.js
 * @description Audit logs API router (TASK-BE-009).
 */

const express = require('express');
const { listAuditLogs } = require('../controllers/audit.controller');
const { authenticate } = require('../middleware/authenticate');
const { authorizePermissions } = require('../middleware/authorize');

function createAuditRouter(controller = { listAuditLogs }) {
  const router = express.Router();

  router.get('/', authenticate, authorizePermissions('audit:read'), controller.listAuditLogs);

  return router;
}

module.exports = createAuditRouter();
module.exports.createAuditRouter = createAuditRouter;
