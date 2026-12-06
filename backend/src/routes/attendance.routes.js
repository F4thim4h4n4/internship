'use strict';

/**
 * @file backend/src/routes/attendance.routes.js
 * @description Staff attendance punch and history routes (TASK-BE-015).
 */

const express = require('express');
const { z } = require('zod');
const controller = require('../controllers/attendance.controller');
const { authenticate } = require('../middleware/authenticate');
const { authorizePermissions } = require('../middleware/authorize');
const { validate } = require('../middleware/validate');

const punchSchema = z.object({
  punchType: z.enum(['check_in', 'check_out']),
  longitude: z.number().min(-180).max(180),
  latitude: z.number().min(-90).max(90),
  biometricConsent: z.boolean(),
  faceVerified: z.boolean().optional(),
  faceConfidence: z.number().min(0).max(1).optional(),
  manualFallback: z.boolean().optional(),
  fallbackReason: z.string().trim().max(300).optional(),
});

function createAttendanceRouter(ctrl = controller) {
  const router = express.Router();

  router.use(authenticate);

  router.post(
    '/punch',
    authorizePermissions('attendance:punch'),
    validate({ body: punchSchema }),
    ctrl.punchAttendance
  );

  router.get(
    '/',
    authorizePermissions(
      ['attendance:read_own', 'attendance:read_department', 'attendance:read_all'],
      { mode: 'any' }
    ),
    ctrl.listAttendance
  );

  return router;
}

module.exports = createAttendanceRouter();
module.exports.createAttendanceRouter = createAttendanceRouter;
