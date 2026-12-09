'use strict';

/**
 * @file backend/tests/attendance.test.js
 * @description Comprehensive automated test suite for TASK-DB-009: Staff Attendance Mongoose Schema.
 *
 * Covers all 16 verification scenarios in Section 10 using isolated in-memory mocks
 * (non-destructive; never modifies production collections).
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Attendance = require('../models/Attendance');
const User = require('../models/User');

describe('TASK-DB-009: Staff Attendance Schema & Biometric Consent Suite', () => {
  const STAFF_ID = new mongoose.Types.ObjectId();
  const SUPERVISOR_ID = new mongoose.Types.ObjectId();
  const CITIZEN_ID = new mongoose.Types.ObjectId();
  const NONEXISTENT_ID = new mongoose.Types.ObjectId();

  const usersStore = [
    {
      _id: STAFF_ID,
      name: 'Municipal Staff 1',
      isActive: true,
      employment_status: 'active',
      role: { code: 'MUNICIPAL_STAFF', name: 'Municipal Staff', isActive: true },
    },
    {
      _id: SUPERVISOR_ID,
      name: 'Department Supervisor',
      isActive: true,
      employment_status: 'active',
      role: { code: 'DEPARTMENT_OFFICER', name: 'Department Officer', isActive: true },
    },
    {
      _id: CITIZEN_ID,
      name: 'Citizen User',
      isActive: true,
      employment_status: 'active',
      role: { code: 'CITIZEN', name: 'Citizen', isActive: true },
    },
  ];

  const mockUserModel = {
    findById(id) {
      const found = usersStore.find((u) => u._id.toString() === id.toString()) || null;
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

  function createMockAttendanceModel(activeSessions = []) {
    return {
      async exists(filter) {
        const match = activeSessions.find((s) => {
          if (filter.employeeId && s.employeeId.toString() !== filter.employeeId.toString()) {
            return false;
          }
          if (filter.punchOut === null && s.punchOut !== null) {
            return false;
          }
          if (filter._id && filter._id.$ne && s._id.toString() === filter._id.$ne.toString()) {
            return false;
          }
          return true;
        });
        return match ? { _id: match._id } : null;
      },
    };
  }

  function attachMocks(doc, activeSessions = []) {
    doc.$locals.userModel = mockUserModel;
    doc.$locals.roleModel = mockRoleModel;
    doc.$locals.attendanceModel = createMockAttendanceModel(activeSessions);
    return doc;
  }

  // ── 1 & 2. Valid staff attendance & citizen rejection ──────────────────────
  it('1 & 2. Creates attendance for valid staff user and rejects citizen accounts', async () => {
    const validPunchIn = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const expectedUtcDate = Attendance.normalizeToUtcMidnight(validPunchIn).toISOString();
    const record = attachMocks(
      new Attendance({
        employeeId: STAFF_ID,
        punchIn: validPunchIn,
        location: { latitude: 9.9312, longitude: 76.2673 },
        verificationType: 'face',
        biometricConsent: true,
        verificationDetails: {
          verifiedAt: validPunchIn,
          confidenceScore: 0.96,
          livenessResult: 'passed',
          confidenceDecision: 'high_confidence',
        },
      })
    );

    await assert.doesNotReject(async () => record.validate());
    await assert.doesNotReject(async () => Attendance.schema.s.hooks.execPre('save', record, []));

    assert.equal(record.employeeId.toString(), STAFF_ID.toString());
    assert.equal(record.verificationType, 'face');
    assert.equal(record.biometricConsent, true);
    assert.equal(record.punchOut, null);
    assert.equal(record.attendanceDate.toISOString(), expectedUtcDate);
    assert.equal(Attendance.schema.options.collection, 'attendance');
    assert.equal(Attendance.schema.options.strict, true);
    assert.equal(Attendance.schema.options.timestamps, true);

    // 2. Citizen rejected in pre-save
    const citizenRecord = attachMocks(
      new Attendance({
        employeeId: CITIZEN_ID,
        punchIn: validPunchIn,
        verificationType: 'face',
        biometricConsent: true,
      })
    );
    await assert.rejects(
      async () => Attendance.schema.s.hooks.execPre('save', citizenRecord, []),
      /citizens cannot log staff attendance/
    );

    // Nonexistent user rejected
    const unknownUserRecord = attachMocks(
      new Attendance({
        employeeId: NONEXISTENT_ID,
        punchIn: validPunchIn,
        verificationType: 'face',
        biometricConsent: true,
      })
    );
    await assert.rejects(
      async () => Attendance.schema.s.hooks.execPre('save', unknownUserRecord, []),
      /does not exist/
    );
  });

  // ── 3, 4, 5, 6 & 7. Punch-in & punch-out date validations ──────────────────
  it('3, 4, 5, 6 & 7. Validates punchIn dates, future skew, null punchOut, and punchOut > punchIn', async () => {
    const tIn = new Date(Date.now() - 8 * 60 * 60 * 1000);

    // 4a. Invalid punchIn date
    const invalidDateDoc = new Attendance({
      employeeId: STAFF_ID,
      punchIn: new Date('invalid-date'),
      verificationType: 'face',
      biometricConsent: true,
    });
    await assert.rejects(async () => invalidDateDoc.validate());

    // 4b. Future punchIn beyond 5-minute clock-skew tolerance
    const farFuture = new Date(Date.now() + 30 * 60 * 1000);
    const futureDoc = new Attendance({
      employeeId: STAFF_ID,
      punchIn: farFuture,
      verificationType: 'face',
      biometricConsent: true,
    });
    await assert.rejects(
      async () => futureDoc.validate(),
      (err) => {
        assert.ok(err.errors.punchIn);
        return true;
      }
    );

    // 5. punchOut null allowed
    const openSession = new Attendance({
      employeeId: STAFF_ID,
      punchIn: tIn,
      punchOut: null,
      verificationType: 'face',
      biometricConsent: true,
    });
    await assert.doesNotReject(async () => openSession.validate());

    // 6. punchOut earlier than or equal to punchIn rejected
    for (const badOut of [new Date(tIn.getTime() - 30 * 60 * 1000), tIn]) {
      const badOutDoc = new Attendance({
        employeeId: STAFF_ID,
        punchIn: tIn,
        punchOut: badOut,
        verificationType: 'face',
        biometricConsent: true,
      });
      await assert.rejects(
        async () => badOutDoc.validate(),
        (err) => {
          assert.ok(err.errors.punchOut);
          return true;
        }
      );
    }

    // 7. Valid punchOut accepted (and punchOutSession helper works)
    const tOut = new Date(tIn.getTime() + 7 * 60 * 60 * 1000);
    openSession.save = async function () {
      await this.validate();
      return this;
    };
    await openSession.punchOutSession(tOut);
    assert.equal(openSession.punchOut.toISOString(), tOut.toISOString());
    await assert.rejects(async () => openSession.punchOutSession(new Date()), /already been punched out/);
  });

  // ── 8 & 9. GPS coordinate boundary validations ─────────────────────────────
  it('8 & 9. Validates GPS latitude/longitude boundaries and rejects invalid coordinates', async () => {
    const tIn = new Date(Date.now() - 2 * 60 * 60 * 1000);

    for (const coords of [
      { latitude: 0, longitude: 0 },
      { latitude: -90, longitude: -180 },
      { latitude: 90, longitude: 180 },
    ]) {
      const validLoc = new Attendance({
        employeeId: STAFF_ID,
        punchIn: tIn,
        location: coords,
        verificationType: 'face',
        biometricConsent: true,
      });
      await assert.doesNotReject(async () => validLoc.validate());
    }

    for (const badCoords of [
      { latitude: -91, longitude: 76 },
      { latitude: 91, longitude: 76 },
      { latitude: 10, longitude: -181 },
      { latitude: 10, longitude: 181 },
      { latitude: 10 },
      { longitude: 76 },
      { latitude: Number.NaN, longitude: 76 },
    ]) {
      const badLoc = new Attendance({
        employeeId: STAFF_ID,
        punchIn: tIn,
        location: badCoords,
        verificationType: 'face',
        biometricConsent: true,
      });
      await assert.rejects(async () => badLoc.validate());
    }
  });

  // ── 10, 11, 12 & 13. Verification types, consent default & manual workflow ─
  it('10, 11, 12 & 13. Enforces verificationType enum, biometricConsent default false, and authorized manual workflow', async () => {
    const tIn = new Date(Date.now() - 2 * 60 * 60 * 1000);

    // 11. biometricConsent defaults to false
    const defaultConsentDoc = new Attendance({
      employeeId: STAFF_ID,
      punchIn: tIn,
      verificationType: 'device_card',
    });
    assert.equal(defaultConsentDoc.biometricConsent, false);
    await assert.doesNotReject(async () => defaultConsentDoc.validate());

    // 12. face verification rejected without biometricConsent: true
    const noConsentFace = new Attendance({
      employeeId: STAFF_ID,
      punchIn: tIn,
      verificationType: 'face',
      biometricConsent: false,
    });
    await assert.rejects(
      async () => noConsentFace.validate(),
      (err) => {
        assert.ok(err.errors.biometricConsent);
        return true;
      }
    );

    // 10. Invalid verificationType (including GPS alone) rejected
    for (const badType of ['gps', 'GPS', 'Face Recognition', 'unknown', '']) {
      const badTypeDoc = new Attendance({
        employeeId: STAFF_ID,
        punchIn: tIn,
        verificationType: badType,
        biometricConsent: true,
      });
      await assert.rejects(
        async () => badTypeDoc.validate(),
        (err) => {
          assert.ok(err.errors.verificationType, `Expected rejection for verificationType "${badType}"`);
          return true;
        }
      );
    }

    // 13a. Manual verification rejected without verifiedBy / remarks
    const incompleteManual = new Attendance({
      employeeId: STAFF_ID,
      punchIn: tIn,
      verificationType: 'manual',
    });
    await assert.rejects(async () => incompleteManual.validate());

    // 13b. Manual self-verification rejected
    const selfManual = new Attendance({
      employeeId: STAFF_ID,
      punchIn: tIn,
      verificationType: 'manual',
      verificationDetails: {
        verifiedBy: STAFF_ID,
        remarks: 'Self verified',
      },
    });
    await assert.rejects(
      async () => selfManual.validate(),
      (err) => {
        assert.ok(err.errors.verificationDetails);
        return true;
      }
    );

    // 13c. Manual verification by citizen rejected in pre-save
    const citizenVerifierManual = attachMocks(
      new Attendance({
        employeeId: STAFF_ID,
        punchIn: tIn,
        verificationType: 'manual',
        verificationDetails: {
          verifiedBy: CITIZEN_ID,
          remarks: 'Camera outage fallback',
        },
      })
    );
    await assert.doesNotReject(async () => citizenVerifierManual.validate());
    await assert.rejects(
      async () => Attendance.schema.s.hooks.execPre('save', citizenVerifierManual, []),
      /not authorized to approve manual attendance/
    );

    // 13d. Authorized supervisor manual fallback succeeds
    const validManual = attachMocks(
      new Attendance({
        employeeId: STAFF_ID,
        punchIn: tIn,
        verificationType: 'manual',
        verificationDetails: {
          verifiedAt: tIn,
          verifiedBy: SUPERVISOR_ID,
          remarks: 'Scanner offline; supervisor verified presence.',
          manualFallbackUsed: true,
          fallbackReason: 'Webcam hardware failure',
        },
      })
    );
    await assert.doesNotReject(async () => validManual.validate());
    await assert.doesNotReject(async () => Attendance.schema.s.hooks.execPre('save', validManual, []));
  });

  // ── 14. Duplicate active attendance session prevention ─────────────────────
  it('14. Prevents duplicate active attendance sessions (punchOut === null) via pre-save and E11000', async () => {
    const tIn = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const existingOpenSessionId = new mongoose.Types.ObjectId();

    const duplicateActiveSession = attachMocks(
      new Attendance({
        employeeId: STAFF_ID,
        punchIn: tIn,
        punchOut: null,
        verificationType: 'face',
        biometricConsent: true,
      }),
      [{ _id: existingOpenSessionId, employeeId: STAFF_ID, punchOut: null }]
    );

    await assert.rejects(
      async () => Attendance.schema.s.hooks.execPre('save', duplicateActiveSession, []),
      /already has an active attendance session/
    );

    // E11000 partial unique index error handling
    let handledErr = null;
    const dupErr = new Error('E11000 duplicate key error index: idx_unique_active_attendance_session');
    dupErr.name = 'MongoServerError';
    dupErr.code = 11000;
    const postHooks = Attendance.schema.s.hooks._posts.get('save') || [];
    const errorHandler = postHooks.find((h) => h.fn && h.fn.length >= 3);
    assert.ok(errorHandler);
    errorHandler.fn(dupErr, null, (err) => {
      handledErr = err;
    });
    assert.match(handledErr.message, /already has an active attendance session/);
  });

  // ── 15 & 16. Query helpers, indexes, strict mode & User integration ────────
  it('15 & 16. Verifies indexes, strict mode, query helpers, and User model compatibility', () => {
    assert.equal(Attendance.schema.path('employeeId').options.index, true);
    assert.equal(Attendance.schema.path('attendanceDate').options.index, true);
    assert.equal(Attendance.schema.path('verificationType').options.index, true);

    const indexes = Attendance.schema.indexes();
    const activePartialIdx = indexes.find(
      ([def, opts]) => def.employeeId === 1 && opts && opts.unique === true && opts.partialFilterExpression
    );
    assert.ok(activePartialIdx, 'Partial unique active session index must exist');
    assert.deepEqual(activePartialIdx[1].partialFilterExpression, { punchOut: null });

    const dailyShiftIdx = indexes.find(
      ([def, opts]) =>
        def.employeeId === 1 &&
        def.attendanceDate === 1 &&
        def.shift_id === 1 &&
        opts &&
        opts.unique === true
    );
    assert.ok(dailyShiftIdx, 'Shift-aware unique daily index must exist');

    // Strict mode strips unknown fields and rejects raw image storage
    const strictRecord = new Attendance({
      employeeId: STAFF_ID,
      verificationType: 'face',
      biometricConsent: true,
      rawFaceImageBase64: 'should-never-be-stored',
    });
    assert.equal(strictRecord.toObject().rawFaceImageBase64, undefined);

    // Query helpers
    const byEmpQ = Attendance.findByEmployee(STAFF_ID);
    assert.equal(byEmpQ.getFilter().employeeId.toString(), STAFF_ID.toString());

    const byDateQ = Attendance.findByDate('2026-12-09T14:22:00.000Z');
    assert.equal(byDateQ.getFilter().attendanceDate.toISOString(), '2026-12-09T00:00:00.000Z');

    const activeQ = Attendance.findActiveSession(STAFF_ID);
    assert.equal(activeQ.getFilter().punchOut, null);

    const openListQ = Attendance.findEmployeesNotPunchedOut();
    assert.equal(openListQ.getFilter().punchOut, null);

    const byTypeQ = Attendance.findByVerificationType('face');
    assert.equal(byTypeQ.getFilter().verificationType, 'face');
    assert.throws(() => Attendance.findByVerificationType('gps'), /Invalid verificationType/);

    const sortedQ = Attendance.getHistorySortedByPunchIn({}, 'asc');
    assert.deepEqual(sortedQ.getOptions().sort, { punchIn: 1 });

    // TASK-DB-001 User model reference integration
    assert.equal(Attendance.schema.path('employeeId').options.ref, User.modelName);
    assert.equal(
      Attendance.schema.path('verificationDetails').schema.path('verifiedBy').options.ref,
      User.modelName
    );
  });
});
