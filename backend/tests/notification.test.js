'use strict';

/**
 * @file backend/tests/notification.test.js
 * @description Comprehensive automated test suite for TASK-DB-010: System Notification Mongoose Schema.
 *
 * Verifies:
 *  - Role-agnostic notifications for citizens, staff, managers, and admins
 *  - Required fields & string trimming/length validation (`userId`, `title`, `message`)
 *  - Read/unread tracking (`isRead` default false, `readAt` sync, `markRead`, `markUnread`)
 *  - Pre-save `userId` existence check
 *  - Enum validation for `type`, `channel`, `severity`, `relatedEntityType`
 *  - Strict schema mode (`strict: true`) & timestamps
 *  - Unread retrieval compound index & query helper methods
 *  - TASK-DB-001 User model reference integration
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Notification = require('../models/Notification');
const User = require('../models/User');

describe('TASK-DB-010: System Notification Schema & Unread Tracking Suite', () => {
  const CITIZEN_ID = new mongoose.Types.ObjectId();
  const STAFF_ID = new mongoose.Types.ObjectId();
  const ADMIN_ID = new mongoose.Types.ObjectId();
  const COMPLAINT_ID = new mongoose.Types.ObjectId();
  const NONEXISTENT_ID = new mongoose.Types.ObjectId();

  const validUsers = [CITIZEN_ID, STAFF_ID, ADMIN_ID].map((id) => id.toString());
  const mockUserModel = {
    async exists(filter) {
      return validUsers.includes(filter._id.toString()) ? { _id: filter._id } : null;
    },
  };

  function attachMockUser(doc) {
    doc.$locals.userModel = mockUserModel;
    return doc;
  }

  // ── 1. Role-agnostic notification creation & defaults ──────────────────────
  it('1. Creates valid notifications for citizens, staff, and admins with default isRead: false', async () => {
    for (const [recipientId, title, msg, type] of [
      [
        CITIZEN_ID,
        '  Complaint Status Updated  ',
        '  Your complaint has been assigned to the Engineering Department.  ',
        'complaint_update',
      ],
      [
        STAFF_ID,
        'New Complaint Assigned',
        'A new complaint has been assigned to you.',
        'complaint_assignment',
      ],
      [
        ADMIN_ID,
        'Attendance Reminder',
        'Low-confidence biometric attendance requires manual review.',
        'ai_review',
      ],
    ]) {
      const notif = attachMockUser(
        new Notification({
          userId: recipientId,
          title,
          message: msg,
          type,
          relatedEntityType: 'Complaint',
          relatedEntityId: COMPLAINT_ID,
          severity: 'info',
        })
      );

      await assert.doesNotReject(async () => notif.validate());
      await assert.doesNotReject(async () =>
        Notification.schema.s.hooks.execPre('save', notif, [])
      );

      assert.equal(notif.userId.toString(), recipientId.toString());
      assert.equal(notif.isRead, false);
      assert.equal(notif.readAt, null);
      assert.equal(notif.title, title.trim());
      assert.equal(notif.message, msg.trim());
    }

    assert.equal(Notification.schema.options.collection, 'notifications');
    assert.equal(Notification.schema.options.timestamps, true);
    assert.equal(Notification.schema.options.strict, true);
  });

  // ── 2. Reject nonexistent userId in pre-save ───────────────────────────────
  it('2. Rejects notifications targeting a nonexistent User in pre-save validation', async () => {
    const missingUserNotif = attachMockUser(
      new Notification({
        userId: NONEXISTENT_ID,
        title: 'Complaint Resolved',
        message: 'Your complaint has been successfully resolved.',
      })
    );

    await assert.doesNotReject(async () => missingUserNotif.validate());
    await assert.rejects(
      async () => Notification.schema.s.hooks.execPre('save', missingUserNotif, []),
      /Referenced target user .* does not exist/
    );
  });

  // ── 3. Title & message validation ──────────────────────────────────────────
  it('3. Rejects missing, empty, too-short, or over-length title and message', async () => {
    const missingFields = new Notification({ userId: CITIZEN_ID });
    await assert.rejects(
      async () => missingFields.validate(),
      (err) => {
        assert.ok(err.errors.title);
        assert.ok(err.errors.message);
        return true;
      }
    );

    for (const badTitle of ['', '   ', 'A', 'T'.repeat(151)]) {
      const notif = new Notification({
        userId: CITIZEN_ID,
        title: badTitle,
        message: 'Valid notification body message.',
      });
      await assert.rejects(
        async () => notif.validate(),
        (err) => {
          assert.ok(err.errors.title, `Expected title error for ${JSON.stringify(badTitle)}`);
          return true;
        }
      );
    }

    for (const badMsg of ['', '   ', 'X', 'M'.repeat(1001)]) {
      const notif = new Notification({
        userId: CITIZEN_ID,
        title: 'Valid Title',
        message: badMsg,
      });
      await assert.rejects(
        async () => notif.validate(),
        (err) => {
          assert.ok(err.errors.message, `Expected message error for ${JSON.stringify(badMsg)}`);
          return true;
        }
      );
    }
  });

  // ── 4. Read/unread state & readAt timestamp synchronization ────────────────
  it('4. Manages isRead/readAt transitions cleanly via markRead() and markUnread()', async () => {
    const notif = new Notification({
      userId: CITIZEN_ID,
      title: 'File Forwarded',
      message: 'Your official file has been forwarded to the Finance Department.',
    });
    notif.save = async function () {
      await this.validate();
      return this;
    };

    assert.equal(notif.isRead, false);
    assert.equal(notif.readAt, null);

    await notif.markRead();
    assert.equal(notif.isRead, true);
    assert.ok(notif.readAt instanceof Date);

    await notif.markUnread();
    assert.equal(notif.isRead, false);
    assert.equal(notif.readAt, null);
  });

  // ── 5. Enum validations, AI v4.0 fields & strict mode ──────────────────────
  it('5. Enforces enum validation, supports v4.0 AI fields, and strips unknown fields', async () => {
    const aiNotif = new Notification({
      userId: ADMIN_ID,
      title: 'Low Confidence Attendance Match',
      message: 'Staff attendance check requires supervisor review.',
      type: 'ai_review',
      channel: 'in_app',
      severity: 'warning',
      source_system: 'attendance_ai',
      event_type: 'low_confidence_match',
      correlation_id: 'corr-abc-123',
      unexpectedField: 'ignored',
    });

    await assert.doesNotReject(async () => aiNotif.validate());
    assert.equal(aiNotif.toObject().unexpectedField, undefined);
    assert.equal(aiNotif.severity, 'warning');
    assert.equal(aiNotif.source_system, 'attendance_ai');

    const badType = new Notification({
      userId: CITIZEN_ID,
      title: 'Valid Title',
      message: 'Valid message body.',
      type: 'invalid_type',
    });
    await assert.rejects(async () => badType.validate());

    const badSeverity = new Notification({
      userId: CITIZEN_ID,
      title: 'Valid Title',
      message: 'Valid message body.',
      severity: 'extreme',
    });
    await assert.rejects(async () => badSeverity.validate());
  });

  // ── 6. Indexes, query helpers & TASK-DB-001 User integration ───────────────
  it('6. Defines unread-optimized indexes, query helpers, and integrates with User model', () => {
    assert.equal(Notification.schema.path('userId').options.index, true);
    assert.equal(Notification.schema.path('isRead').options.index, true);

    const indexes = Notification.schema.indexes();
    assert.ok(
      indexes.some(([def]) => def.userId === 1 && def.isRead === 1 && def.createdAt === -1),
      'Compound unread index { userId: 1, isRead: 1, createdAt: -1 } must exist'
    );
    assert.ok(
      indexes.some(([def]) => def.userId === 1 && def.type === 1 && def.createdAt === -1),
      'Compound type index { userId: 1, type: 1, createdAt: -1 } must exist'
    );
    assert.ok(indexes.some(([def]) => def.source_system === 1 && def.createdAt === -1));
    assert.ok(indexes.some(([def]) => def.correlation_id === 1));

    // Query helpers
    const byUserQ = Notification.findByUser(CITIZEN_ID);
    assert.equal(byUserQ.getFilter().userId.toString(), CITIZEN_ID.toString());

    const unreadQ = Notification.findUnreadByUser(CITIZEN_ID);
    assert.equal(unreadQ.getFilter().userId.toString(), CITIZEN_ID.toString());
    assert.equal(unreadQ.getFilter().isRead, false);

    const countUnreadQ = Notification.countUnreadByUser(CITIZEN_ID);
    assert.equal(countUnreadQ.getFilter().isRead, false);

    const byTypeQ = Notification.findByType('complaint_update');
    assert.equal(byTypeQ.getFilter().type, 'complaint_update');
    assert.throws(() => Notification.findByType('bad_type'), /Invalid notification type/);

    // TASK-DB-001 integration
    assert.equal(Notification.schema.path('userId').options.ref, User.modelName);
  });
});
