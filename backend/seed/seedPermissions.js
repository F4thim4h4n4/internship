'use strict';

/**
 * @file backend/seed/seedPermissions.js
 * @description Idempotent baseline permission seeder and role-permission mapper for SmartCity (TASK-DB-003).
 *
 * Requirements addressed:
 *  1. Inserts all baseline permissions using `findOneAndUpdate` with `upsert: true`.
 *  2. Uses `permissionName` as the unique key.
 *  3. Idempotent: running multiple times creates zero duplicates.
 *  4. Preserves custom permissions and existing custom configurations (`$setOnInsert` by default).
 *  5. Maps baseline Permission ObjectIds onto standard roles (Citizen, Municipal Staff,
 *     Department Officer, Admin, Super Admin) without duplicating or erasing custom mappings.
 *  6. Logs insertions, existing/updated records, and errors cleanly.
 */

const path = require('path');
const dotenv = require('dotenv');
const mongoose = require('mongoose');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const Permission = require('../models/Permission');
const Role = require('../models/Role');
const { BASELINE_PERMISSIONS } = require('../config/permissions');
const { ROLE_PERMISSION_MAPPINGS } = require('../config/rolePermissions');

/**
 * Seeds baseline permissions into the `permissions` collection using `findOneAndUpdate` + `upsert: true`.
 *
 * @param {Object} [options]
 * @param {string} [options.uri] - Optional MongoDB URI
 * @param {boolean} [options.existingConnection] - Skip connecting/disconnecting if caller manages connection
 * @param {boolean} [options.forceUpdate] - Explicitly synchronize baseline fields onto existing records
 * @param {mongoose.Model} [options.permissionModel] - Optional Permission model override for testing
 * @returns {Promise<{ total: number, created: number, existing: number, updated: number, permissions: Array }>}
 */
async function seedPermissions(options = {}) {
  const uri = options.uri || process.env.MONGODB_URI;
  const PermissionModel = options.permissionModel || Permission;

  if (!uri && !options.existingConnection) {
    throw new Error(
      'MONGODB_URI environment variable is not set. Please configure .env before running permission seeder.'
    );
  }

  const shouldClose = !options.existingConnection;
  if (shouldClose && mongoose.connection.readyState !== 1) {
    await mongoose.connect(uri);
    console.log('Connected to MongoDB database for permission initialization.');
  }

  const summary = {
    total: BASELINE_PERMISSIONS.length,
    created: 0,
    existing: 0,
    updated: 0,
    permissions: [],
  };

  try {
    console.log(`Initialising ${BASELINE_PERMISSIONS.length} baseline permissions...`);

    for (const permDef of BASELINE_PERMISSIONS) {
      const normalizedName = permDef.permissionName.trim().toLowerCase();

      const updateQuery = options.forceUpdate
        ? {
            $set: {
              description: permDef.description,
              resource: permDef.resource,
              resourcePath: permDef.resourcePath,
              module: permDef.module,
              actions: { ...permDef.actions },
              isActive: permDef.isActive ?? true,
            },
            $setOnInsert: {
              permissionName: normalizedName,
            },
          }
        : {
            $setOnInsert: {
              permissionName: normalizedName,
              description: permDef.description,
              resource: permDef.resource,
              resourcePath: permDef.resourcePath,
              module: permDef.module,
              actions: { ...permDef.actions },
              isActive: permDef.isActive ?? true,
            },
          };

      const result = await PermissionModel.findOneAndUpdate(
        { permissionName: normalizedName },
        updateQuery,
        {
          upsert: true,
          returnDocument: 'after',
          includeResultMetadata: true,
          runValidators: true,
          setDefaultsOnInsert: true,
        }
      );

      const doc = result && result.value !== undefined ? result.value : result;
      const updatedExisting = Boolean(
        result && result.lastErrorObject && result.lastErrorObject.updatedExisting
      );

      if (updatedExisting) {
        if (options.forceUpdate) {
          summary.updated += 1;
          console.log(`[UPDATED] Permission "${normalizedName}" synchronized.`);
        } else {
          summary.existing += 1;
        }
      } else {
        summary.created += 1;
        console.log(`[CREATED] Permission "${normalizedName}" (${permDef.module}) inserted.`);
      }

      if (doc) {
        summary.permissions.push(doc);
      }
    }

    console.log(
      `Permission initialization complete: ${summary.created} created, ${summary.existing} existing, ${summary.updated} updated, ${summary.total} total.`
    );
    return summary;
  } finally {
    if (shouldClose && mongoose.connection.readyState === 1) {
      await mongoose.disconnect();
      console.log('Disconnected from MongoDB database.');
    }
  }
}

/**
 * Maps baseline Permission ObjectIds to standard Role documents.
 * Preserves existing custom permission ObjectIds on roles and prevents duplicates.
 *
 * @param {Object} [options]
 * @param {mongoose.Model} [options.roleModel]
 * @param {mongoose.Model} [options.permissionModel]
 * @param {boolean} [options.replaceBaseline] - Replace role permissions with exact baseline set instead of additive merge
 * @returns {Promise<{ rolesUpdated: number, rolesSkipped: number, details: Array }>}
 */
async function mapPermissionsToRoles(options = {}) {
  const RoleModel = options.roleModel || Role;
  const PermissionModel = options.permissionModel || Permission;

  const activePermissions = await PermissionModel.find({ isActive: true }).lean();
  const permissionIdByName = new Map(
    activePermissions.map((p) => [p.permissionName.toLowerCase(), p._id])
  );

  const summary = {
    rolesUpdated: 0,
    rolesSkipped: 0,
    details: [],
  };

  for (const [roleCode, permissionNames] of Object.entries(ROLE_PERMISSION_MAPPINGS)) {
    const roleDoc = await RoleModel.findOne({ code: roleCode });
    if (!roleDoc) {
      summary.rolesSkipped += 1;
      console.warn(`[SKIPPED] Role "${roleCode}" not found; run seedRoles before mapping permissions.`);
      continue;
    }

    const mappedIds = [];
    for (const permName of permissionNames) {
      const permId = permissionIdByName.get(permName.toLowerCase());
      if (!permId) {
        throw new Error(
          `Baseline permission "${permName}" missing from permissions collection. Ensure seedPermissions runs before mapPermissionsToRoles.`
        );
      }
      mappedIds.push(permId);
    }

    // Validate all references exist and are active
    const refCheck = await RoleModel.validatePermissionReferences(mappedIds, PermissionModel);
    if (!refCheck.valid) {
      throw new Error(
        `Invalid permission references for role "${roleCode}": missing=[${refCheck.missingIds.join(', ')}], inactive=[${refCheck.inactiveIds.join(', ')}]`
      );
    }

    const currentIds = Array.isArray(roleDoc.permissions)
      ? roleDoc.permissions.map((id) => id.toString())
      : [];

    let nextPermissions;
    if (options.replaceBaseline) {
      nextPermissions = refCheck.validIds;
    } else {
      // Additive merge preserving custom permissions and preventing duplicates
      const mergedMap = new Map();
      for (const existingId of roleDoc.permissions || []) {
        mergedMap.set(existingId.toString(), existingId);
      }
      for (const baselineId of refCheck.validIds) {
        mergedMap.set(baselineId.toString(), baselineId);
      }
      nextPermissions = Array.from(mergedMap.values());
    }

    const nextIdStrings = nextPermissions.map((id) => id.toString());
    const unchanged =
      currentIds.length === nextIdStrings.length &&
      currentIds.every((id, index) => id === nextIdStrings[index]);

    if (unchanged) {
      summary.rolesSkipped += 1;
      summary.details.push({ roleCode, updated: false, permissionCount: nextPermissions.length });
      continue;
    }

    roleDoc.permissions = nextPermissions;
    await roleDoc.save();
    summary.rolesUpdated += 1;
    summary.details.push({ roleCode, updated: true, permissionCount: nextPermissions.length });
    console.log(
      `[MAPPED] Role "${roleDoc.name}" (${roleCode}) mapped to ${nextPermissions.length} active Permission reference(s).`
    );
  }

  return summary;
}

if (require.main === module) {
  (async () => {
    const uri = process.env.MONGODB_URI;
    if (!uri) {
      throw new Error('MONGODB_URI environment variable is not set.');
    }

    await mongoose.connect(uri);
    console.log('Connected to MongoDB database.');
    try {
      await seedPermissions({ existingConnection: true });
      await mapPermissionsToRoles();
      console.log('Permission seeding and role mapping completed successfully.');
    } finally {
      await mongoose.disconnect();
      console.log('Disconnected from MongoDB database.');
    }
  })()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Permission seeder failed:', err.message);
      process.exit(1);
    });
}

module.exports = {
  seedPermissions,
  mapPermissionsToRoles,
};

