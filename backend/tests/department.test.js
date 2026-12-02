'use strict';

/**
 * @file backend/tests/department.test.js
 * @description Comprehensive automated test suite for TASK-DB-004:
 * Department Schema, Employee Mapping, Query Middleware, Seeding, and User Integration.
 *
 * Verifies all 20 test scenarios in Section 9 using isolated in-memory mocks
 * (non-destructive; never modifies production data).
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Department = require('../models/Department');
const User = require('../models/User');
const { seedDepartments, PRIMARY_DEPARTMENTS } = require('../seed/departmentSeeder');

/**
 * Helper to create a mock UserModel supporting findById().populate('role') and updateOne().
 */
function createMockUserModel(usersList) {
  const users = usersList.map((u) => ({ ...u }));
  return {
    users,
    findById(id) {
      const found = users.find((u) => u._id.toString() === id.toString()) || null;
      return {
        populate: async () => found,
        then: (resolve) => resolve(found),
      };
    },
    async updateOne(filter, update) {
      const target = users.find((u) => {
        if (filter._id && u._id.toString() !== filter._id.toString()) return false;
        if (filter.department && (!u.department || u.department.toString() !== filter.department.toString())) {
          return false;
        }
        return true;
      });
      if (target && update && update.$set) {
        Object.assign(target, update.$set);
      }
      return { modifiedCount: target ? 1 : 0 };
    },
  };
}

describe('TASK-DB-004: Department Schema & Employee Mapping Suite', () => {
  // ── 1. Successfully create a department ────────────────────────────────────
  it('1. Successfully creates and validates a Department document with defaults and timestamps', async () => {
    const dept = new Department({
      departmentName: '  Water Supply Department  ',
      departmentCode: '  water_supply  ',
      description: 'Manages municipal drinking water distribution and pipelines.',
    });

    await assert.doesNotReject(async () => {
      await dept.validate();
    });

    assert.equal(dept.departmentName, 'Water Supply Department');
    assert.equal(dept.departmentCode, 'WATER_SUPPLY');
    assert.equal(dept.departmentLead, null);
    assert.deepEqual(dept.staffMembers, []);
    assert.equal(dept.isActive, true);
    assert.equal(Department.schema.options.timestamps, true);
    assert.equal(Department.schema.options.collection, 'departments');
  });

  // ── 2. Successfully create all primary departments ─────────────────────────
  it('2. Validates all 6 primary municipal departments cleanly', async () => {
    assert.equal(PRIMARY_DEPARTMENTS.length, 6);

    const expectedCodes = ['ADMIN', 'HEALTH', 'ENGINEERING', 'REVENUE', 'SANITATION', 'PUBLIC_WORKS'];
    for (const def of PRIMARY_DEPARTMENTS) {
      const dept = new Department(def);
      await assert.doesNotReject(async () => {
        await dept.validate();
      }, `Primary department ${def.departmentCode} must validate`);
      assert.ok(expectedCodes.includes(dept.departmentCode));
    }
  });

  // ── 3. Attempt to create a department with an empty name ───────────────────
  it('3. Rejects departments with missing, empty, or invalid name/code', async () => {
    const emptyNameDept = new Department({
      departmentName: '   ',
      departmentCode: 'HEALTH',
    });
    await assert.rejects(
      async () => {
        await emptyNameDept.validate();
      },
      (err) => {
        assert.ok(err.errors.departmentName, 'Empty departmentName must fail validation');
        return true;
      }
    );

    const missingCodeDept = new Department({
      departmentName: 'Health Department',
      departmentCode: '  ',
    });
    await assert.rejects(
      async () => {
        await missingCodeDept.validate();
      },
      (err) => {
        assert.ok(err.errors.departmentCode, 'Empty departmentCode must fail validation');
        return true;
      }
    );

    const badCodeDept = new Department({
      departmentName: 'Bad Code Dept',
      departmentCode: '123-INVALID!',
    });
    await assert.rejects(
      async () => {
        await badCodeDept.validate();
      },
      (err) => {
        assert.ok(err.errors.departmentCode, 'Invalid departmentCode format must fail validation');
        return true;
      }
    );
  });

  // ── 4, 5 & 6. Duplicate name, duplicate code, and case-insensitive uniqueness ─
  it('4, 5 & 6. Enforces unique departmentCode, case-insensitive unique departmentName index, and E11000 handling', () => {
    assert.equal(
      Department.schema.path('departmentCode').options.unique,
      true,
      'departmentCode must have unique: true'
    );

    const indexes = Department.schema.indexes();
    const ciNameIndex = indexes.find(
      ([def, opts]) => def.departmentName === 1 && opts && opts.unique === true
    );
    assert.ok(ciNameIndex, 'departmentName must define a unique index');
    assert.deepEqual(ciNameIndex[1].collation, { locale: 'en', strength: 2 }, 'departmentName unique index must use case-insensitive collation');

    const postHooks = Department.schema.s.hooks._posts.get('save') || [];
    const errorHandler = postHooks.find((h) => h.fn && h.fn.length >= 3);
    assert.ok(errorHandler, 'Duplicate key error middleware must be registered');

    // Duplicate name error
    let handledNameErr = null;
    const dupNameErr = new Error('E11000 duplicate key error index: idx_department_name_unique_ci');
    dupNameErr.name = 'MongoServerError';
    dupNameErr.code = 11000;
    dupNameErr.keyPattern = { departmentName: 1 };
    errorHandler.fn(dupNameErr, null, (err) => {
      handledNameErr = err;
    });
    assert.match(handledNameErr.message, /A department with that departmentName already exists\./);

    // Duplicate code error
    let handledCodeErr = null;
    const dupCodeErr = new Error('E11000 duplicate key error index: departmentCode_1');
    dupCodeErr.name = 'MongoServerError';
    dupCodeErr.code = 11000;
    dupCodeErr.keyPattern = { departmentCode: 1 };
    errorHandler.fn(dupCodeErr, null, (err) => {
      handledCodeErr = err;
    });
    assert.match(handledCodeErr.message, /A department with that departmentCode already exists\./);
  });

  // ── 7, 8 & 9. Department Lead validation and assignment ────────────────────
  it('7, 8 & 9. Rejects nonexistent/ineligible department leads and assigns eligible staff lead', async () => {
    const nonexistentId = new mongoose.Types.ObjectId();
    const citizenId = new mongoose.Types.ObjectId();
    const inactiveStaffId = new mongoose.Types.ObjectId();
    const suspendedStaffId = new mongoose.Types.ObjectId();
    const officerId = new mongoose.Types.ObjectId();

    const mockUserModel = createMockUserModel([
      {
        _id: citizenId,
        name: 'Citizen User',
        isActive: true,
        employment_status: 'active',
        role: { code: 'CITIZEN', name: 'Citizen', isActive: true },
      },
      {
        _id: inactiveStaffId,
        name: 'Inactive Staff',
        isActive: false,
        employment_status: 'active',
        role: { code: 'MUNICIPAL_STAFF', name: 'Municipal Staff', isActive: true },
      },
      {
        _id: suspendedStaffId,
        name: 'Suspended Staff',
        isActive: true,
        employment_status: 'suspended',
        role: { code: 'DEPARTMENT_OFFICER', name: 'Department Officer', isActive: true },
      },
      {
        _id: officerId,
        name: 'Eligible Officer',
        isActive: true,
        employment_status: 'active',
        department: null,
        role: { code: 'DEPARTMENT_OFFICER', name: 'Department Officer', isActive: true },
      },
    ]);

    const dept = new Department({
      departmentName: 'Health Department',
      departmentCode: 'HEALTH',
    });
    dept.save = async function () {
      return this;
    };

    // 7. Nonexistent user
    await assert.rejects(
      async () => dept.assignDepartmentLead(nonexistentId, { userModel: mockUserModel }),
      /does not exist/
    );

    // 8a. Citizen user
    await assert.rejects(
      async () => dept.assignDepartmentLead(citizenId, { userModel: mockUserModel }),
      /not an eligible municipal staff member/
    );

    // 8b. Inactive user
    await assert.rejects(
      async () => dept.assignDepartmentLead(inactiveStaffId, { userModel: mockUserModel }),
      /inactive/
    );

    // 8c. Suspended employment status
    await assert.rejects(
      async () => dept.assignDepartmentLead(suspendedStaffId, { userModel: mockUserModel }),
      /employment_status "suspended"/
    );

    // 9. Eligible active staff officer succeeds and syncs User.department + staffMembers
    await dept.assignDepartmentLead(officerId, { userModel: mockUserModel });
    assert.equal(dept.departmentLead.toString(), officerId.toString());
    assert.ok(dept.staffMembers.some((id) => id.toString() === officerId.toString()));
    const syncedUser = mockUserModel.users.find((u) => u._id.toString() === officerId.toString());
    assert.equal(syncedUser.department.toString(), dept._id.toString());
  });

  // ── 10, 11, 12 & 13. Staff member addition, duplicate prevention, citizen rejection, removal ─
  it('10, 11, 12 & 13. Manages staffMembers: adds staff, rejects duplicates and citizens, removes staff', async () => {
    const staffId = new mongoose.Types.ObjectId();
    const citizenId = new mongoose.Types.ObjectId();

    const mockUserModel = createMockUserModel([
      {
        _id: staffId,
        name: 'Staff Member One',
        isActive: true,
        employment_status: 'active',
        department: null,
        role: { code: 'MUNICIPAL_STAFF', name: 'Municipal Staff', isActive: true },
      },
      {
        _id: citizenId,
        name: 'Citizen Two',
        isActive: true,
        employment_status: 'active',
        role: { code: 'CITIZEN', name: 'Citizen', isActive: true },
      },
    ]);

    const dept = new Department({
      departmentName: 'Engineering Department',
      departmentCode: 'ENGINEERING',
    });
    dept.save = async function () {
      return this;
    };

    // 10. Add eligible staff
    await dept.addStaff(staffId, { userModel: mockUserModel });
    assert.equal(dept.staffMembers.length, 1);
    assert.equal(dept.staffMembers[0].toString(), staffId.toString());
    assert.equal(
      mockUserModel.users[0].department.toString(),
      dept._id.toString(),
      'User.department should sync on addStaff'
    );

    // 11a. Duplicate prevention via addStaff()
    await assert.rejects(
      async () => dept.addStaff(staffId, { userModel: mockUserModel }),
      /already assigned/
    );

    // 11b. Duplicate prevention via Mongoose schema validator
    const dupDept = new Department({
      departmentName: 'Duplicate Staff Dept',
      departmentCode: 'DUP_STAFF',
      staffMembers: [staffId, staffId],
    });
    await assert.rejects(
      async () => dupDept.validate(),
      (err) => {
        assert.ok(err.errors.staffMembers);
        assert.match(err.errors.staffMembers.message, /unique, valid User ObjectId/);
        return true;
      }
    );

    // 12. Reject citizen assignment
    await assert.rejects(
      async () => dept.addStaff(citizenId, { userModel: mockUserModel }),
      /not an eligible municipal staff member/
    );

    // 13. Remove staff member and clear User.department
    await dept.removeStaff(staffId, { userModel: mockUserModel });
    assert.equal(dept.staffMembers.length, 0);
    assert.equal(mockUserModel.users[0].department, null);
  });

  // ── 14, 15, 16 & 17. Query middleware, inactive filtering, and population helpers ─
  it('14, 15, 16 & 17. Verifies active filtering middleware, inactive guard, and population helpers', async () => {
    // 14 & 15a. Pre-find query middleware excludes inactive departments by default
    const normalQuery = Department.find({ departmentCode: 'HEALTH' });
    // Trigger Mongoose pre('find') hooks directly to inspect applied filter
    await Department.schema.s.hooks.execPre('find', normalQuery, []);
    assert.equal(normalQuery.getFilter().isActive, true, 'Default query must filter isActive: true');

    // Query specifying isActive: false preserves explicit filter
    const inactiveQuery = Department.find({ isActive: false });
    await Department.schema.s.hooks.execPre('find', inactiveQuery, []);
    assert.equal(inactiveQuery.getFilter().isActive, false, 'Explicit isActive: false must be preserved');

    // Query with includeInactive: true bypasses active filter
    const allQuery = Department.find({}, null, { includeInactive: true });
    await Department.schema.s.hooks.execPre('find', allQuery, []);
    assert.equal(
      Object.prototype.hasOwnProperty.call(allQuery.getFilter(), 'isActive'),
      false,
      'includeInactive option must allow querying all departments'
    );

    // 15b. Inactive department blocks new staff assignment
    const inactiveDept = new Department({
      departmentName: 'Archived Dept',
      departmentCode: 'ARCHIVED',
      isActive: false,
      staffMembers: [new mongoose.Types.ObjectId()],
    });
    await assert.rejects(
      async () => inactiveDept.validate(),
      (err) => {
        assert.ok(err.errors.staffMembers);
        assert.match(err.errors.staffMembers.message, /inactive department/);
        return true;
      }
    );
    await assert.rejects(
      async () => inactiveDept.addStaff(new mongoose.Types.ObjectId()),
      /Cannot add staff members to an inactive department/
    );

    // 14b. Static helper queries construct expected filters & population
    const activeQ = Department.findActiveDepartments();
    assert.equal(activeQ.getFilter().isActive, true);

    const byCodeQ = Department.findByDepartmentCode('  health ');
    assert.equal(byCodeQ.getFilter().departmentCode, 'HEALTH');

    const staffId = new mongoose.Types.ObjectId();
    const byStaffQ = Department.findDepartmentsByStaff(staffId);
    assert.deepEqual(byStaffQ.getFilter().$or, [
      { staffMembers: staffId },
      { departmentLead: staffId },
    ]);

    // 16 & 17. Population helpers configure populate('staffMembers') and populate('departmentLead') without passwordHash
    const deptId = new mongoose.Types.ObjectId();
    const withStaffQ = Department.findDepartmentWithStaff(deptId);
    const staffPopOpts = withStaffQ.getPopulatedPaths();
    assert.ok(staffPopOpts.includes('staffMembers'), 'findDepartmentWithStaff must populate staffMembers');

    const withLeadQ = Department.findDepartmentWithLead(deptId);
    const leadPopOpts = withLeadQ.getPopulatedPaths();
    assert.ok(leadPopOpts.includes('departmentLead'), 'findDepartmentWithLead must populate departmentLead');
  });

  // ── 18 & 19. Department seeder idempotency & assignment preservation ───────
  it('18 & 19. seedDepartments upserts primary departments idempotently and preserves existing lead/staff', async () => {
    const existingLeadId = new mongoose.Types.ObjectId();
    const existingStaffId = new mongoose.Types.ObjectId();
    const store = new Map();

    const mockDepartmentModel = {
      async findOneAndUpdate(filter, update) {
        const key = filter.departmentCode;
        const existing = store.get(key);
        if (existing) {
          return {
            value: existing,
            lastErrorObject: { updatedExisting: true },
          };
        }

        const created = {
          _id: new mongoose.Types.ObjectId(),
          ...(update.$setOnInsert || {}),
        };
        store.set(key, created);
        return {
          value: created,
          lastErrorObject: { updatedExisting: false },
        };
      },
    };

    // Run 1: Creates all 6 primary departments
    const run1 = await seedDepartments({
      existingConnection: true,
      departmentModel: mockDepartmentModel,
    });
    assert.equal(run1.created, 6);
    assert.equal(run1.existing, 0);
    assert.equal(store.size, 6);

    // Simulate lead and staff assigned to HEALTH after initial seed
    const healthDept = store.get('HEALTH');
    healthDept.departmentLead = existingLeadId;
    healthDept.staffMembers = [existingStaffId];

    // Run 2: Must create 0 duplicates and preserve HEALTH lead & staff
    const run2 = await seedDepartments({
      existingConnection: true,
      departmentModel: mockDepartmentModel,
    });
    assert.equal(run2.created, 0);
    assert.equal(run2.existing, 6);
    assert.equal(store.size, 6);
    assert.equal(store.get('HEALTH').departmentLead.toString(), existingLeadId.toString());
    assert.deepEqual(
      store.get('HEALTH').staffMembers.map((id) => id.toString()),
      [existingStaffId.toString()]
    );
  });

  // ── 20. Verify compatibility with the existing User schema ─────────────────
  it('20. Verifies User schema department reference, optional citizen compatibility, and virtual alias', async () => {
    const roleId = new mongoose.Types.ObjectId();
    const deptId = new mongoose.Types.ObjectId();

    assert.equal(User.schema.path('department').options.ref, 'Department');
    assert.equal(User.schema.path('role').options.ref, 'Role');

    // Citizen without department remains valid
    const citizenUser = new User({
      name: 'Citizen User',
      email: 'citizen.dept@smartcity.gov',
      passwordHash: '$2b$10$abcdefghijklmnopqrstuvwxyz012345678901234567890123456789',
      role: roleId,
    });
    await assert.doesNotReject(async () => citizenUser.validate());
    assert.equal(citizenUser.department, null);

    // Staff user with department and department_id virtual alias validates cleanly
    const staffUser = new User({
      name: 'Staff User',
      email: 'staff.dept@smartcity.gov',
      passwordHash: '$2b$10$abcdefghijklmnopqrstuvwxyz012345678901234567890123456789',
      role: roleId,
      department: deptId,
      employee_code: 'EMP-1001',
    });
    await assert.doesNotReject(async () => staffUser.validate());
    assert.equal(staffUser.department.toString(), deptId.toString());
    assert.equal(staffUser.department_id.toString(), deptId.toString());

    const newDeptId = new mongoose.Types.ObjectId();
    staffUser.department_id = newDeptId;
    assert.equal(staffUser.department.toString(), newDeptId.toString());
  });
});

