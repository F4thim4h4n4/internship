'use strict';

/**
 * @file backend/seed/migrateRolePermissions.js
 * @description Safe, non-destructive migration utility converting legacy TASK-DB-002
 * string permissions on `roles` documents to TASK-DB-003 Permission ObjectId references.
 *
 * Guarantees:
 *  - Reads raw `roles` documents so Mongoose ObjectId casting does not reject legacy strings.
 *  - Preserves existing valid Permission ObjectIds.
 *  - Translates known legacy strings via LEGACY_PERMISSION_BRIDGE (and exact permissionName matches).
 *  - Archives any unrecognized custom string permissions in `legacyPermissions` without data loss.
 *  - Deduplicates all resulting Permission ObjectId references.
 *  - Idempotent: skips roles that already store only valid ObjectId references.
 */

const mongoose = require('mongoose');
const Role = require('../models/Role');
const Permission = require('../models/Permission');
const { LEGACY_PERMISSION_BRIDGE } = require('../config/rolePermissions');

/**
 * Migrates legacy string permissions in `roles` to Permission ObjectId references.
 * @param {Object} [options]
 * @param {mongoose.Model} [options.roleModel] - Optional Role model override
 * @param {mongoose.Model} [options.permissionModel] - Optional Permission model override
 * @returns {Promise<{ inspected: number, migrated: number, skipped: number, preservedLegacyCount: number }>}
 */
async function migrateRolePermissions(options = {}) {
  const RoleModel = options.roleModel || Role;
  const PermissionModel = options.permissionModel || Permission;

  const permissionDocs = await PermissionModel.find({ isActive: true }).lean();
  const permissionIdByName = new Map(
    permissionDocs.map((doc) => [doc.permissionName.toLowerCase(), doc._id])
  );

  const rawRoles = await RoleModel.collection.find({}).toArray();

  const summary = {
    inspected: rawRoles.length,
    migrated: 0,
    skipped: 0,
    preservedLegacyCount: 0,
  };

  for (const roleDoc of rawRoles) {
    const rawPerms = Array.isArray(roleDoc.permissions) ? roleDoc.permissions : [];
    const hasLegacyStrings = rawPerms.some((item) => typeof item === 'string');

    if (!hasLegacyStrings) {
      summary.skipped += 1;
      continue;
    }

    const migratedIdMap = new Map();
    const unmappedLegacyStrings = Array.isArray(roleDoc.legacyPermissions)
      ? [...roleDoc.legacyPermissions]
      : [];

    for (const item of rawPerms) {
      if (item && typeof item === 'object' && mongoose.Types.ObjectId.isValid(item)) {
        migratedIdMap.set(item.toString(), item);
        continue;
      }

      if (typeof item === 'string') {
        const trimmed = item.trim();
        if (!trimmed) {
          continue;
        }

        const mappedNames = LEGACY_PERMISSION_BRIDGE[trimmed] || [trimmed.toLowerCase()];
        let resolvedAny = false;

        for (const permName of mappedNames) {
          const permId = permissionIdByName.get(permName);
          if (permId) {
            migratedIdMap.set(permId.toString(), permId);
            resolvedAny = true;
          }
        }

        if (!resolvedAny && !unmappedLegacyStrings.includes(trimmed)) {
          unmappedLegacyStrings.push(trimmed);
          summary.preservedLegacyCount += 1;
        }
      }
    }

    const updatePayload = {
      permissions: Array.from(migratedIdMap.values()),
      updatedAt: new Date(),
    };

    if (unmappedLegacyStrings.length > 0) {
      updatePayload.legacyPermissions = unmappedLegacyStrings;
    }

    await RoleModel.collection.updateOne(
      { _id: roleDoc._id },
      { $set: updatePayload }
    );

    summary.migrated += 1;
    console.log(
      `[MIGRATED] Role "${roleDoc.name}" (${roleDoc.code}): converted legacy string permissions to ${updatePayload.permissions.length} Permission reference(s).`
    );
  }

  return summary;
}

module.exports = {
  migrateRolePermissions,
};

