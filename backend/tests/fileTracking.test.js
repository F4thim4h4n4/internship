'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { invokeApp } = require('./helpers/invokeApp');
const { createFileTrackingController } = require('../src/controllers/fileTracking.controller');
const { createFileTrackingRouter } = require('../src/routes/fileTracking.routes');
const { errorHandler } = require('../src/middleware/errorHandler');
const { requestContextMiddleware } = require('../src/middleware/httpLogger');

describe('TASK-BE-013: Public file tracking API with privacy filtering', () => {
  it('returns public timeline and department while suppressing internal and security audit notes', async () => {
    const mockRecord = {
      _id: 'ft_1',
      file_no: 'MC-2026-0042',
      title: 'Building Permit Application',
      current_stage: 'Engineering Verification',
      status: 'in_review',
      department_name: 'Town Planning',
      public_tracking_enabled: true,
      internal_admin_remarks: 'CONFIDENTIAL ADMIN NOTE: Escalate to vigilance',
      security_audit_notes: 'AUDIT FLAG: IP anomaly check',
      history: [
        {
          stage: 'Submitted',
          status: 'received',
          department_name: 'Front Desk',
          public_note: 'Application received cleanly.',
          internal_note: 'SECRET INTERNAL REMARK',
          security_audit_note: 'SECRET AUDIT HASH',
          updated_at: new Date('2026-12-01T10:00:00Z'),
        },
      ],
    };

    const controller = createFileTrackingController({
      FileTrackingModel: {
        findOne: (filter) => ({
          lean: async () =>
            filter.file_no === 'MC-2026-0042' && filter.public_tracking_enabled ? mockRecord : null,
        }),
      },
    });

    const app = express();
    app.use(requestContextMiddleware);
    app.use('/api/v1/file-tracking', createFileTrackingRouter(controller));
    app.use(errorHandler);

    const res = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1/file-tracking/mc-2026-0042',
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.data.file.fileNo, 'MC-2026-0042');
    assert.equal(res.body.data.file.currentDepartment, 'Town Planning');
    assert.equal(res.body.data.file.timeline[0].publicNote, 'Application received cleanly.');
    assert.equal(res.body.data.file.internal_admin_remarks, undefined);
    assert.equal(res.body.data.file.security_audit_notes, undefined);
    assert.equal(res.body.data.file.timeline[0].internal_note, undefined);
    assert.equal(res.body.data.file.timeline[0].security_audit_note, undefined);
    assert.doesNotMatch(JSON.stringify(res.body), /CONFIDENTIAL ADMIN NOTE|SECRET INTERNAL|AUDIT FLAG/);
  });

  it('rejects malformed File IDs with 400', async () => {
    const controller = createFileTrackingController({
      FileTrackingModel: { findOne: () => ({ lean: async () => null }) },
    });

    const app = express();
    app.use(requestContextMiddleware);
    app.use('/api/v1/file-tracking', createFileTrackingRouter(controller));
    app.use(errorHandler);

    const res = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1/file-tracking/bad',
    });

    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_FILE_NO');
  });
});
