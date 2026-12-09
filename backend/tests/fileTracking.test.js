'use strict';

/**
 * @file backend/tests/fileTracking.test.js
 * @description Comprehensive automated test suite for TASK-DB-007: FileTracking Schema & Progress Steps.
 *
 * Covers all 12 verification scenarios in Section 10 using isolated in-memory mocks
 * (non-destructive; never modifies production collections).
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const FileTracking = require('../models/FileTracking');
const Department = require('../models/Department');
const User = require('../models/User');
const Complaint = require('../models/Complaint');

describe('TASK-DB-007: FileTracking & Progress Steps Suite', () => {
  const SOURCE_DEPT_ID = new mongoose.Types.ObjectId();
  const TARGET_DEPT_ID = new mongoose.Types.ObjectId();
  const THIRD_DEPT_ID = new mongoose.Types.ObjectId();
  const STAFF_USER_ID = new mongoose.Types.ObjectId();
  const COMPLAINT_ID = new mongoose.Types.ObjectId();
  const NONEXISTENT_DEPT_ID = new mongoose.Types.ObjectId();

  const mockDepartmentModel = {
    async exists(filter) {
      const validIds = [SOURCE_DEPT_ID, TARGET_DEPT_ID, THIRD_DEPT_ID].map((id) => id.toString());
      return validIds.includes(filter._id.toString()) ? { _id: filter._id } : null;
    },
  };

  const mockUserModel = {
    async exists(filter) {
      return filter._id.toString() === STAFF_USER_ID.toString() ? { _id: filter._id } : null;
    },
  };

  const mockComplaintModel = {
    async exists(filter) {
      return filter._id.toString() === COMPLAINT_ID.toString() ? { _id: filter._id } : null;
    },
  };

  function attachMocks(doc) {
    doc.$locals.departmentModel = mockDepartmentModel;
    doc.$locals.userModel = mockUserModel;
    doc.$locals.complaintModel = mockComplaintModel;
    return doc;
  }

  // ── 1, 2 & 6. Valid file creation, auto trackingNumber, default currentStatus ─
  it('1, 2 & 6. Creates valid FileTracking document, auto-generates unique trackingNumbers, and defaults currentStatus to "Created"', async () => {
    const file1 = attachMocks(
      new FileTracking({
        sourceDepartment: SOURCE_DEPT_ID,
        targetDepartment: TARGET_DEPT_ID,
        relatedComplaint: COMPLAINT_ID,
        metadata: {
          fileTitle: '  Road Maintenance Approval  ',
          fileDescription: 'Official file regarding road repair approval.',
          fileType: 'Approval Request',
          attachments: ['/uploads/files/road-estimate.pdf'],
        },
      })
    );

    const file2 = attachMocks(
      new FileTracking({
        sourceDepartment: SOURCE_DEPT_ID,
        targetDepartment: TARGET_DEPT_ID,
      })
    );

    await assert.doesNotReject(async () => file1.validate());
    await assert.doesNotReject(async () => file2.validate());
    await assert.doesNotReject(async () => FileTracking.schema.s.hooks.execPre('save', file1, []));

    assert.match(file1.trackingNumber, /^MUN-FILE-\d{4}-\d{5}$/);
    assert.match(file2.trackingNumber, /^MUN-FILE-\d{4}-\d{5}$/);
    assert.notEqual(file1.trackingNumber, file2.trackingNumber, 'Simultaneous tracking numbers must be unique');
    assert.equal(file1.currentStatus, 'Created');
    assert.ok(file1.transferDate instanceof Date);
    assert.equal(file1.metadata.fileTitle, 'Road Maintenance Approval');
    assert.equal(FileTracking.schema.options.collection, 'file_tracking');
    assert.equal(FileTracking.schema.options.strict, true);
    assert.equal(FileTracking.schema.options.timestamps, true);
  });

  // ── 3. Tracking number uniqueness & E11000 handling ────────────────────────
  it('3. Enforces unique index on trackingNumber, rejects empty string, and handles E11000', async () => {
    assert.equal(FileTracking.schema.path('trackingNumber').options.unique, true);

    const emptyTracking = new FileTracking({
      trackingNumber: '   ',
      sourceDepartment: SOURCE_DEPT_ID,
      targetDepartment: TARGET_DEPT_ID,
    });
    await assert.rejects(
      async () => emptyTracking.validate(),
      (err) => {
        assert.ok(err.errors.trackingNumber);
        return true;
      }
    );

    let handledErr = null;
    const dupErr = new Error('E11000 duplicate key error index: trackingNumber_1');
    dupErr.name = 'MongoServerError';
    dupErr.code = 11000;
    dupErr.keyPattern = { trackingNumber: 1 };

    const postHooks = FileTracking.schema.s.hooks._posts.get('save') || [];
    const errorHandler = postHooks.find((h) => h.fn && h.fn.length >= 3);
    assert.ok(errorHandler);
    errorHandler.fn(dupErr, null, (err) => {
      handledErr = err;
    });
    assert.match(handledErr.message, /A file tracking record with that trackingNumber already exists\./);
  });

  // ── 4 & 5. Department reference validation & source != target rule ─────────
  it('4 & 5. Rejects nonexistent department references and same source/target department transfers', async () => {
    // Same source and target
    const sameDeptFile = new FileTracking({
      sourceDepartment: SOURCE_DEPT_ID,
      targetDepartment: SOURCE_DEPT_ID,
    });
    await assert.rejects(
      async () => sameDeptFile.validate(),
      (err) => {
        assert.ok(err.errors.targetDepartment);
        assert.match(err.errors.targetDepartment.message, /cannot be the same as sourceDepartment/);
        return true;
      }
    );

    // Nonexistent department in DB reference check
    const missingDeptFile = attachMocks(
      new FileTracking({
        sourceDepartment: SOURCE_DEPT_ID,
        targetDepartment: NONEXISTENT_DEPT_ID,
      })
    );
    await assert.doesNotReject(async () => missingDeptFile.validate());
    await assert.rejects(
      async () => FileTracking.schema.s.hooks.execPre('save', missingDeptFile, []),
      /Referenced department .* does not exist/
    );
  });

  // ── 7, 10 & 11. Chronological timeline entries, status sync & preservation ───
  it('7, 10 & 11. Validates chronological timeline steps, preserves prior entries, and syncs currentStatus', async () => {
    const t1 = new Date('2026-12-08T09:00:00.000Z');
    const t2 = new Date('2026-12-08T09:30:00.000Z');
    const t3 = new Date('2026-12-08T10:30:00.000Z');

    const file = attachMocks(
      new FileTracking({
        trackingNumber: 'MUN-FILE-2026-00099',
        sourceDepartment: SOURCE_DEPT_ID,
        targetDepartment: TARGET_DEPT_ID,
        transferDate: t3,
        currentStatus: 'Forwarded',
        timeline: [
          {
            department: SOURCE_DEPT_ID,
            status: 'Created',
            remarks: 'File created by the source department.',
            updatedBy: STAFF_USER_ID,
            timestamp: t1,
          },
          {
            department: SOURCE_DEPT_ID,
            status: 'Submitted',
            remarks: 'File submitted for review.',
            updatedBy: STAFF_USER_ID,
            timestamp: t2,
          },
          {
            department: TARGET_DEPT_ID,
            status: 'Forwarded',
            remarks: 'File forwarded to the receiving department.',
            updatedBy: STAFF_USER_ID,
            timestamp: t3,
            fromDepartment: SOURCE_DEPT_ID,
            toDepartment: TARGET_DEPT_ID,
          },
        ],
      })
    );

    await assert.doesNotReject(async () => file.validate());
    await assert.doesNotReject(async () => FileTracking.schema.s.hooks.execPre('save', file, []));

    // Append a new step via addTimelineStep() and verify preservation
    file.save = async function () {
      await this.validate();
      return this;
    };
    const t4 = new Date('2026-12-08T12:00:00.000Z');
    await file.addTimelineStep({
      department: TARGET_DEPT_ID,
      status: 'Under Review',
      remarks: 'Engineering department reviewing estimate.',
      updatedBy: STAFF_USER_ID,
      timestamp: t4,
    });

    assert.equal(file.timeline.length, 4);
    assert.equal(file.timeline[0].status, 'Created');
    assert.equal(file.timeline[1].status, 'Submitted');
    assert.equal(file.timeline[2].status, 'Forwarded');
    assert.equal(file.timeline[3].status, 'Under Review');
    assert.equal(file.currentStatus, 'Under Review');
  });

  // ── 8, 9 & 10. Reject earlier timestamps, invalid statuses, mismatches ──────
  it('8, 9 & 10. Rejects earlier timestamps, invalid statuses, bad transitions, and currentStatus mismatches', async () => {
    const t1 = new Date('2026-12-08T10:00:00.000Z');
    const earlier = new Date('2026-12-08T08:00:00.000Z');

    // 8. Earlier timestamp
    const outOfOrder = new FileTracking({
      sourceDepartment: SOURCE_DEPT_ID,
      targetDepartment: TARGET_DEPT_ID,
      currentStatus: 'Submitted',
      timeline: [
        { department: SOURCE_DEPT_ID, status: 'Created', timestamp: t1 },
        { department: SOURCE_DEPT_ID, status: 'Submitted', timestamp: earlier },
      ],
    });
    await assert.rejects(
      async () => outOfOrder.validate(),
      (err) => {
        assert.ok(err.errors.timeline);
        assert.match(err.errors.timeline.message, /timestamp earlier than the previous entry/);
        return true;
      }
    );

    // 9a. Invalid timeline status enum
    const invalidStatus = new FileTracking({
      sourceDepartment: SOURCE_DEPT_ID,
      targetDepartment: TARGET_DEPT_ID,
      currentStatus: 'Created',
      timeline: [{ department: SOURCE_DEPT_ID, status: 'UnknownStatus', timestamp: t1 }],
    });
    await assert.rejects(async () => invalidStatus.validate());

    // 9b. Invalid initial status (cannot start directly at Approved)
    const badInitial = new FileTracking({
      sourceDepartment: SOURCE_DEPT_ID,
      targetDepartment: TARGET_DEPT_ID,
      currentStatus: 'Approved',
      timeline: [{ department: SOURCE_DEPT_ID, status: 'Approved', timestamp: t1 }],
    });
    await assert.rejects(
      async () => badInitial.validate(),
      (err) => {
        assert.ok(err.errors.timeline);
        assert.match(err.errors.timeline.message, /initial workflow state/);
        return true;
      }
    );

    // 9c. Transition after terminal Completed status
    const afterTerminal = new FileTracking({
      sourceDepartment: SOURCE_DEPT_ID,
      targetDepartment: TARGET_DEPT_ID,
      currentStatus: 'Under Review',
      timeline: [
        { department: SOURCE_DEPT_ID, status: 'Created', timestamp: t1 },
        { department: TARGET_DEPT_ID, status: 'Completed', timestamp: new Date('2026-12-08T11:00:00.000Z') },
        { department: TARGET_DEPT_ID, status: 'Under Review', timestamp: new Date('2026-12-08T12:00:00.000Z') },
      ],
    });
    await assert.rejects(
      async () => afterTerminal.validate(),
      (err) => {
        assert.ok(err.errors.timeline);
        assert.match(err.errors.timeline.message, /terminal status/);
        return true;
      }
    );

    // 9d. Forwarded step without fromDepartment/toDepartment
    const missingTransferDepts = new FileTracking({
      sourceDepartment: SOURCE_DEPT_ID,
      targetDepartment: TARGET_DEPT_ID,
      currentStatus: 'Forwarded',
      timeline: [
        { department: SOURCE_DEPT_ID, status: 'Created', timestamp: t1 },
        {
          department: TARGET_DEPT_ID,
          status: 'Forwarded',
          timestamp: new Date('2026-12-08T11:00:00.000Z'),
        },
      ],
    });
    await assert.rejects(
      async () => missingTransferDepts.validate(),
      (err) => {
        assert.ok(err.errors.timeline);
        assert.match(err.errors.timeline.message, /fromDepartment and toDepartment/);
        return true;
      }
    );

    // 10. currentStatus mismatch with latest timeline entry
    const mismatchedStatus = new FileTracking({
      sourceDepartment: SOURCE_DEPT_ID,
      targetDepartment: TARGET_DEPT_ID,
      currentStatus: 'Created',
      timeline: [
        { department: SOURCE_DEPT_ID, status: 'Created', timestamp: t1 },
        { department: SOURCE_DEPT_ID, status: 'Submitted', timestamp: new Date('2026-12-08T11:00:00.000Z') },
      ],
    });
    await assert.rejects(
      async () => mismatchedStatus.validate(),
      (err) => {
        assert.ok(err.errors.currentStatus);
        assert.match(err.errors.currentStatus.message, /must match the latest timeline status/);
        return true;
      }
    );
  });

  // ── 12. Indexes, metadata safety, strict mode & query helpers ──────────────
  it('12. Verifies indexes, metadata binary rejection, strict mode, query helpers, and model integration', async () => {
    assert.equal(FileTracking.schema.path('trackingNumber').options.unique, true);
    assert.equal(FileTracking.schema.path('sourceDepartment').options.index, true);
    assert.equal(FileTracking.schema.path('targetDepartment').options.index, true);
    assert.equal(FileTracking.schema.path('currentStatus').options.index, true);
    assert.equal(FileTracking.schema.path('transferDate').options.index, true);

    const indexes = FileTracking.schema.indexes();
    assert.ok(indexes.some(([def]) => def.targetDepartment === 1 && def.currentStatus === 1 && def.transferDate === -1));
    assert.ok(indexes.some(([def]) => def.sourceDepartment === 1 && def.transferDate === -1));
    assert.ok(indexes.some(([def]) => def['timeline.department'] === 1 && def['timeline.timestamp'] === -1));

    // Metadata inline binary rejection
    const binaryAttachmentFile = new FileTracking({
      sourceDepartment: SOURCE_DEPT_ID,
      targetDepartment: TARGET_DEPT_ID,
      metadata: {
        fileTitle: 'Test Attachment',
        attachments: ['data:application/pdf;base64,JVBERi0xLjQK'],
      },
    });
    await assert.rejects(async () => binaryAttachmentFile.validate());

    // Strict mode strips unknown properties
    const strictFile = new FileTracking({
      sourceDepartment: SOURCE_DEPT_ID,
      targetDepartment: TARGET_DEPT_ID,
      unexpectedField: 'ignored',
    });
    assert.equal(strictFile.toObject().unexpectedField, undefined);

    // Query helper methods
    const byNumQ = FileTracking.findByTrackingNumber(' mun-file-2026-00001 ');
    assert.equal(byNumQ.getFilter().trackingNumber, 'MUN-FILE-2026-00001');

    const bySourceQ = FileTracking.findBySourceDepartment(SOURCE_DEPT_ID);
    assert.equal(bySourceQ.getFilter().sourceDepartment.toString(), SOURCE_DEPT_ID.toString());

    const byTargetQ = FileTracking.findByTargetDepartment(TARGET_DEPT_ID);
    assert.equal(byTargetQ.getFilter().targetDepartment.toString(), TARGET_DEPT_ID.toString());

    const byStatusQ = FileTracking.findByCurrentStatus('Under Review');
    assert.equal(byStatusQ.getFilter().currentStatus, 'Under Review');

    const timelineQ = FileTracking.getTimeline('MUN-FILE-2026-00001');
    assert.equal(timelineQ.getFilter().trackingNumber, 'MUN-FILE-2026-00001');

    const sortedQ = FileTracking.findSortedByLatestTransfer();
    assert.deepEqual(sortedQ.getOptions().sort, { transferDate: -1, createdAt: -1 });

    // Cross-model integration checks
    assert.equal(FileTracking.schema.path('sourceDepartment').options.ref, Department.modelName);
    assert.equal(FileTracking.schema.path('targetDepartment').options.ref, Department.modelName);
    assert.equal(FileTracking.schema.path('relatedComplaint').options.ref, Complaint.modelName);
    const timelineSubSchema = FileTracking.schema.path('timeline').schema;
    assert.equal(timelineSubSchema.path('department').options.ref, Department.modelName);
    assert.equal(timelineSubSchema.path('updatedBy').options.ref, User.modelName);
  });
});
