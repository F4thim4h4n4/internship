'use strict';

/**
 * @file backend/seed/departmentSeeder.js
 * @description Idempotent primary municipal departments seeder for SmartCity (TASK-DB-004).
 *
 * Seeds the 6 baseline municipal departments using `findOneAndUpdate` with `upsert: true`
 * keyed by `departmentCode`. Preserves existing department leads, staff assignments,
 * active status, and custom fields on repeat executions.
 *
 * Usage:
 *  node backend/seed/departmentSeeder.js
 *  npm --prefix backend run seed:departments
 */

const path = require('path');
const dotenv = require('dotenv');
const mongoose = require('mongoose');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const Department = require('../models/Department');

const PRIMARY_DEPARTMENTS = Object.freeze([
  Object.freeze({
    departmentName: 'Administration Department',
    departmentCode: 'ADMIN',
    description: 'General municipal administration and coordination.',
  }),
  Object.freeze({
    departmentName: 'Health Department',
    departmentCode: 'HEALTH',
    description: 'Public health services and health-related municipal activities.',
  }),
  Object.freeze({
    departmentName: 'Engineering Department',
    departmentCode: 'ENGINEERING',
    description: 'Municipal infrastructure, roads, buildings, and engineering works.',
  }),
  Object.freeze({
    departmentName: 'Revenue Department',
    departmentCode: 'REVENUE',
    description: 'Tax collection, revenue management, and financial administration.',
  }),
  Object.freeze({
    departmentName: 'Sanitation Department',
    departmentCode: 'SANITATION',
    description: 'Waste management, cleanliness, and sanitation services.',
  }),
  Object.freeze({
    departmentName: 'Public Works Department',
    departmentCode: 'PUBLIC_WORKS',
    description: 'Maintenance of public facilities and municipal infrastructure.',
  }),
]);

/**
 * Seeds primary municipal departments into the `departments` collection.
 *
 * @param {Object} [options]
 * @param {string} [options.uri] - Optional MongoDB URI
 * @param {boolean} [options.existingConnection] - Reuse existing DB connection
 * @param {mongoose.Model} [options.departmentModel] - Optional Department model override for testing
 * @returns {Promise<{ total: number, created: number, existing: number, departments: Array }>}
 */
async function seedDepartments(options = {}) {
  const uri = options.uri || process.env.MONGODB_URI;
  const DepartmentModel = options.departmentModel || Department;

  if (!uri && !options.existingConnection) {
    throw new Error(
      'MONGODB_URI environment variable is not set. Please configure .env before running department seeder.'
    );
  }

  const shouldClose = !options.existingConnection;
  if (shouldClose && mongoose.connection.readyState !== 1) {
    await mongoose.connect(uri);
    console.log('Connected to MongoDB database for department initialization.');
  }

  const summary = {
    total: PRIMARY_DEPARTMENTS.length,
    created: 0,
    existing: 0,
    departments: [],
  };

  try {
    console.log(`Initialising ${PRIMARY_DEPARTMENTS.length} primary municipal departments...`);

    for (const deptDef of PRIMARY_DEPARTMENTS) {
      const normalizedCode = deptDef.departmentCode.trim().toUpperCase();

      const result = await DepartmentModel.findOneAndUpdate(
        { departmentCode: normalizedCode },
        {
          $setOnInsert: {
            departmentName: deptDef.departmentName.trim(),
            departmentCode: normalizedCode,
            description: deptDef.description.trim(),
            departmentLead: null,
            staffMembers: [],
            isActive: true,
          },
        },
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
        summary.existing += 1;
        console.log(
          `[EXISTS] Department "${deptDef.departmentName}" (${normalizedCode}) already present. Preserving existing assignments.`
        );
      } else {
        summary.created += 1;
        console.log(
          `[CREATED] Department "${deptDef.departmentName}" (${normalizedCode}) initialized.`
        );
      }

      if (doc) {
        summary.departments.push(doc);
      }
    }

    console.log(
      `Department initialization complete: ${summary.created} created, ${summary.existing} existing, ${summary.total} total.`
    );
    return summary;
  } finally {
    if (shouldClose && mongoose.connection.readyState === 1) {
      await mongoose.disconnect();
      console.log('Disconnected from MongoDB database.');
    }
  }
}

if (require.main === module) {
  seedDepartments()
    .then((summary) => {
      console.log(
        `Successfully finished seeding departments (${summary.created} new, ${summary.existing} existing).`
      );
      process.exit(0);
    })
    .catch((err) => {
      console.error('Department seeder failed:', err.message);
      process.exit(1);
    });
}

module.exports = {
  seedDepartments,
  PRIMARY_DEPARTMENTS,
};

