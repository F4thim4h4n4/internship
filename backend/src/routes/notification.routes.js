'use strict';

/**
 * @file backend/src/routes/notification.routes.js
 * @description In-app notification routes (TASK-BE-017).
 */

const express = require('express');
const { z } = require('zod');
const controller = require('../controllers/notification.controller');
const { authenticate } = require('../middleware/authenticate');
const { authorizePermissions } = require('../middleware/authorize');
const { validate } = require('../middleware/validate');

const createNotificationSchema = z.object({
  userId: z.string().trim().min(1),
  title: z.string().trim().min(2).max(160),
  message: z.string().trim().min(2).max(1000),
  type: z.enum(['info', 'warning', 'alert', 'complaint_update', 'attendance']).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

function createNotificationRouter(ctrl = controller) {
  const router = express.Router();

  router.use(authenticate);

  router.post(
    '/',
    authorizePermissions('notifications:create'),
    validate({ body: createNotificationSchema }),
    ctrl.createNotification
  );

  router.get('/', authorizePermissions('notifications:read_own'), ctrl.listMyNotifications);

  router.patch('/:id/read', authorizePermissions('notifications:update_own'), ctrl.markAsRead);

  return router;
}

module.exports = createNotificationRouter();
module.exports.createNotificationRouter = createNotificationRouter;
