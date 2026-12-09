'use strict';

/**
 * @file backend/seed/initDatabase.js
 * @description Idempotent RBAC & database initialization sequence for SmartCity.
 *
 * Initialization order:
 *  1. Connect to MongoDB (if not already connected).
 *  2. Seed standard roles (TASK-DB-002).
 *  3. Seed baseline permissions (TASK-DB-003).
 *  4. Safely migrate any legacy TASK-DB-002 string permissions on existing roles.
 *  5. Map baseline Permission ObjectIds onto standard roles.
 *
 * Guards against repeated concurrent execution within the same application lifecycle.
 */

const path = require('path');
const dotenv = require('dotenv');
const mongoose = require('mongoose');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const { seedRoles } = require('./seedRoles');
const { seedPermissions, mapPermissionsToRoles } = require('./seedPermissions');
const { migrateRolePermissions } = require('./migrateRolePermissions');
const { seedDepartments } = require('./departmentSeeder');

let activeInitPromise = null;
let initializedOnce = false;

/**
 * Runs the ordered database RBAC initialization workflow.
 *
 * @param {Object} [options]
 * @param {string} [options.uri] - MongoDB connection URI
 * @param {boolean} [options.existingConnection] - Reuse existing connection
 * @param {boolean} [options.force] - Force re-running even if already initialized in this process
 * @param {boolean} [options.disconnectAfter] - Disconnect when finished (default false unless CLI)
 * @param {Object} [options.runners] - Optional runner overrides for testing
 * @returns {Promise<Object>}
 */
async function initializeDatabase(options = {}) {
  if (initializedOnce && !options.force) {
    return { skipped: true, reason: 'Database RBAC already initialized in this process.' };
  }

  if (activeInitPromise && !options.force) {
    return activeInitPromise;
  }

  const run = async () => {
    const uri = options.uri || process.env.MONGODB_URI;
    if (!uri && !options.existingConnection) {
      throw new Error('MONGODB_URI environment variable is not set.');
    }

    const runSeedRoles = (options.runners && options.runners.seedRoles) || seedRoles;
    const runSeedPermissions = (options.runners && options.runners.seedPermissions) || seedPermissions;
    const runMigrateRoles =
      (options.runners && options.runners.migrateRolePermissions) || migrateRolePermissions;
    const runMapPermissions =
      (options.runners && options.runners.mapPermissionsToRoles) || mapPermissionsToRoles;
    const runSeedDepartments =
      (options.runners && options.runners.seedDepartments) || seedDepartments;

    let connectedHere = false;
    if (!options.existingConnection && mongoose.connection.readyState !== 1) {
      await mongoose.connect(uri);
      connectedHere = true;
      console.log('Connected to MongoDB database for initialization.');
    }

    try {
      const rolesSummary = await runSeedRoles({ existingConnection: true });
      const permissionsSummary = await runSeedPermissions({ existingConnection: true });
      const migrationSummary = await runMigrateRoles();
      const mappingSummary = await runMapPermissions();
      const departmentsSummary = await runSeedDepartments({ existingConnection: true });

      initializedOnce = true;
      return {
        skipped: false,
        rolesSummary,
        permissionsSummary,
        migrationSummary,
        mappingSummary,
        departmentsSummary,
      };
    } finally {
      if ((connectedHere || options.disconnectAfter) && mongoose.connection.readyState === 1) {
        await mongoose.disconnect();
        console.log('Disconnected from MongoDB database.');
      }
    }
  };

  activeInitPromise = run().finally(() => {
    activeInitPromise = null;
  });

  return activeInitPromise;
}

/**
 * Resets the in-memory initialization guard (primarily for isolated test suites).
 */
function resetInitializationState() {
  initializedOnce = false;
  activeInitPromise = null;
}

if (require.main === module) {
  initializeDatabase({ force: true, disconnectAfter: true })
    .then(() => {
      console.log('SmartCity database RBAC initialization completed successfully.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Database initialization failed:', err.message);
      process.exit(1);
    });
}

module.exports = {
  initializeDatabase,
  resetInitializationState,
};

