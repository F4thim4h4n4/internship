'use strict';

/**
 * @file backend/tests/complaintAssignment.test.js
 * @description Comprehensive automated test suite for TASK-DB-006: ComplaintAssignment Mongoose Schema.
 *
 * Covers all 11 verification scenarios in Section 9 using isolated in-memory mocks
 * (non-destructive; never modifies production collections).
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const ComplaintAssignment = require('../models/ComplaintAssignment');
const Complaint = require('../models/Complaint');
const User = require('../models/User');

function createMockModels({ complaints = [], users = [] }) {
  const mockComplaintModel = {
    async exists(filter) {
      return complaints.some((id) => id.toString() === filter._id.toString())
        ? { _id: filter._id }
        : null;
    },
  };

  const mockUserModel = {
    findById(id) {
      const found = users.find((u) => u._id.toString() === id.toString()) || null;
      return {
        populate: async () => found,
        then: (resolve) => resolve(found),
      };
    },
  };

  const mockRoleModel = {
    async findById() {
      return null;
    },
  };

  return { mockComplaintModel, mockUserModel, mockRoleModel };
}

describe('TASK-DB-006: ComplaintAssignment Schema & Pre-Save Validation Suite', () => {
  const VALID_COMPLAINT_ID = new mongoose.Types.ObjectId();
  const STAFF_USER_ID = new mongoose.Types.ObjectId();
  const SECOND_STAFF_ID = new mongoose.Types.ObjectId();
  const MANAGER_USER_ID = new mongoose.Types.ObjectId();
  const CITIZEN_USER_ID = new mongoose.Types.ObjectId();
  const NONEXISTENT_ID = new mongoose.Types.ObjectId();

  const { mockComplaintModel, mockUserModel, mockRoleModel } = createMockModels({
    complaints: [VALID_COMPLAINT_ID],
    users: [
      {
        _id: STAFF_USER_ID,
        name: 'Municipal Staff 1',
        isActive: true,
        employment_status: 'active',
        role: { code: 'MUNICIPAL_STAFF', name: 'Municipal Staff', isActive: true },
      },
      {
        _id: SECOND_STAFF_ID,
        name: 'Department Officer 1',
        isActive: true,
        employment_status: 'active',
        role: { code: 'DEPARTMENT_OFFICER', name: 'Department Officer', isActive: true },
      },
      {
        _id: MANAGER_USER_ID,
        name: 'Admin Dispatcher',
        isActive: true,
        employment_status: 'active',
        role: { code: 'ADMIN', name: 'Admin', isActive: true },
      },
      {
        _id: CITIZEN_USER_ID,
        name: 'Citizen Account',
        isActive: true,
        employment_status: 'active',
        role: { code: 'CITIZEN', name: 'Citizen', isActive: true },
      },
    ],
  });

  function attachMockModels(doc) {
    doc.$locals.complaintModel = mockComplaintModel;
    doc.$locals.userModel = mockUserModel;
    doc.$locals.roleModel = mockRoleModel;
    return doc;
  }

  // ── 1, 2 & 3. Valid assignment, default status, automatic assignedAt ───────
  it('1, 2 & 3. Creates a valid assignment with default status "assigned" and automatic assignedAt', async () => {
    const assignment = attachMockModels(
      new ComplaintAssignment({
        complaintId: VALID_COMPLAINT_ID,
        assignedTo: STAFF_USER_ID,
        assignedBy: MANAGER_USER_ID,
      })
    );

    await assert.doesNotReject(async () => assignment.validate());
    await assert.doesNotReject(async () =>
      ComplaintAssignment.schema.s.hooks.execPre('save', assignment, [])
    );

    assert.equal(assignment.complaintId.toString(), VALID_COMPLAINT_ID.toString());
    assert.equal(assignment.assignedTo.toString(), STAFF_USER_ID.toString());
    assert.equal(assignment.assignedBy.toString(), MANAGER_USER_ID.toString());
    assert.equal(assignment.status, 'assigned');
    assert.ok(assignment.assignedAt instanceof Date);
    assert.equal(ComplaintAssignment.schema.options.collection, 'complaint_assignments');
    assert.equal(ComplaintAssignment.schema.options.strict, true);
    assert.equal(ComplaintAssignment.schema.options.timestamps, true);
  });

  // ── 4. Reject assignment to a citizen account ──────────────────────────────
  it('4. Rejects assigning a complaint to a citizen account in pre-save validation', async () => {
    const citizenAssignment = attachMockModels(
      new ComplaintAssignment({
        complaintId: VALID_COMPLAINT_ID,
        assignedTo: CITIZEN_USER_ID,
        assignedBy: MANAGER_USER_ID,
      })
    );

    await assert.doesNotReject(async () => citizenAssignment.validate());
    await assert.rejects(
      async () => ComplaintAssignment.schema.s.hooks.execPre('save', citizenAssignment, []),
      /does not have an authorized municipal staff role/
    );
  });

  // ── 5. Reject nonexistent employee reference ───────────────────────────────
  it('5. Rejects assigning a complaint to a nonexistent employee in pre-save validation', async () => {
    const missingEmployeeAssignment = attachMockModels(
      new ComplaintAssignment({
        complaintId: VALID_COMPLAINT_ID,
        assignedTo: NONEXISTENT_ID,
        assignedBy: MANAGER_USER_ID,
      })
    );

    await assert.rejects(
      async () => ComplaintAssignment.schema.s.hooks.execPre('save', missingEmployeeAssignment, []),
      /Assigned employee user .* does not exist/
    );
  });

  // ── 6. Reject nonexistent complaint reference ──────────────────────────────
  it('6. Rejects assigning a nonexistent complaint reference in pre-save validation', async () => {
    const missingComplaintAssignment = attachMockModels(
      new ComplaintAssignment({
        complaintId: NONEXISTENT_ID,
        assignedTo: STAFF_USER_ID,
        assignedBy: MANAGER_USER_ID,
      })
    );

    await assert.rejects(
      async () => ComplaintAssignment.schema.s.hooks.execPre('save', missingComplaintAssignment, []),
      /Referenced complaint .* does not exist/
    );
  });

  // ── 7. Reject unauthorized manager/dispatcher reference ────────────────────
  it('7. Rejects unauthorized or nonexistent manager/dispatcher (assignedBy) in pre-save validation', async () => {
    // Citizen cannot assign complaints
    const citizenDispatcher = attachMockModels(
      new ComplaintAssignment({
        complaintId: VALID_COMPLAINT_ID,
        assignedTo: STAFF_USER_ID,
        assignedBy: CITIZEN_USER_ID,
      })
    );
    await assert.rejects(
      async () => ComplaintAssignment.schema.s.hooks.execPre('save', citizenDispatcher, []),
      /not authorized as a manager or dispatcher/
    );

    // Ordinary municipal staff cannot act as dispatcher/manager
    const staffDispatcher = attachMockModels(
      new ComplaintAssignment({
        complaintId: VALID_COMPLAINT_ID,
        assignedTo: SECOND_STAFF_ID,
        assignedBy: STAFF_USER_ID,
      })
    );
    await assert.rejects(
      async () => ComplaintAssignment.schema.s.hooks.execPre('save', staffDispatcher, []),
      /not authorized as a manager or dispatcher/
    );

    // Nonexistent manager
    const missingDispatcher = attachMockModels(
      new ComplaintAssignment({
        complaintId: VALID_COMPLAINT_ID,
        assignedTo: STAFF_USER_ID,
        assignedBy: NONEXISTENT_ID,
      })
    );
    await assert.rejects(
      async () => ComplaintAssignment.schema.s.hooks.execPre('save', missingDispatcher, []),
      /Assigning manager\/dispatcher user .* does not exist/
    );
  });

  // ── 8. Test invalid assignment status values ───────────────────────────────
  it('8. Accepts canonical assignment statuses and rejects invalid status values', async () => {
    for (const validStatus of [
      'assigned',
      'accepted',
      'in_progress',
      'resolved',
      'reassigned',
      'cancelled',
    ]) {
      const assignment = new ComplaintAssignment({
        complaintId: VALID_COMPLAINT_ID,
        assignedTo: STAFF_USER_ID,
        assignedBy: MANAGER_USER_ID,
        status: validStatus,
      });
      await assert.doesNotReject(async () => assignment.validate());
    }

    for (const invalidStatus of ['pending', 'closed', 'unknown_status', '']) {
      const badAssignment = new ComplaintAssignment({
        complaintId: VALID_COMPLAINT_ID,
        assignedTo: STAFF_USER_ID,
        assignedBy: MANAGER_USER_ID,
        status: invalidStatus,
      });
      await assert.rejects(
        async () => badAssignment.validate(),
        (err) => {
          assert.ok(err.errors.status, `Expected status validation error for "${invalidStatus}"`);
          return true;
        }
      );
    }
  });

  // ── 9 & 10. Multiple assignments history preservation & chronological sorting ─
  it('9 & 10. Preserves multiple assignment records per complaint and supports chronological/reverse history queries', async () => {
    const historyStore = [];
    const t1 = new Date('2026-12-08T09:00:00.000Z');
    const t2 = new Date('2026-12-08T11:30:00.000Z');

    const record1 = new ComplaintAssignment({
      complaintId: VALID_COMPLAINT_ID,
      assignedTo: STAFF_USER_ID,
      assignedBy: MANAGER_USER_ID,
      assignedAt: t1,
      status: 'reassigned',
    });
    const record2 = new ComplaintAssignment({
      complaintId: VALID_COMPLAINT_ID,
      assignedTo: SECOND_STAFF_ID,
      assignedBy: MANAGER_USER_ID,
      assignedAt: t2,
      status: 'assigned',
    });

    historyStore.push(record1, record2);
    assert.equal(historyStore.length, 2);
    assert.notEqual(historyStore[0]._id.toString(), historyStore[1]._id.toString());
    assert.equal(historyStore[0].assignedTo.toString(), STAFF_USER_ID.toString());
    assert.equal(historyStore[1].assignedTo.toString(), SECOND_STAFF_ID.toString());

    // Verify query sorting & filter construction for both desc (newest first) and asc
    const descHistoryQ = ComplaintAssignment.getAssignmentHistory(VALID_COMPLAINT_ID, {
      sort: 'desc',
      populateUsers: true,
    });
    assert.equal(descHistoryQ.getFilter().complaintId.toString(), VALID_COMPLAINT_ID.toString());
    assert.deepEqual(descHistoryQ.getOptions().sort, { assignedAt: -1, createdAt: -1 });
    assert.ok(descHistoryQ.getPopulatedPaths().includes('assignedTo'));
    assert.ok(descHistoryQ.getPopulatedPaths().includes('assignedBy'));

    const ascHistoryQ = ComplaintAssignment.getAssignmentHistory(VALID_COMPLAINT_ID, {
      sort: 'asc',
    });
    assert.deepEqual(ascHistoryQ.getOptions().sort, { assignedAt: 1, createdAt: 1 });

    // Verify additional query helpers & static helpers
    const assigneeQ = ComplaintAssignment.findByAssignee(STAFF_USER_ID);
    assert.equal(assigneeQ.getFilter().assignedTo.toString(), STAFF_USER_ID.toString());

    const assignerQ = ComplaintAssignment.findByAssigner(MANAGER_USER_ID);
    assert.equal(assignerQ.getFilter().assignedBy.toString(), MANAGER_USER_ID.toString());

    const statusQ = ComplaintAssignment.findByStatus('in_progress');
    assert.equal(statusQ.getFilter().status, 'in_progress');

    const chainedQ = ComplaintAssignment.find()
      .byComplaint(VALID_COMPLAINT_ID)
      .byAssignee(STAFF_USER_ID)
      .byAssigner(MANAGER_USER_ID)
      .byStatus('assigned')
      .newestFirst();
    assert.equal(chainedQ.getFilter().status, 'assigned');
    assert.deepEqual(chainedQ.getOptions().sort, { assignedAt: -1, createdAt: -1 });
  });

  // ── 11. Indexes, strict mode, and TASK-DB-001/005 integration ──────────────
  it('11. Defines required indexes, enforces strict mode, and integrates with User & Complaint models', () => {
    assert.equal(ComplaintAssignment.schema.path('complaintId').options.index, true);
    assert.equal(ComplaintAssignment.schema.path('assignedTo').options.index, true);
    assert.equal(ComplaintAssignment.schema.path('assignedBy').options.index, true);
    assert.equal(ComplaintAssignment.schema.path('status').options.index, true);

    // Ensure no unique index blocks multiple assignments for the same complaint
    assert.notEqual(ComplaintAssignment.schema.path('complaintId').options.unique, true);

    const indexes = ComplaintAssignment.schema.indexes();
    assert.ok(indexes.some(([def]) => def.complaintId === 1 && def.assignedAt === -1));
    assert.ok(indexes.some(([def]) => def.assignedTo === 1 && def.status === 1 && def.assignedAt === -1));
    assert.ok(indexes.some(([def]) => def.assignedBy === 1 && def.assignedAt === -1));

    // Strict mode strips unknown properties
    const strictDoc = new ComplaintAssignment({
      complaintId: VALID_COMPLAINT_ID,
      assignedTo: STAFF_USER_ID,
      assignedBy: MANAGER_USER_ID,
      unauthorizedField: 'ignored',
    });
    assert.equal(strictDoc.toObject().unauthorizedField, undefined);

    // Integration with TASK-DB-001 (User) & TASK-DB-005 (Complaint)
    assert.equal(ComplaintAssignment.schema.path('complaintId').options.ref, Complaint.modelName);
    assert.equal(ComplaintAssignment.schema.path('assignedTo').options.ref, User.modelName);
    assert.equal(ComplaintAssignment.schema.path('assignedBy').options.ref, User.modelName);
  });
});
