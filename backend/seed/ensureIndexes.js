'use strict';

/**
 * @file backend/seed/ensureIndexes.js
 * @description Controlled, non-destructive MongoDB index initialization and duplicate
 * pre-check utility for all SmartCity Mongoose models (TASK-DB-013).
 *
 * Production Safety Rules:
 *  - Set `mongoose.set('autoIndex', process.env.NODE_ENV !== 'production')` at app startup.
 *  - Run this script explicitly during deployments instead of destructive `syncIndexes()`.
 *  - Checks for duplicate values on unique fields BEFORE creating unique indexes and never
 *    deletes or modifies existing production records automatically.
 */

const path = require('node:path');
const dotenv = require('dotenv');
const mongoose = require('mongoose');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

function getSmartCityModels() {
  return [
    require('../models/User'),
    require('../models/Role'),
    require('../models/Permission'),
    require('../models/Department'),
    require('../models/Complaint'),
    require('../models/ComplaintAssignment'),
    require('../models/FileTracking'),
    require('../models/Feedback'),
    require('../models/Attendance'),
    require('../models/Notification'),
    require('../models/AuditLog'),
    require('../models/ChatbotSession'),
  ];
}

const UNIQUE_PRECHECK_RULES = Object.freeze([
  { modelName: 'User', field: 'email', normalizeLower: true },
  { modelName: 'FileTracking', field: 'trackingNumber' },
  { modelName: 'Role', field: 'name' },
  { modelName: 'Role', field: 'code' },
  { modelName: 'Permission', field: 'permissionName' },
  { modelName: 'Department', field: 'departmentCode' },
  { modelName: 'Feedback', field: 'complaintId' },
  { modelName: 'ChatbotSession', field: 'sessionId' },
]);

/**
 * Checks MongoDB collections for existing duplicate values on fields that enforce unique indexes.
 * Does NOT delete or alter any existing documents.
 *
 * @param {Array<mongoose.Model>} models
 * @returns {Promise<Array<{ modelName: string, collection: string, field: string, duplicates: Array }>>}
 */
async function checkDuplicateUniqueKeys(models = getSmartCityModels()) {
  const byName = new Map(models.map((model) => [model.modelName, model]));
  const conflicts = [];

  for (const rule of UNIQUE_PRECHECK_RULES) {
    const model = byName.get(rule.modelName);
    if (!model) {
      continue;
    }

    const groupKey = rule.normalizeLower
      ? { $toLower: { $trim: { input: `$${rule.field}` } } }
      : `$${rule.field}`;

    const pipeline = [
      { $match: { [rule.field]: { $exists: true, $ne: null } } },
      { $group: { _id: groupKey, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 10 },
    ];

    const duplicates = await model.collection.aggregate(pipeline).toArray();
    if (duplicates.length > 0) {
      conflicts.push({
        modelName: rule.modelName,
        collection: model.collection.name,
        field: rule.field,
        duplicates,
      });
    }
  }

  return conflicts;
}

/**
 * Inspect schema index definitions offline or create them safely when connected.
 *
 * @param {Object} [options]
 * @param {string} [options.uri]
 * @param {boolean} [options.existingConnection]
 * @param {boolean} [options.disconnectAfter]
 * @param {boolean} [options.abortOnDuplicates=true]
 * @param {Array<mongoose.Model>} [options.models]
 */
async function ensureAllIndexes(options = {}) {
  const models = options.models || getSmartCityModels();
  const abortOnDuplicates = options.abortOnDuplicates !== false;
  let connectedHere = false;

  if (!options.existingConnection && mongoose.connection.readyState !== 1) {
    const uri = options.uri || process.env.MONGODB_URI;
    if (!uri) {
      throw new Error('MONGODB_URI environment variable is not set.');
    }
    await mongoose.connect(uri);
    connectedHere = true;
    console.log('Connected to MongoDB for index initialization.');
  }

  try {
    const duplicateConflicts = await checkDuplicateUniqueKeys(models);
    if (duplicateConflicts.length > 0) {
      const summary = duplicateConflicts
        .map((c) => `${c.collection}.${c.field} (${c.duplicates.length} duplicate key(s))`)
        .join('; ');
      console.error(`Duplicate unique-key values detected before index creation: ${summary}`);
      if (abortOnDuplicates) {
        const err = new Error(`Duplicate records exist for unique index fields: ${summary}`);
        err.conflicts = duplicateConflicts;
        throw err;
      }
    }

    const results = [];
    for (const model of models) {
      await model.createIndexes();
      const liveIndexes = await model.collection.indexes();
      results.push({
        modelName: model.modelName,
        collection: model.collection.name,
        indexCount: liveIndexes.length,
        indexes: liveIndexes,
      });
      console.log(`[OK] ${model.collection.name}: ${liveIndexes.length} indexes verified.`);
    }

    return { duplicateConflicts, results };
  } finally {
    if ((connectedHere || options.disconnectAfter) && mongoose.connection.readyState === 1) {
      await mongoose.disconnect();
    }
  }
}

/**
 * Returns schema-level index metadata across all SmartCity models without duplicate keys.
 */
function summarizeSchemaIndexes(models = getSmartCityModels()) {
  return models.map((model) => {
    const indexes = model.schema.indexes();
    const keySignatures = indexes.map(([fields, opts]) => ({
      signature: JSON.stringify({
        fields,
        ...(opts && opts.partialFilterExpression
          ? { partialFilterExpression: opts.partialFilterExpression }
          : {}),
        ...(opts && opts.collation ? { collation: opts.collation } : {}),
      }),
      fields,
      options: opts || {},
    }));

    const seen = new Set();
    const duplicates = [];
    for (const entry of keySignatures) {
      if (seen.has(entry.signature)) {
        duplicates.push(entry.signature);
      }
      seen.add(entry.signature);
    }

    return {
      modelName: model.modelName,
      collection: model.collection.name,
      indexCount: indexes.length,
      duplicates,
      indexes: keySignatures,
    };
  });
}

if (require.main === module) {
  ensureAllIndexes({ disconnectAfter: true })
    .then(() => {
      console.log('All SmartCity MongoDB indexes created and verified successfully.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Index initialization failed:', err.message);
      process.exit(1);
    });
}

module.exports = {
  UNIQUE_PRECHECK_RULES,
  getSmartCityModels,
  checkDuplicateUniqueKeys,
  ensureAllIndexes,
  summarizeSchemaIndexes,
};
