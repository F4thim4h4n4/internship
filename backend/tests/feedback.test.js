'use strict';

/**
 * @file backend/tests/feedback.test.js
 * @description Comprehensive automated test suite for TASK-DB-008: Citizen Feedback Mongoose Schema.
 *
 * Verifies:
 *  - Valid feedback submission for a resolved/closed complaint by its creator
 *  - Optional feedback description trimming & length bounds
 *  - Strict integer rating validation (1..5; rejects <1, >5, decimals, strings, missing)
 *  - Pre-save complaint existence & resolved/closed status verification
 *  - Pre-save citizen existence, active status, ownership (`complaint.createdBy === citizenId`), and auth spoofing guard
 *  - Unique `complaintId` index & E11000 duplicate feedback rejection
 *  - Strict mode, timestamps, query helpers, and Complaint/User compatibility
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Feedback = require('../models/Feedback');
const Complaint = require('../models/Complaint');
const User = require('../models/User');

describe('TASK-DB-008: Citizen Feedback Schema & Eligibility Suite', () => {
  const CITIZEN_OWNER_ID = new mongoose.Types.ObjectId();
  const OTHER_CITIZEN_ID = new mongoose.Types.ObjectId();
  const INACTIVE_CITIZEN_ID = new mongoose.Types.ObjectId();
  const NONEXISTENT_ID = new mongoose.Types.ObjectId();

  const RESOLVED_COMPLAINT_ID = new mongoose.Types.ObjectId();
  const CLOSED_COMPLAINT_ID = new mongoose.Types.ObjectId();
  const OPEN_COMPLAINT_ID = new mongoose.Types.ObjectId();
  const IN_PROGRESS_COMPLAINT_ID = new mongoose.Types.ObjectId();

  const complaintsStore = [
    { _id: RESOLVED_COMPLAINT_ID, status: 'Resolved', createdBy: CITIZEN_OWNER_ID },
    { _id: CLOSED_COMPLAINT_ID, status: 'Closed', createdBy: CITIZEN_OWNER_ID },
    { _id: OPEN_COMPLAINT_ID, status: 'Open', createdBy: CITIZEN_OWNER_ID },
    { _id: IN_PROGRESS_COMPLAINT_ID, status: 'In Progress', createdBy: CITIZEN_OWNER_ID },
  ];

  const usersStore = [
    { _id: CITIZEN_OWNER_ID, name: 'Owner Citizen', isActive: true },
    { _id: OTHER_CITIZEN_ID, name: 'Unrelated Citizen', isActive: true },
    { _id: INACTIVE_CITIZEN_ID, name: 'Inactive Citizen', isActive: false },
  ];

  const mockComplaintModel = {
    async findById(id) {
      return complaintsStore.find((c) => c._id.toString() === id.toString()) || null;
    },
  };

  const mockUserModel = {
    async findById(id) {
      return usersStore.find((u) => u._id.toString() === id.toString()) || null;
    },
  };

  function attachMocks(doc, authUserId) {
    doc.$locals.complaintModel = mockComplaintModel;
    doc.$locals.userModel = mockUserModel;
    if (authUserId) {
      doc.$locals.authenticatedUserId = authUserId;
    }
    return doc;
  }

  // ── 1. Valid feedback creation for Resolved and Closed complaints ───────────
  it('1. Accepts valid feedback for Resolved and Closed complaints by the complaint creator', async () => {
    const feedback = attachMocks(
      new Feedback({
        complaintId: RESOLVED_COMPLAINT_ID,
        citizenId: CITIZEN_OWNER_ID,
        rating: 5,
        description: '  Quick pothole repair and polite follow-up.  ',
      }),
      CITIZEN_OWNER_ID
    );

    await assert.doesNotReject(async () => feedback.validate());
    await assert.doesNotReject(async () => Feedback.schema.s.hooks.execPre('save', feedback, []));

    assert.equal(feedback.rating, 5);
    assert.equal(feedback.description, 'Quick pothole repair and polite follow-up.');
    assert.equal(Feedback.schema.options.collection, 'feedback');
    assert.equal(Feedback.schema.options.timestamps, true);
    assert.equal(Feedback.schema.options.strict, true);

    // Also allow omitting optional description on a Closed complaint
    const minimalFeedback = attachMocks(
      new Feedback({
        complaintId: CLOSED_COMPLAINT_ID,
        citizenId: CITIZEN_OWNER_ID,
        rating: 4,
      })
    );
    await assert.doesNotReject(async () => minimalFeedback.validate());
    await assert.doesNotReject(async () => Feedback.schema.s.hooks.execPre('save', minimalFeedback, []));
    assert.equal(minimalFeedback.description, '');
  });

  // ── 2. Strict rating validation (1..5 integer only) ────────────────────────
  it('2. Accepts integer ratings 1..5 and rejects <1, >5, decimals, strings, and missing ratings', async () => {
    for (const validRating of [1, 2, 3, 4, 5]) {
      const fb = new Feedback({
        complaintId: RESOLVED_COMPLAINT_ID,
        citizenId: CITIZEN_OWNER_ID,
        rating: validRating,
      });
      await assert.doesNotReject(async () => fb.validate());
    }

    for (const badRating of [0, -1, 6, 3.5, 4.2, '5', '4', 'excellent', Number.NaN, null, undefined]) {
      const fb = new Feedback({
        complaintId: RESOLVED_COMPLAINT_ID,
        citizenId: CITIZEN_OWNER_ID,
        rating: badRating,
      });
      await assert.rejects(
        async () => fb.validate(),
        (err) => {
          assert.ok(err.errors.rating, `Expected rating validation error for ${JSON.stringify(badRating)}`);
          return true;
        }
      );
    }
  });

  // ── 3. Complaint existence & resolved/closed status gating ─────────────────
  it('3. Rejects feedback for nonexistent, Open, or In Progress complaints', async () => {
    // Nonexistent complaint
    const missingComplaintFb = attachMocks(
      new Feedback({
        complaintId: NONEXISTENT_ID,
        citizenId: CITIZEN_OWNER_ID,
        rating: 4,
      })
    );
    await assert.rejects(
      async () => Feedback.schema.s.hooks.execPre('save', missingComplaintFb, []),
      /Referenced complaint .* does not exist/
    );

    // Open complaint
    const openComplaintFb = attachMocks(
      new Feedback({
        complaintId: OPEN_COMPLAINT_ID,
        citizenId: CITIZEN_OWNER_ID,
        rating: 3,
      })
    );
    await assert.rejects(
      async () => Feedback.schema.s.hooks.execPre('save', openComplaintFb, []),
      /resolved or closed complaint/
    );

    // In Progress complaint
    const inProgressComplaintFb = attachMocks(
      new Feedback({
        complaintId: IN_PROGRESS_COMPLAINT_ID,
        citizenId: CITIZEN_OWNER_ID,
        rating: 3,
      })
    );
    await assert.rejects(
      async () => Feedback.schema.s.hooks.execPre('save', inProgressComplaintFb, []),
      /resolved or closed complaint/
    );
  });

  // ── 4. Citizen existence, ownership & client spoofing protection ───────────
  it('4. Rejects nonexistent citizens, unrelated citizens, inactive citizens, and mismatched authenticatedUserId', async () => {
    // Nonexistent citizen
    const missingCitizenFb = attachMocks(
      new Feedback({
        complaintId: RESOLVED_COMPLAINT_ID,
        citizenId: NONEXISTENT_ID,
        rating: 5,
      })
    );
    await assert.rejects(
      async () => Feedback.schema.s.hooks.execPre('save', missingCitizenFb, []),
      /Referenced citizen user .* does not exist/
    );

    // Unrelated citizen (not complaint.createdBy)
    const unrelatedCitizenFb = attachMocks(
      new Feedback({
        complaintId: RESOLVED_COMPLAINT_ID,
        citizenId: OTHER_CITIZEN_ID,
        rating: 2,
      })
    );
    await assert.rejects(
      async () => Feedback.schema.s.hooks.execPre('save', unrelatedCitizenFb, []),
      /only the citizen who created the complaint can submit feedback/
    );

    // Client-supplied citizenId spoofing against authenticatedUserId
    const spoofedFb = attachMocks(
      new Feedback({
        complaintId: RESOLVED_COMPLAINT_ID,
        citizenId: CITIZEN_OWNER_ID,
        rating: 5,
      }),
      OTHER_CITIZEN_ID
    );
    await assert.rejects(
      async () => Feedback.schema.s.hooks.execPre('save', spoofedFb, []),
      /does not match the authenticated user/
    );

    // Inactive citizen
    const inactiveOwnerComplaintId = new mongoose.Types.ObjectId();
    complaintsStore.push({
      _id: inactiveOwnerComplaintId,
      status: 'Resolved',
      createdBy: INACTIVE_CITIZEN_ID,
    });
    const inactiveCitizenFb = attachMocks(
      new Feedback({
        complaintId: inactiveOwnerComplaintId,
        citizenId: INACTIVE_CITIZEN_ID,
        rating: 4,
      })
    );
    await assert.rejects(
      async () => Feedback.schema.s.hooks.execPre('save', inactiveCitizenFb, []),
      /inactive/
    );
  });

  // ── 5. Required fields, description length & strict mode ───────────────────
  it('5. Enforces required complaintId/citizenId, description max length, and strict schema mode', async () => {
    const missingRefs = new Feedback({ rating: 4 });
    await assert.rejects(
      async () => missingRefs.validate(),
      (err) => {
        assert.ok(err.errors.complaintId);
        assert.ok(err.errors.citizenId);
        return true;
      }
    );

    const tooLongDesc = new Feedback({
      complaintId: RESOLVED_COMPLAINT_ID,
      citizenId: CITIZEN_OWNER_ID,
      rating: 4,
      description: 'X'.repeat(1001),
    });
    await assert.rejects(
      async () => tooLongDesc.validate(),
      (err) => {
        assert.ok(err.errors.description);
        return true;
      }
    );

    const strictFb = new Feedback({
      complaintId: RESOLVED_COMPLAINT_ID,
      citizenId: CITIZEN_OWNER_ID,
      rating: 5,
      extraUnauthorizedField: 'ignored',
    });
    assert.equal(strictFb.toObject().extraUnauthorizedField, undefined);
  });

  // ── 6. Unique constraint, indexes, helpers & model integration ─────────────
  it('6. Enforces unique complaintId index, E11000 handling, query helpers, and Complaint/User refs', () => {
    assert.equal(Feedback.schema.path('complaintId').options.unique, true);
    assert.equal(Feedback.schema.path('citizenId').options.index, true);

    const indexes = Feedback.schema.indexes();
    assert.ok(indexes.some(([def]) => def.rating === 1));
    assert.ok(indexes.some(([def]) => def.citizenId === 1 && def.createdAt === -1));
    assert.ok(indexes.some(([def]) => def.rating === 1 && def.createdAt === -1));

    // E11000 duplicate complaint feedback error
    let handledErr = null;
    const dupErr = new Error('E11000 duplicate key error index: complaintId_1');
    dupErr.name = 'MongoServerError';
    dupErr.code = 11000;
    dupErr.keyPattern = { complaintId: 1 };

    const postHooks = Feedback.schema.s.hooks._posts.get('save') || [];
    const errorHandler = postHooks.find((h) => h.fn && h.fn.length >= 3);
    assert.ok(errorHandler);
    errorHandler.fn(dupErr, null, (err) => {
      handledErr = err;
    });
    assert.match(handledErr.message, /Feedback has already been submitted for this complaint/);

    // Query helpers
    const byComplaintQ = Feedback.findByComplaint(RESOLVED_COMPLAINT_ID);
    assert.equal(byComplaintQ.getFilter().complaintId.toString(), RESOLVED_COMPLAINT_ID.toString());

    const byCitizenQ = Feedback.findByCitizen(CITIZEN_OWNER_ID);
    assert.equal(byCitizenQ.getFilter().citizenId.toString(), CITIZEN_OWNER_ID.toString());

    const byRatingQ = Feedback.findByRating(5);
    assert.equal(byRatingQ.getFilter().rating, 5);
    assert.throws(() => Feedback.findByRating(4.5), /Invalid rating/);

    // Cross-model compatibility
    assert.equal(Feedback.schema.path('complaintId').options.ref, Complaint.modelName);
    assert.equal(Feedback.schema.path('citizenId').options.ref, User.modelName);
  });
});
