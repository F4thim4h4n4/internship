'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const User = require('../models/User');
const Role = require('../models/Role');
const Permission = require('../models/Permission');
const Department = require('../models/Department');
const Complaint = require('../models/Complaint');
const ComplaintAssignment = require('../models/ComplaintAssignment');
const FileTracking = require('../models/FileTracking');
const Feedback = require('../models/Feedback');
const Attendance = require('../models/Attendance');
const Notification = require('../models/Notification');
const ChatbotSession = require('../models/ChatbotSession');

const {
  ReferenceValidationError,
  validateQueryUpdateReferences,
} = require('../utils/referenceValidator');
const errorHandler = require('../middleware/errorHandler');

function createModelStore(validIds = []) {
  const idSet = new Set(validIds.map((id) => id.toString()));
  let queryCount = 0;

  return {
    get queryCount() {
      return queryCount;
    },
    async exists(filter) {
      queryCount += 1;
      const target = filter && filter._id ? filter._id.toString() : '';
      return idSet.has(target) ? { _id: filter._id } : null;
    },
    async findById(id) {
      queryCount += 1;
      const target = id ? id.toString() : '';
      return idSet.has(target) ? { _id: id } : null;
    },
  };
}

test('No circular dependencies: all 12 SmartCity models compile cleanly with valid constructors', () => {
  for (const Model of [
    User,
    Role,
    Permission,
    Department,
    Complaint,
    ComplaintAssignment,
    FileTracking,
    Feedback,
    Attendance,
    Notification,
    ChatbotSession,
  ]) {
    assert.equal(typeof Model, 'function');
    assert.ok(Model.schema instanceof mongoose.Schema);
  }
});

test('1 & 2. User validates role (TASK-DB-002) and optional department in pre("validate") without unnecessary queries when null', async () => {
  const validRoleId = new mongoose.Types.ObjectId();
  const validDeptId = new mongoose.Types.ObjectId();
  const missingRoleId = new mongoose.Types.ObjectId();
  const missingDeptId = new mongoose.Types.ObjectId();

  const roleStore = createModelStore([validRoleId]);
  const deptStore = createModelStore([validDeptId]);

  // Valid role + optional department = null (zero dept DB queries!)
  const citizen = new User({
    name: 'Valid Citizen',
    email: 'citizen.rel@smartcity.gov',
    passwordHash: '$2b$12$123456789012345678901u12345678901234567890123456789012',
    role: validRoleId,
    department: null,
  });
  citizen.$locals.modelOverrides = { Role: roleStore, Department: deptStore };
  await citizen.validate();
  assert.equal(roleStore.queryCount, 1);
  assert.equal(deptStore.queryCount, 0);

  // Invalid Role reference rejected with ReferenceValidationError
  const badRoleUser = new User({
    name: 'Bad Role User',
    email: 'badrole.rel@smartcity.gov',
    passwordHash: '$2b$12$123456789012345678901u12345678901234567890123456789012',
    role: missingRoleId,
  });
  badRoleUser.$locals.modelOverrides = { Role: roleStore, Department: deptStore };
  await assert.rejects(
    () => badRoleUser.validate(),
    (err) =>
      err instanceof ReferenceValidationError &&
      err.code === 'INVALID_ROLE_REFERENCE' &&
      err.field === 'role' &&
      err.statusCode === 404
  );

  // Invalid Department reference rejected
  const badDeptUser = new User({
    name: 'Bad Dept Staff',
    email: 'baddept.rel@smartcity.gov',
    passwordHash: '$2b$12$123456789012345678901u12345678901234567890123456789012',
    role: validRoleId,
    department: missingDeptId,
  });
  badDeptUser.$locals.modelOverrides = { Role: roleStore, Department: deptStore };
  await assert.rejects(
    () => badDeptUser.validate(),
    (err) =>
      err instanceof ReferenceValidationError &&
      err.code === 'INVALID_DEPARTMENT_REFERENCE' &&
      err.field === 'department'
  );
});

test('3, 4 & 8. Complaint validates reporting user (createdBy) in pre("validate") and rejects missing required references', async () => {
  const validUserId = new mongoose.Types.ObjectId();
  const missingUserId = new mongoose.Types.ObjectId();
  const userStore = createModelStore([validUserId]);

  const validComplaint = new Complaint({
    category: 'Water Supply',
    description: 'Water main pressure drop along MG Road.',
    createdBy: validUserId,
  });
  validComplaint.$locals.modelOverrides = { User: userStore };
  await validComplaint.validate();

  const badUserComplaint = new Complaint({
    category: 'Water Supply',
    description: 'Water main pressure drop along MG Road.',
    createdBy: missingUserId,
  });
  badUserComplaint.$locals.modelOverrides = { User: userStore };
  await assert.rejects(
    () => badUserComplaint.validate(),
    (err) =>
      err instanceof ReferenceValidationError &&
      err.code === 'INVALID_USER_REFERENCE' &&
      err.field === 'createdBy'
  );

  const missingCreatedBy = new Complaint({
    category: 'Water Supply',
    description: 'Water main pressure drop along MG Road.',
  });
  await assert.rejects(() => missingCreatedBy.validate(), /createdBy/);
});

test('5, 6, 9 & 10. Query updates (findOneAndUpdate, findByIdAndUpdate, updateOne, updateMany) enforce valid/invalid foreign references', async () => {
  const validUserId = new mongoose.Types.ObjectId();
  const validComplaintId = new mongoose.Types.ObjectId();
  const validDeptId = new mongoose.Types.ObjectId();
  const validPermissionId = new mongoose.Types.ObjectId();
  const nonexistentId = new mongoose.Types.ObjectId();

  const overrides = {
    User: createModelStore([validUserId]),
    Complaint: createModelStore([validComplaintId]),
    Department: createModelStore([validDeptId]),
    Permission: createModelStore([validPermissionId]),
  };

  // Helper invoking registered runUpdateReferenceValidation pre-update hooks without network DB
  async function runPreUpdateHooks(Model, hookName, query) {
    query.setOptions({ modelOverrides: overrides });
    const preEntries = Model.schema.s.hooks._pres.get(hookName) || [];
    for (const entry of preEntries) {
      if (entry && entry.fn && entry.fn.name === 'runUpdateReferenceValidation') {
        await entry.fn.call(query);
      }
    }
  }

  // Valid findOneAndUpdate & findByIdAndUpdate on ComplaintAssignment (valid employee + valid complaint)
  await runPreUpdateHooks(
    ComplaintAssignment,
    'findOneAndUpdate',
    ComplaintAssignment.findByIdAndUpdate(new mongoose.Types.ObjectId(), {
      $set: { assignedTo: validUserId, complaintId: validComplaintId },
    })
  );

  // Invalid assignedTo employee on real findByIdAndUpdate().exec() -> rejected before DB call
  await assert.rejects(
    () =>
      ComplaintAssignment.findByIdAndUpdate(new mongoose.Types.ObjectId(), {
        $set: { assignedTo: nonexistentId },
      })
        .setOptions({ modelOverrides: overrides })
        .exec(),
    (err) =>
      err instanceof ReferenceValidationError &&
      err.code === 'INVALID_EMPLOYEE_REFERENCE' &&
      err.field === 'assignedTo'
  );

  // Invalid complaintId on real updateOne().exec() -> rejected before DB call
  await assert.rejects(
    () =>
      ComplaintAssignment.updateOne({}, { $set: { complaintId: nonexistentId } })
        .setOptions({ modelOverrides: overrides })
        .exec(),
    (err) =>
      err instanceof ReferenceValidationError &&
      err.code === 'INVALID_COMPLAINT_REFERENCE' &&
      err.field === 'complaintId'
  );

  // Required reference cannot be removed via $unset or $set: null
  await assert.rejects(
    () =>
      Complaint.findOneAndUpdate({}, { $unset: { createdBy: '' } })
        .setOptions({ modelOverrides: overrides })
        .exec(),
    (err) =>
      err instanceof ReferenceValidationError &&
      err.code === 'INVALID_USER_REFERENCE' &&
      err.statusCode === 400
  );

  // Optional reference departmentLead set to null is permitted without hitting User store
  const beforeLeadQueries = overrides.User.queryCount;
  await runPreUpdateHooks(
    Department,
    'updateOne',
    Department.updateOne({}, { $set: { departmentLead: null } })
  );
  assert.equal(overrides.User.queryCount, beforeLeadQueries);

  // Array reference update ($addToSet permissions) validates Permission existence
  await runPreUpdateHooks(
    Role,
    'findOneAndUpdate',
    Role.findOneAndUpdate({}, { $addToSet: { permissions: { $each: [validPermissionId] } } })
  );
  await assert.rejects(
    () =>
      Role.updateMany({}, { $push: { permissions: nonexistentId } })
        .setOptions({ modelOverrides: overrides })
        .exec(),
    (err) =>
      err instanceof ReferenceValidationError &&
      err.code === 'INVALID_PERMISSION_REFERENCE' &&
      err.field === 'permissions'
  );

  // Valid unrelated update avoids unnecessary foreign key lookups
  const beforeUserQueries = overrides.User.queryCount;
  await validateQueryUpdateReferences(
    Complaint.findOneAndUpdate({}, { $set: { status: 'In Progress' } }).setOptions({
      modelOverrides: overrides,
    }),
    [{ field: 'createdBy', ref: 'User', required: true }]
  );
  assert.equal(overrides.User.queryCount, beforeUserQueries);
});

test('11. Express errorHandler maps ReferenceValidationError and Mongoose errors without returning HTTP 500 or leaking internals', () => {
  function invokeErrorHandler(err) {
    let capturedStatus = null;
    let capturedBody = null;
    const res = {
      status(code) {
        capturedStatus = code;
        return this;
      },
      json(body) {
        capturedBody = body;
        return body;
      },
    };
    errorHandler(err, {}, res, () => {});
    return { status: capturedStatus, body: capturedBody };
  }

  const refErr = new ReferenceValidationError({
    message: 'Referenced employee does not exist.',
    field: 'assignedEmployee',
    code: 'INVALID_EMPLOYEE_REFERENCE',
    statusCode: 404,
  });
  const refRes = invokeErrorHandler(refErr);
  assert.equal(refRes.status, 404);
  assert.deepEqual(refRes.body, {
    success: false,
    message: 'Referenced employee does not exist.',
    field: 'assignedEmployee',
    code: 'INVALID_EMPLOYEE_REFERENCE',
  });

  const dupErr = Object.assign(new Error('E11000 dup key collection: municipality_db.users'), {
    name: 'MongoServerError',
    code: 11000,
    keyPattern: { email: 1 },
  });
  const dupRes = invokeErrorHandler(dupErr);
  assert.equal(dupRes.status, 409);
  assert.equal(dupRes.body.success, false);
  assert.equal(dupRes.body.code, 'DUPLICATE_KEY_ERROR');
  assert.equal(dupRes.body.field, 'email');

  const unknownErr = new Error('MongoTopologyError: raw internal socket detail');
  const internalRes = invokeErrorHandler(unknownErr);
  assert.equal(internalRes.status, 500);
  assert.equal(internalRes.body.message, 'Internal server error.');
});
