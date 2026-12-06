'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { invokeApp } = require('./helpers/invokeApp');
const { signAccessToken } = require('../src/utils/jwt');
const { createFeedbackController } = require('../src/controllers/feedback.controller');
const { createFeedbackRouter } = require('../src/routes/feedback.routes');
const { errorHandler } = require('../src/middleware/errorHandler');
const { requestContextMiddleware } = require('../src/middleware/httpLogger');

describe('TASK-BE-014: Feedback rating submission and ticket locking APIs', () => {
  const originalSecret = process.env.JWT_SECRET;

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-feedback-secret-key-at-least-32-chars!';
  });

  afterEach(() => {
    process.env.JWT_SECRET = originalSecret;
  });

  function buildFeedbackApp(initialComplaints = []) {
    const complaints = [...initialComplaints];
    const feedbacks = [];

    const controller = createFeedbackController({
      ComplaintModel: {
        async findOne(filter) {
          return complaints.find((c) => String(c._id) === String(filter._id)) || null;
        },
      },
      FeedbackModel: {
        async findOne(filter) {
          return feedbacks.find((f) => String(f.complaint_id) === String(filter.complaint_id)) || null;
        },
        async create(doc) {
          const item = { _id: `fb_${feedbacks.length + 1}`, ...doc };
          feedbacks.push(item);
          return item;
        },
        find: () => ({
          sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => feedbacks }) }) }),
        }),
        countDocuments: async () => feedbacks.length,
      },
      recordAuditEvent: async () => ({}),
    });

    const app = express();
    app.use(requestContextMiddleware);
    app.use(express.json());
    app.use('/api/v1/feedback', createFeedbackRouter(controller));
    app.use(errorHandler);
    return app;
  }

  it('rejects feedback on unresolved complaints and locks after single submission', async () => {
    const citizenId = '507f1f77bcf86cd799439011';
    const token = signAccessToken({
      _id: citizenId,
      name: 'Citizen User',
      role: { _id: '1', code: 'CITIZEN' },
    });

    const openComplaint = {
      _id: 'cmp_open',
      citizen_id: citizenId,
      status: 'in_progress',
      feedback_locked: false,
      async save() {
        return this;
      },
    };
    const resolvedComplaint = {
      _id: 'cmp_done',
      citizen_id: citizenId,
      status: 'resolved',
      feedback_locked: false,
      async save() {
        return this;
      },
    };

    const app = buildFeedbackApp([openComplaint, resolvedComplaint]);

    const resUnresolved = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/feedback',
      headers: { authorization: `Bearer ${token}` },
      body: { complaintId: 'cmp_open', rating: 4, comment: 'Still open' },
    });
    assert.equal(resUnresolved.status, 400);
    assert.equal(resUnresolved.body.error.code, 'COMPLAINT_NOT_COMPLETED');

    const resOk = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/feedback',
      headers: { authorization: `Bearer ${token}` },
      body: { complaintId: 'cmp_done', rating: 5, comment: 'Resolved fast!' },
    });
    assert.equal(resOk.status, 201);
    assert.equal(resolvedComplaint.feedback_locked, true);

    const resDuplicate = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/feedback',
      headers: { authorization: `Bearer ${token}` },
      body: { complaintId: 'cmp_done', rating: 3 },
    });
    assert.equal(resDuplicate.status, 409);
    assert.equal(resDuplicate.body.error.code, 'FEEDBACK_ALREADY_SUBMITTED');
  });
});
