'use strict';

/**
 * @file backend/src/routes/feedback.routes.js
 * @description Complaint feedback routes (TASK-BE-014).
 */

const express = require('express');
const { z } = require('zod');
const controller = require('../controllers/feedback.controller');
const { authenticate } = require('../middleware/authenticate');
const { authorizePermissions } = require('../middleware/authorize');
const { validate } = require('../middleware/validate');
const { feedbackLimiter } = require('../middleware/rateLimiter');

const submitFeedbackSchema = z.object({
  complaintId: z.string().trim().min(1),
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional(),
});

function createFeedbackRouter(ctrl = controller) {
  const router = express.Router();

  router.use(authenticate);

  router.post(
    '/',
    feedbackLimiter,
    authorizePermissions('feedback:create'),
    validate({ body: submitFeedbackSchema }),
    ctrl.submitFeedback
  );

  router.get('/', authorizePermissions('feedback:read_all'), ctrl.listFeedback);

  return router;
}

module.exports = createFeedbackRouter();
module.exports.createFeedbackRouter = createFeedbackRouter;
