'use strict';

/**
 * @file backend/src/controllers/notification.controller.js
 * @description In-app notification dispatch, unread query, and read-status controller (TASK-BE-017).
 */

const Notification = require('../models/Notification');
const AppError = require('../utils/AppError');

function createNotificationController(deps = {}) {
  const NotificationModel = deps.NotificationModel || Notification;

  async function createNotification(req, res, next) {
    try {
      const { userId, title, message, type, metadata } = req.body;
      const notification = await NotificationModel.create({
        user_id: userId,
        title,
        message,
        type: type || 'info',
        metadata: metadata || {},
      });

      return res.status(201).json({
        success: true,
        data: { notification },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  async function listMyNotifications(req, res, next) {
    try {
      const filter = { user_id: req.user.userId };
      if (String(req.query.unreadOnly) === 'true') {
        filter.is_read = false;
      }

      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
      const skip = (page - 1) * limit;

      const [notifications, total, unreadCount] = await Promise.all([
        NotificationModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        NotificationModel.countDocuments(filter),
        NotificationModel.countDocuments({ user_id: req.user.userId, is_read: false }),
      ]);

      return res.status(200).json({
        success: true,
        data: {
          notifications,
          unreadCount,
          pagination: { page, limit, total, pages: Math.ceil(total / limit) || 1 },
        },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  async function markAsRead(req, res, next) {
    try {
      const notification = await NotificationModel.findOne({ _id: req.params.id });
      if (!notification) {
        return next(new AppError('Notification not found.', 404, 'NOTIFICATION_NOT_FOUND'));
      }

      if (String(notification.user_id) !== String(req.user.userId)) {
        return next(
          new AppError('You can only update your own notifications.', 403, 'FORBIDDEN_OWNERSHIP')
        );
      }

      notification.is_read = true;
      notification.read_at = notification.read_at || new Date();
      if (typeof notification.save === 'function') {
        await notification.save();
      }

      return res.status(200).json({
        success: true,
        data: { notification },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  return {
    createNotification,
    listMyNotifications,
    markAsRead,
  };
}

module.exports = createNotificationController();
module.exports.createNotificationController = createNotificationController;
