'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { invokeApp } = require('./helpers/invokeApp');
const { signAccessToken } = require('../src/utils/jwt');
const { createNotificationController } = require('../src/controllers/notification.controller');
const { createNotificationRouter } = require('../src/routes/notification.routes');
const { errorHandler } = require('../src/middleware/errorHandler');
const { requestContextMiddleware } = require('../src/middleware/httpLogger');

describe('TASK-BE-017: In-app notification dispatch and read-status APIs', () => {
  const originalSecret = process.env.JWT_SECRET;

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-notification-secret-key-at-least-32-chars';
  });

  afterEach(() => {
    process.env.JWT_SECRET = originalSecret;
  });

  function buildNotificationApp() {
    const items = [];
    const controller = createNotificationController({
      NotificationModel: {
        async create(doc) {
          const item = {
            _id: `notif_${items.length + 1}`,
            is_read: false,
            read_at: null,
            ...doc,
            async save() {
              return this;
            },
          };
          items.push(item);
          return item;
        },
        find: (filter) => {
          const matched = items.filter((n) => {
            if (filter.user_id && String(n.user_id) !== String(filter.user_id)) return false;
            if (filter.is_read !== undefined && n.is_read !== filter.is_read) return false;
            return true;
          });
          return {
            sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => matched }) }) }),
          };
        },
        countDocuments: async (filter) =>
          items.filter((n) => {
            if (filter.user_id && String(n.user_id) !== String(filter.user_id)) return false;
            if (filter.is_read !== undefined && n.is_read !== filter.is_read) return false;
            return true;
          }).length,
        async findOne(filter) {
          return items.find((n) => String(n._id) === String(filter._id)) || null;
        },
      },
    });

    const app = express();
    app.use(requestContextMiddleware);
    app.use(express.json());
    app.use('/api/v1/notifications', createNotificationRouter(controller));
    app.use(errorHandler);
    return app;
  }

  it('creates notification, lists unread notifications, and marks as read', async () => {
    const app = buildNotificationApp();
    const officerToken = signAccessToken({
      _id: 'off_1',
      name: 'Dept Officer',
      role: { _id: '3', code: 'DEPARTMENT_OFFICER' },
    });
    const citizenToken = signAccessToken({
      _id: 'cit_1',
      name: 'Citizen',
      role: { _id: '1', code: 'CITIZEN' },
    });

    const createRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/notifications',
      headers: { authorization: `Bearer ${officerToken}` },
      body: {
        userId: 'cit_1',
        title: 'Complaint Assigned',
        message: 'Your street light complaint has been assigned.',
        type: 'complaint_update',
      },
    });
    assert.equal(createRes.status, 201);

    const listRes = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1/notifications?unreadOnly=true',
      headers: { authorization: `Bearer ${citizenToken}` },
    });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.data.unreadCount, 1);

    const readRes = await invokeApp(app, {
      method: 'PATCH',
      url: `/api/v1/notifications/${createRes.body.data.notification._id}/read`,
      headers: { authorization: `Bearer ${citizenToken}` },
    });
    assert.equal(readRes.status, 200);
    assert.equal(readRes.body.data.notification.is_read, true);
  });
});
