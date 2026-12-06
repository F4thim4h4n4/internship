'use strict';

/**
 * @file backend/src/routes/fileTracking.routes.js
 * @description Public file tracking lookup and authorized stage update routes (TASK-BE-013).
 */

const express = require('express');
const { z } = require('zod');
const controller = require('../controllers/fileTracking.controller');
const { authenticate } = require('../middleware/authenticate');
const { authorizePermissions } = require('../middleware/authorize');
const { validate } = require('../middleware/validate');
const { publicLimiter } = require('../middleware/rateLimiter');

const updateStageSchema = z.object({
  stage: z.string().trim().min(2).max(120),
  status: z.enum(['received', 'in_review', 'forwarded', 'approved', 'rejected', 'completed']),
  departmentName: z.string().trim().max(120).optional(),
  publicNote: z.string().trim().max(500).optional(),
  internalNote: z.string().trim().max(500).optional(),
});

function createFileTrackingRouter(ctrl = controller) {
  const router = express.Router();

  router.get('/:fileNo', publicLimiter, ctrl.lookupPublicFileProgress);

  router.patch(
    '/:fileNo/stage',
    authenticate,
    authorizePermissions('file_tracking:update'),
    validate({ body: updateStageSchema }),
    ctrl.updateFileStage
  );

  return router;
}

module.exports = createFileTrackingRouter();
module.exports.createFileTrackingRouter = createFileTrackingRouter;
