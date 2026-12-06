'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { invokeApp } = require('./helpers/invokeApp');
const { signAccessToken } = require('../src/utils/jwt');
const { createComplaintController } = require('../src/controllers/complaint.controller');
const { createComplaintRouter } = require('../src/routes/complaint.routes');
const { errorHandler } = require('../src/middleware/errorHandler');
const { requestContextMiddleware } = require('../src/middleware/httpLogger');

describe('TASK-BE-012: Complaints CRUD, coordinates, assignment, and ownership checks', () => {
  const originalSecret = process.env.JWT_SECRET;

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-complaints-secret-key-with-32-chars!!';
  });

  afterEach(() => {
    process.env.JWT_SECRET = originalSecret;
  });

  function buildComplaintsApp() {
    const store = [];
    const mockModel = {
      async create(doc) {
        const record = {
          _id: '507f1f77bcf86cd799439011',
          feedback_locked: false,
          is_deleted: false,
          officer_note: 'Internal triage remark',
          ...doc,
          toObject() {
            return { ...this };
          },
          async save() {
            return this;
          },
        };
        store.push(record);
        return record;
      },
      async findOne(filter) {
        return store.find((c) => String(c._id) === String(filter._id) && !c.is_deleted) || null;
      },
      find(filter) {
        const matched = store.filter((c) => {
          if (filter.citizen_id && String(c.citizen_id) !== String(filter.citizen_id)) return false;
          return true;
        });
        return {
          sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => matched }) }) }),
        };
      },
      countDocuments: async () => store.length,
    };

    const controller = createComplaintController({
      ComplaintModel: mockModel,
      recordAuditEvent: async () => ({}),
    });

    const app = express();
    app.use(requestContextMiddleware);
    app.use(express.json());
    app.use('/api/v1/complaints', createComplaintRouter(controller));
    app.use(errorHandler);
    return { app, store };
  }

  it('creates complaint with geo coordinates, enforces ownership on read/update, and assigns via officer', async () => {
    const { app } = buildComplaintsApp();

    const ownerToken = signAccessToken({
      _id: '507f1f77bcf86cd799439001',
      name: 'Owner Citizen',
      role: { _id: 'r1', code: 'CITIZEN' },
    });
    const otherCitizenToken = signAccessToken({
      _id: '507f1f77bcf86cd799439002',
      name: 'Other Citizen',
      role: { _id: 'r1', code: 'CITIZEN' },
    });
    const officerToken = signAccessToken({
      _id: '507f1f77bcf86cd799439003',
      name: 'Officer',
      role: { _id: 'r2', code: 'DEPARTMENT_OFFICER' },
    });

    const createRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/complaints',
      headers: { authorization: `Bearer ${ownerToken}` },
      body: {
        title: 'Broken street light near Ward 4',
        description: 'The main junction streetlight has been off for 3 nights.',
        category: 'Street Lighting',
        location: { type: 'Point', coordinates: [76.004, 11.001] },
        attachment_should_be_stripped: 'ignored',
      },
    });

    assert.equal(createRes.status, 201);
    assert.deepEqual(createRes.body.data.complaint.location.coordinates, [76.004, 11.001]);
    assert.equal(createRes.body.data.complaint.officer_note, undefined);

    // Another citizen tries to read -> 403
    const forbiddenRead = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1/complaints/507f1f77bcf86cd799439011',
      headers: { authorization: `Bearer ${otherCitizenToken}` },
    });
    assert.equal(forbiddenRead.status, 403);

    // Another citizen tries to update -> 403
    const forbiddenUpdate = await invokeApp(app, {
      method: 'PATCH',
      url: '/api/v1/complaints/507f1f77bcf86cd799439011',
      headers: { authorization: `Bearer ${otherCitizenToken}` },
      body: { title: 'Hijacked title update' },
    });
    assert.equal(forbiddenUpdate.status, 403);

    // Officer assigns to staff -> 200 and transitions status to assigned
    const assignRes = await invokeApp(app, {
      method: 'PATCH',
      url: '/api/v1/complaints/507f1f77bcf86cd799439011/assign',
      headers: { authorization: `Bearer ${officerToken}` },
      body: {
        assignedStaffId: '507f1f77bcf86cd799439088',
        remarks: 'Dispatching electrical team',
      },
    });
    assert.equal(assignRes.status, 200);
    assert.equal(assignRes.body.data.complaint.status, 'assigned');
  });
});
