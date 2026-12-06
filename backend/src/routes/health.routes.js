'use strict';

/**
 * @file backend/src/routes/health.routes.js
 * @description Health check and diagnostic router (TASK-BE-019).
 */

const express = require('express');
const { getSystemDiagnostics } = require('../controllers/health.controller');

const router = express.Router();

router.get('/', getSystemDiagnostics);

module.exports = router;
