'use strict';

/**
 * @file backend/tests/permission.test.js
 * @description Comprehensive automated test suite for TASK-DB-003:
 * Permissions Collection Schema, Definition, Mapping, Seeding, Migration, and Authorization Middleware.
 *
 * Covers all 17 test requirements in Section 11 using isolated in-memory mocks
 * (non-destructive; never modifies production data).
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Permission = require('../models/Permission');
const Role = require('../models/Role');
const User = require('../models/User');
const { MODULES, PERMISSIONS, BASELINE_PERMISSIONS } = require('../config/permissions');
const { ROLE_PERMISSION_MAPPINGS } = require('../config/rolePermissions');
const { ROUTE_PERMISSIONS, getRequiredPermission } = require('../config/routePermissions');
const { ROLE_CODES } = require('../models/roles.constants');
const { seedPermissions, mapPermissionsToRoles } = require('../seed/seedPermissions');
const { migrateRolePermissions } = require('../seed/migrateRolePermissions');
const { initializeDatabase, resetInitializationState } = require('../seed/initDatabase');
const authorizePermission = require('../middleware/authorizePermission');

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

describe('TASK-DB-003: Permissions Schema, Mapping, Seeding & RBAC Middleware Suite', () => {
  // ── 1. Successfully create a Permission document ───────────────────────────
  it('1. Successfully creates and validates a Permission document with timestamps and defaults', async () => {
    const perm = new Permission({
      permissionName: '  COMPLAINTS.READ  ',
      description: 'Read municipal complaints',
      resource: 'Complaints',
      resourcePath: '/api/complaints',
      module: MODULES.COMPLAINT_MANAGEMENT,
      actions: { read: true },
    });

    await assert.doesNotReject(async () => {
      await perm.validate();
    });

    assert.equal(perm.permissionName, 'complaints.read');
    assert.equal(perm.resource, 'complaints');
    assert.equal(perm.resourcePath, '/api/complaints');
    assert.equal(perm.module, MODULES.COMPLAINT_MANAGEMENT);
    assert.equal(perm.actions.create, false);
    assert.equal(perm.actions.read, true);
    assert.equal(perm.actions.update, false);
    assert.equal(perm.actions.delete, false);
    assert.equal(perm.isActive, true);
    assert.equal(Permission.schema.options.timestamps, true);
    assert.equal(Permission.schema.options.collection, 'permissions');
  });

  // ── 2. Create multiple permissions for different modules ───────────────────
  it('2. Validates all baseline permissions across all 8 project modules with unique names', async () => {
    assert.ok(BASELINE_PERMISSIONS.length >= 30, 'Baseline permissions should cover all 8 modules');

    const seenNames = new Set();
    const seenModules = new Set();

    for (const def of BASELINE_PERMISSIONS) {
      const doc = new Permission(def);
      await assert.doesNotReject(async () => {
        await doc.validate();
      }, `Baseline permission "${def.permissionName}" must validate cleanly`);

      assert.equal(seenNames.has(doc.permissionName), false, `Duplicate baseline permission: ${doc.permissionName}`);
      seenNames.add(doc.permissionName);
      seenModules.add(doc.module);
    }

    for (const modName of Object.values(MODULES)) {
      assert.ok(seenModules.has(modName), `Module "${modName}" must have at least one baseline permission`);
    }
  });

  // ── 3. Attempt to create a duplicate permission ────────────────────────────
  it('3. Enforces unique index on permissionName without duplicate index definitions and handles E11000', () => {
    assert.equal(
      Permission.schema.path('permissionName').options.unique,
      true,
      'permissionName must define unique: true'
    );

    const indexes = Permission.schema.indexes();
    const permNameIndexes = indexes.filter(([def]) => def.permissionName !== undefined);
    assert.ok(permNameIndexes.length <= 1, 'Avoid duplicate permissionName indexes');

    let handledError = null;
    const dupErr = new Error('E11000 duplicate key error collection: municipality_db.permissions index: permissionName_1');
    dupErr.name = 'MongoServerError';
    dupErr.code = 11000;
    dupErr.keyPattern = { permissionName: 1 };

    const postHooks = Permission.schema.s.hooks._posts.get('save') || [];
    const errorHandler = postHooks.find((h) => h.fn && h.fn.length >= 3);
    assert.ok(errorHandler, 'Duplicate key error middleware must be registered on save');

    errorHandler.fn(dupErr, null, (err) => {
      handledError = err;
    });
    assert.ok(handledError);
    assert.match(handledError.message, /A permission with that permissionName already exists\./);
  });

  // ── 4. Attempt to create a permission with missing required fields ─────────
  it('4. Rejects permissions missing required fields or invalid identifiers/paths', async () => {
    const emptyPerm = new Permission({});
    await assert.rejects(
      async () => {
        await emptyPerm.validate();
      },
      (err) => {
        assert.ok(err.errors.permissionName, 'permissionName is required');
        assert.ok(err.errors.resource, 'resource is required');
        assert.ok(err.errors.resourcePath, 'resourcePath is required');
        assert.ok(err.errors.module, 'module is required');
        return true;
      }
    );

    const badIdentifier = new Permission({
      permissionName: 'invalid identifier without dot',
      resource: 'complaints',
      resourcePath: 'no-leading-slash',
      module: MODULES.COMPLAINT_MANAGEMENT,
    });
    await assert.rejects(
      async () => {
        await badIdentifier.validate();
      },
      (err) => {
        assert.ok(err.errors.permissionName, 'Invalid permissionName format must be rejected');
        assert.ok(err.errors.resourcePath, 'resourcePath without leading "/" must be rejected');
        return true;
      }
    );
  });

  // ── 5. Attempt to create a permission with invalid CRUD values ─────────────
  it('5. Rejects invalid CRUD action values and arbitrary action keys', async () => {
    const nonBooleanCrud = new Permission({
      permissionName: 'complaints.read',
      resource: 'complaints',
      resourcePath: '/api/complaints',
      module: MODULES.COMPLAINT_MANAGEMENT,
      actions: { read: 'yes' },
    });
    await assert.rejects(
      async () => {
        await nonBooleanCrud.validate();
      },
      (err) => {
        assert.ok(err.errors.actions, 'Non-boolean CRUD value must fail validation');
        assert.match(err.errors.actions.message, /Invalid CRUD value/);
        return true;
      }
    );

    const arbitraryActionKey = new Permission({
      permissionName: 'complaints.execute',
      resource: 'complaints',
      resourcePath: '/api/complaints',
      module: MODULES.COMPLAINT_MANAGEMENT,
      actions: { execute: true },
    });
    await assert.rejects(
      async () => {
        await arbitraryActionKey.validate();
      },
      (err) => {
        assert.ok(err.errors.actions, 'Arbitrary action keys must fail validation');
        assert.match(err.errors.actions.message, /Unsupported action key/);
        return true;
      }
    );

    const nonObjectActions = new Permission({
      permissionName: 'complaints.read',
      resource: 'complaints',
      resourcePath: '/api/complaints',
      module: MODULES.COMPLAINT_MANAGEMENT,
      actions: 'read',
    });
    await assert.rejects(
      async () => {
        await nonObjectActions.validate();
      },
      (err) => {
        assert.ok(err.errors.actions, 'Non-object actions payload must fail validation');
        return true;
      }
    );
  });

  // ── 6 & 7. Run permission seeding multiple times without duplicates ────────
  it('6 & 7. seedPermissions uses upsert and creates zero duplicates across repeated runs while preserving custom records', async () => {
    const customPermId = new mongoose.Types.ObjectId();
    const store = new Map([
      [
        'custom.report_export',
        {
          _id: customPermId,
          permissionName: 'custom.report_export',
          description: 'Custom municipality permission',
          resource: 'custom',
          resourcePath: '/api/custom/export',
          module: 'Custom',
          actions: { read: true, create: false, update: false, delete: false },
          isActive: true,
        },
      ],
    ]);

    const mockPermissionModel = {
      async findOneAndUpdate(filter, update) {
        const key = filter.permissionName;
        const existing = store.get(key);
        if (existing) {
          if (update.$set) {
            Object.assign(existing, update.$set);
          }
          return {
            value: existing,
            lastErrorObject: { updatedExisting: true },
          };
        }

        const created = {
          _id: new mongoose.Types.ObjectId(),
          ...(update.$setOnInsert || {}),
          ...(update.$set || {}),
        };
        store.set(key, created);
        return {
          value: created,
          lastErrorObject: { updatedExisting: false },
        };
      },
    };

    const run1 = await seedPermissions({
      existingConnection: true,
      permissionModel: mockPermissionModel,
    });
    assert.equal(run1.created, BASELINE_PERMISSIONS.length);
    assert.equal(run1.existing, 0);
    assert.equal(store.size, BASELINE_PERMISSIONS.length + 1);

    // Run 2 must be idempotent
    const run2 = await seedPermissions({
      existingConnection: true,
      permissionModel: mockPermissionModel,
    });
    assert.equal(run2.created, 0, 'Repeated run must create 0 duplicates');
    assert.equal(run2.existing, BASELINE_PERMISSIONS.length);
    assert.equal(store.size, BASELINE_PERMISSIONS.length + 1);
    assert.ok(store.has('custom.report_export'), 'Custom permissions must not be deleted');
  });

  // ── 8, 9, 10. Role-to-permission boundaries for Citizen, Staff, Admin ──────
  it('8, 9 & 10. Verifies strict role-permission boundaries for Citizen, Staff, and Admin', () => {
    const citizenPerms = ROLE_PERMISSION_MAPPINGS[ROLE_CODES.CITIZEN];
    const staffPerms = ROLE_PERMISSION_MAPPINGS[ROLE_CODES.STAFF];
    const adminPerms = ROLE_PERMISSION_MAPPINGS[ROLE_CODES.ADMIN];

    // 8. Citizen only gets citizen-related permissions
    assert.ok(citizenPerms.includes(PERMISSIONS.CITIZEN_SERVICES_READ));
    assert.ok(citizenPerms.includes(PERMISSIONS.COMPLAINTS_CREATE));
    assert.ok(citizenPerms.includes(PERMISSIONS.COMPLAINTS_READ));
    assert.ok(citizenPerms.includes(PERMISSIONS.COMPLAINTS_TRACK));
    assert.ok(citizenPerms.includes(PERMISSIONS.FEEDBACK_CREATE));
    assert.ok(citizenPerms.includes(PERMISSIONS.FILE_TRACKING_TRACK));

    assert.equal(citizenPerms.includes(PERMISSIONS.COMPLAINTS_ASSIGN), false);
    assert.equal(citizenPerms.includes(PERMISSIONS.COMPLAINTS_DELETE), false);
    assert.equal(citizenPerms.includes(PERMISSIONS.STAFF_READ), false);
    assert.equal(citizenPerms.includes(PERMISSIONS.ATTENDANCE_MARK), false);
    assert.equal(citizenPerms.includes(PERMISSIONS.USERS_MANAGE), false);
    assert.equal(citizenPerms.includes(PERMISSIONS.ROLES_MANAGE), false);
    assert.equal(citizenPerms.includes(PERMISSIONS.ADMIN_DASHBOARD_READ), false);

    // 9. Staff gets operational permissions only
    assert.ok(staffPerms.includes(PERMISSIONS.COMPLAINTS_READ));
    assert.ok(staffPerms.includes(PERMISSIONS.COMPLAINTS_UPDATE));
    assert.ok(staffPerms.includes(PERMISSIONS.FILE_TRACKING_READ));
    assert.ok(staffPerms.includes(PERMISSIONS.FILE_TRACKING_UPDATE));
    assert.ok(staffPerms.includes(PERMISSIONS.ATTENDANCE_MARK));
    assert.ok(staffPerms.includes(PERMISSIONS.ATTENDANCE_READ_OWN));

    assert.equal(staffPerms.includes(PERMISSIONS.USERS_MANAGE), false);
    assert.equal(staffPerms.includes(PERMISSIONS.ROLES_MANAGE), false);
    assert.equal(staffPerms.includes(PERMISSIONS.PERMISSIONS_MANAGE), false);
    assert.equal(staffPerms.includes(PERMISSIONS.ADMIN_DASHBOARD_READ), false);
    assert.equal(staffPerms.includes(PERMISSIONS.SYSTEM_SETTINGS_MANAGE), false);

    // 10. Admin gets administrative permissions across modules
    assert.ok(adminPerms.includes(PERMISSIONS.USERS_MANAGE));
    assert.ok(adminPerms.includes(PERMISSIONS.ROLES_MANAGE));
    assert.ok(adminPerms.includes(PERMISSIONS.PERMISSIONS_MANAGE));
    assert.ok(adminPerms.includes(PERMISSIONS.STAFF_MANAGE));
    assert.ok(adminPerms.includes(PERMISSIONS.ATTENDANCE_MANAGE));
    assert.ok(adminPerms.includes(PERMISSIONS.ADMIN_DASHBOARD_READ));
    assert.ok(adminPerms.includes(PERMISSIONS.ADMIN_DASHBOARD_STATS));
    assert.ok(adminPerms.includes(PERMISSIONS.SYSTEM_SETTINGS_MANAGE));
  });

  // ── 11. Verify role-permission reference integrity & mapping ───────────────
  it('11. Validates role-permission ObjectId references and maps baseline permissions cleanly', async () => {
    const permDocs = BASELINE_PERMISSIONS.map((def) => ({
      _id: new mongoose.Types.ObjectId(),
      ...def,
    }));
    const missingPermId = new mongoose.Types.ObjectId();
    const inactivePermId = new mongoose.Types.ObjectId();

    const mockPermissionModel = {
      find(query) {
        const list = [...permDocs, { _id: inactivePermId, permissionName: 'old.perm', isActive: false }];
        const filtered = query && query.isActive === true
          ? list.filter((d) => d.isActive === true)
          : query && query._id && query._id.$in
            ? list.filter((d) => query._id.$in.some((id) => id.toString() === d._id.toString()))
            : list;
        return {
          lean: async () => filtered,
        };
      },
    };

    // Valid references pass
    const validCheck = await Role.validatePermissionReferences(
      [permDocs[0]._id, permDocs[1]._id],
      mockPermissionModel
    );
    assert.equal(validCheck.valid, true);
    assert.equal(validCheck.validIds.length, 2);

    // Nonexistent and inactive references are caught
    const invalidCheck = await Role.validatePermissionReferences(
      [permDocs[0]._id, missingPermId, inactivePermId],
      mockPermissionModel
    );
    assert.equal(invalidCheck.valid, false);
    assert.deepEqual(invalidCheck.missingIds, [missingPermId.toString()]);
    assert.deepEqual(invalidCheck.inactiveIds, [inactivePermId.toString()]);

    // Map permissions to in-memory Role documents
    const customPermId = new mongoose.Types.ObjectId();
    const roleDocs = Object.keys(ROLE_PERMISSION_MAPPINGS).map((code) => ({
      _id: new mongoose.Types.ObjectId(),
      name: code,
      code,
      isActive: true,
      permissions: code === ROLE_CODES.CITIZEN ? [customPermId] : [],
      savedCount: 0,
      async save() {
        this.savedCount += 1;
        return this;
      },
    }));

    const mockRoleModel = {
      validatePermissionReferences: Role.validatePermissionReferences,
      async findOne({ code }) {
        return roleDocs.find((r) => r.code === code) || null;
      },
    };

    const mapRun1 = await mapPermissionsToRoles({
      roleModel: mockRoleModel,
      permissionModel: mockPermissionModel,
    });
    assert.equal(mapRun1.rolesUpdated, Object.keys(ROLE_PERMISSION_MAPPINGS).length);

    // Citizen preserved its custom permission while gaining baseline citizen permissions
    const citizenRole = roleDocs.find((r) => r.code === ROLE_CODES.CITIZEN);
    assert.ok(citizenRole.permissions.some((id) => id.toString() === customPermId.toString()));
    assert.equal(
      citizenRole.permissions.length,
      ROLE_PERMISSION_MAPPINGS[ROLE_CODES.CITIZEN].length + 1
    );

    // Second mapping run is idempotent (0 updates)
    const mapRun2 = await mapPermissionsToRoles({
      roleModel: mockRoleModel,
      permissionModel: mockPermissionModel,
    });
    assert.equal(mapRun2.rolesUpdated, 0);
    assert.equal(mapRun2.rolesSkipped, Object.keys(ROLE_PERMISSION_MAPPINGS).length);
  });

  // ── 12-16. Route Permission Authorization Middleware Tests ─────────────────
  describe('12-16. authorizePermission Middleware Verification', () => {
    const activeComplaintRead = {
      _id: new mongoose.Types.ObjectId(),
      permissionName: PERMISSIONS.COMPLAINTS_READ,
      actions: { create: false, read: true, update: false, delete: false },
      isActive: true,
    };

    const inactivePermission = {
      _id: new mongoose.Types.ObjectId(),
      permissionName: PERMISSIONS.COMPLAINTS_DELETE,
      actions: { create: false, read: false, update: false, delete: true },
      isActive: false,
    };

    it('12. Allows access when authenticated user has active role and active required permission', async () => {
      const middleware = authorizePermission(PERMISSIONS.COMPLAINTS_READ, { action: 'read' });
      const req = {
        method: 'GET',
        path: '/api/complaints',
        user: {
          _id: new mongoose.Types.ObjectId(),
          isActive: true,
          role: {
            _id: new mongoose.Types.ObjectId(),
            code: ROLE_CODES.CITIZEN,
            isActive: true,
            permissions: [activeComplaintRead],
          },
        },
      };
      const res = createMockRes();
      let nextCalled = false;

      await middleware(req, res, (err) => {
        assert.equal(err, undefined);
        nextCalled = true;
      });

      assert.equal(nextCalled, true);
      assert.equal(req.authorizedPermission.permissionName, PERMISSIONS.COMPLAINTS_READ);
    });

    it('12b. Resolves required permission automatically from centralized routePermissions map', async () => {
      assert.equal(getRequiredPermission('GET', '/api/complaints'), PERMISSIONS.COMPLAINTS_READ);
      assert.equal(getRequiredPermission('POST', '/api/complaints'), PERMISSIONS.COMPLAINTS_CREATE);
      assert.equal(getRequiredPermission('PUT', '/api/complaints/64f123abc'), PERMISSIONS.COMPLAINTS_UPDATE);
      assert.equal(getRequiredPermission('POST', '/api/attendance/mark'), PERMISSIONS.ATTENDANCE_MARK);
      assert.equal(getRequiredPermission('GET', '/api/roles'), PERMISSIONS.ROLES_READ);
      assert.equal(getRequiredPermission('GET', '/api/permissions'), PERMISSIONS.PERMISSIONS_READ);
      assert.ok(ROUTE_PERMISSIONS.length > 20);

      const autoMiddleware = authorizePermission();
      const req = {
        method: 'GET',
        originalUrl: '/api/complaints?status=open',
        user: {
          _id: new mongoose.Types.ObjectId(),
          role: {
            _id: new mongoose.Types.ObjectId(),
            isActive: true,
            permissions: [activeComplaintRead],
          },
        },
      };
      const res = createMockRes();
      let nextCalled = false;

      await autoMiddleware(req, res, () => {
        nextCalled = true;
      });
      assert.equal(nextCalled, true);
    });

    it('13. Returns 401 Unauthorized when request is unauthenticated', async () => {
      const middleware = authorizePermission(PERMISSIONS.COMPLAINTS_READ);
      const req = { method: 'GET', path: '/api/complaints' };
      const res = createMockRes();
      let nextCalled = false;

      await middleware(req, res, () => {
        nextCalled = true;
      });

      assert.equal(nextCalled, false);
      assert.equal(res.statusCode, 401);
      assert.equal(res.body.error, 'Unauthorized');
    });

    it('14. Returns 403 Forbidden when user lacks required permission and ignores client-supplied role/permissions', async () => {
      const middleware = authorizePermission(PERMISSIONS.USERS_MANAGE);
      const req = {
        method: 'PATCH',
        path: '/api/users/123/status',
        headers: { 'x-role': 'Admin', 'x-permissions': 'users.manage' },
        body: { role: 'SUPER_ADMIN', permissions: ['users.manage'] },
        user: {
          _id: new mongoose.Types.ObjectId(),
          role: {
            _id: new mongoose.Types.ObjectId(),
            code: ROLE_CODES.CITIZEN,
            isActive: true,
            permissions: [activeComplaintRead],
          },
        },
      };
      const res = createMockRes();
      let nextCalled = false;

      await middleware(req, res, () => {
        nextCalled = true;
      });

      assert.equal(nextCalled, false);
      assert.equal(res.statusCode, 403);
      assert.equal(res.body.error, 'Forbidden');
    });

    it('15. Returns 403 Forbidden when assigned role is inactive', async () => {
      const middleware = authorizePermission(PERMISSIONS.COMPLAINTS_READ);
      const req = {
        method: 'GET',
        path: '/api/complaints',
        user: {
          _id: new mongoose.Types.ObjectId(),
          role: {
            _id: new mongoose.Types.ObjectId(),
            code: ROLE_CODES.CITIZEN,
            isActive: false,
            permissions: [activeComplaintRead],
          },
        },
      };
      const res = createMockRes();
      let nextCalled = false;

      await middleware(req, res, () => {
        nextCalled = true;
      });

      assert.equal(nextCalled, false);
      assert.equal(res.statusCode, 403);
      assert.match(res.body.message, /assigned role is inactive/i);
    });

    it('16. Returns 403 Forbidden when matched permission is inactive', async () => {
      const middleware = authorizePermission(PERMISSIONS.COMPLAINTS_DELETE);
      const req = {
        method: 'DELETE',
        path: '/api/complaints/123',
        user: {
          _id: new mongoose.Types.ObjectId(),
          role: {
            _id: new mongoose.Types.ObjectId(),
            code: ROLE_CODES.ADMIN,
            isActive: true,
            permissions: [inactivePermission],
          },
        },
      };
      const res = createMockRes();
      let nextCalled = false;

      await middleware(req, res, () => {
        nextCalled = true;
      });

      assert.equal(nextCalled, false);
      assert.equal(res.statusCode, 403);
      assert.match(res.body.message, /currently inactive/i);
    });

    it('16b. Fetches and populates Role from DB when req.user.role is an unpopulated ObjectId', async () => {
      const roleId = new mongoose.Types.ObjectId();
      const mockRoleModel = {
        findById(id) {
          assert.equal(id.toString(), roleId.toString());
          return {
            populate(field) {
              assert.equal(field, 'permissions');
              return {
                lean: async () => ({
                  _id: roleId,
                  code: ROLE_CODES.STAFF,
                  isActive: true,
                  permissions: [activeComplaintRead],
                }),
              };
            },
          };
        },
      };

      const middleware = authorizePermission(PERMISSIONS.COMPLAINTS_READ, {
        roleModel: mockRoleModel,
      });
      const req = {
        method: 'GET',
        path: '/api/complaints',
        user: {
          _id: new mongoose.Types.ObjectId(),
          role: roleId,
        },
      };
      const res = createMockRes();
      let nextCalled = false;

      await middleware(req, res, () => {
        nextCalled = true;
      });

      assert.equal(nextCalled, true);
    });
  });

  // ── 17. Compatibility, Safe Migration & Ordered Initialization ─────────────
  describe('17. Migration, Initialization & User/Role Compatibility', () => {
    it('17a. Safely migrates legacy TASK-DB-002 string permissions to Permission ObjectIds without data loss', async () => {
      const complaintsCreateId = new mongoose.Types.ObjectId();
      const complaintsReadId = new mongoose.Types.ObjectId();
      const roleId = new mongoose.Types.ObjectId();

      const rawRoleStore = [
        {
          _id: roleId,
          name: 'Citizen',
          code: 'CITIZEN',
          permissions: ['complaints:create', 'complaints:read:own', 'unmapped.custom_perm'],
        },
      ];

      const mockRoleModel = {
        collection: {
          find() {
            return { toArray: async () => rawRoleStore };
          },
          async updateOne(filter, update) {
            const target = rawRoleStore.find((r) => r._id.toString() === filter._id.toString());
            Object.assign(target, update.$set);
          },
        },
      };

      const mockPermissionModel = {
        find() {
          return {
            lean: async () => [
              { _id: complaintsCreateId, permissionName: 'complaints.create', isActive: true },
              { _id: complaintsReadId, permissionName: 'complaints.read', isActive: true },
            ],
          };
        },
      };

      const migrationSummary = await migrateRolePermissions({
        roleModel: mockRoleModel,
        permissionModel: mockPermissionModel,
      });

      assert.equal(migrationSummary.migrated, 1);
      assert.equal(migrationSummary.preservedLegacyCount, 1);
      assert.deepEqual(
        rawRoleStore[0].permissions.map((id) => id.toString()),
        [complaintsCreateId.toString(), complaintsReadId.toString()]
      );
      assert.deepEqual(rawRoleStore[0].legacyPermissions, ['unmapped.custom_perm']);

      // Running migration again skips already-migrated documents
      const secondRun = await migrateRolePermissions({
        roleModel: mockRoleModel,
        permissionModel: mockPermissionModel,
      });
      assert.equal(secondRun.migrated, 0);
      assert.equal(secondRun.skipped, 1);
    });

    it('17b. initializeDatabase executes roles -> permissions -> migration -> mapping -> departments in order and guards repeat calls', async () => {
      resetInitializationState();
      const callOrder = [];

      const result1 = await initializeDatabase({
        existingConnection: true,
        runners: {
          seedRoles: async () => {
            callOrder.push('roles');
            return { created: 5 };
          },
          seedPermissions: async () => {
            callOrder.push('permissions');
            return { created: 36 };
          },
          migrateRolePermissions: async () => {
            callOrder.push('migrate');
            return { migrated: 0 };
          },
          mapPermissionsToRoles: async () => {
            callOrder.push('map');
            return { rolesUpdated: 5 };
          },
          seedDepartments: async () => {
            callOrder.push('departments');
            return { created: 6 };
          },
        },
      });

      assert.equal(result1.skipped, false);
      assert.deepEqual(callOrder, ['roles', 'permissions', 'migrate', 'map', 'departments']);

      const result2 = await initializeDatabase({
        existingConnection: true,
        runners: {
          seedRoles: async () => callOrder.push('roles-again'),
        },
      });
      assert.equal(result2.skipped, true);
      assert.equal(callOrder.length, 5);
      resetInitializationState();
    });

    it('17c. Verifies User, Role, and Permission models remain compatible', () => {
      assert.equal(User.schema.path('role').options.ref, 'Role');
      assert.equal(Role.schema.path('permissions').options.type[0].ref, 'Permission');
      assert.ok(mongoose.models.User);
      assert.ok(mongoose.models.Role);
      assert.ok(mongoose.models.Permission);
    });
  });
});

