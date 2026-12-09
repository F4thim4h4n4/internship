'use strict';

/**
 * @file backend/utils/referenceValidator.js
 * @description Centralized, non-circular foreign ObjectId reference validator and Mongoose
 * middleware attachment utility for SmartCity schemas (TASK-DB-014).
 *
 * Capabilities:
 *  - Lazy runtime model resolution (eliminates circular require() cycles between schemas).
 *  - Validates both document creation/save via `pre('validate')` AND query-based updates
 *    (`findOneAndUpdate`, `updateOne`, `updateMany`, `replaceOne`, and `findByIdAndUpdate`).
 *  - Avoids unnecessary database queries when reference fields are null/omitted or unchanged.
 *  - Produces structured `ReferenceValidationError` instances with `{ success: false, message, field, code }`.
 */

const mongoose = require('mongoose');

/**
 * Lazy model path registry to avoid circular imports at module load time.
 * @readonly
 */
const MODEL_MODULE_PATHS = Object.freeze({
  User: '../models/User',
  Role: '../models/Role',
  Permission: '../models/Permission',
  Department: '../models/Department',
  Complaint: '../models/Complaint',
  ComplaintAssignment: '../models/ComplaintAssignment',
  FileTracking: '../models/FileTracking',
  Feedback: '../models/Feedback',
  Attendance: '../models/Attendance',
  Notification: '../models/Notification',
  AuditLog: '../models/AuditLog',
  ChatbotSession: '../models/ChatbotSession',
});

/**
 * Structured application error thrown when a referenced foreign document is missing,
 * malformed, or violates relational integrity.
 */
class ReferenceValidationError extends Error {
  /**
   * @param {Object} params
   * @param {string} params.message
   * @param {string} params.field
   * @param {string} params.code
   * @param {number} [params.statusCode=404]
   * @param {string} [params.ref]
   */
  constructor({ message, field, code, statusCode = 404, ref }) {
    super(message);
    this.name = 'ReferenceValidationError';
    this.success = false;
    this.field = field;
    this.code = code || 'INVALID_REFERENCE';
    this.statusCode = statusCode;
    this.ref = ref;
    Error.captureStackTrace?.(this, ReferenceValidationError);
  }

  /**
   * Safe serialized payload matching SmartCity API error response conventions.
   * Never exposes stack traces or MongoDB internals.
   */
  toJSON() {
    return {
      success: false,
      message: this.message,
      field: this.field,
      code: this.code,
    };
  }
}

/**
 * Resolve a target Mongoose model (or injected test double) lazily without creating circular imports.
 *
 * @param {string} refName
 * @param {Object} [localsOrOptions={}]
 * @returns {Object|null}
 */
function resolveTargetModel(refName, localsOrOptions = {}) {
  if (!refName) {
    return null;
  }

  const overrides = localsOrOptions.modelOverrides;
  if (overrides && overrides[refName]) {
    return overrides[refName];
  }

  const lowerKey = `${refName.charAt(0).toLowerCase()}${refName.slice(1)}Model`;
  if (localsOrOptions[lowerKey]) {
    return localsOrOptions[lowerKey];
  }

  // Handle common alias override property names used in existing suites
  if (refName === 'User' && localsOrOptions.userModel) {
    return localsOrOptions.userModel;
  }
  if (refName === 'Role' && localsOrOptions.roleModel) {
    return localsOrOptions.roleModel;
  }
  if (refName === 'Permission' && localsOrOptions.permissionModel) {
    return localsOrOptions.permissionModel;
  }
  if (refName === 'Department' && localsOrOptions.departmentModel) {
    return localsOrOptions.departmentModel;
  }
  if (refName === 'Complaint' && localsOrOptions.complaintModel) {
    return localsOrOptions.complaintModel;
  }

  if (mongoose.models[refName]) {
    return mongoose.models[refName];
  }

  const modulePath = MODEL_MODULE_PATHS[refName];
  if (modulePath) {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    return require(modulePath);
  }

  return null;
}

/**
 * Determine whether any model override was injected for isolated testing.
 * @param {Object} [source={}]
 * @returns {boolean}
 */
function hasInjectedModelOverrides(source = {}) {
  if (!source || typeof source !== 'object') {
    return false;
  }
  if (source.forceReferenceValidation) {
    return true;
  }
  if (source.modelOverrides && Object.keys(source.modelOverrides).length > 0) {
    return true;
  }
  return Object.keys(source).some(
    (key) => key.endsWith('Model') && source[key] && typeof source[key] === 'object'
  );
}

/**
 * Safely read a dot-delimited nested property (e.g. `verificationDetails.verifiedBy`).
 */
function getNestedValue(obj, pathStr) {
  if (!obj || typeof obj !== 'object') {
    return undefined;
  }
  const parts = pathStr.split('.');
  let current = obj;
  for (const part of parts) {
    if (current === null || current === undefined) {
      return undefined;
    }
    if (Array.isArray(current)) {
      current = current
        .map((item) => (item && typeof item === 'object' ? item[part] : undefined))
        .filter((v) => v !== undefined);
    } else {
      current = current[part];
    }
  }
  return current;
}

/**
 * Flatten single or array field values into individual candidate reference IDs.
 */
function extractCandidateIds(rawValue) {
  if (rawValue === undefined || rawValue === null) {
    return [];
  }
  const list = Array.isArray(rawValue) ? rawValue : [rawValue];
  const flattened = [];
  for (const item of list) {
    if (item === undefined || item === null) {
      continue;
    }
    if (typeof item === 'object' && item._id && !mongoose.isValidObjectId(item)) {
      flattened.push(item._id);
    } else {
      flattened.push(item);
    }
  }
  return flattened;
}

/**
 * Check existence of a document in target model, using a per-pass Map cache to avoid duplicate queries.
 * Supports mocks implementing `.exists()` and/or `.findById()`.
 */
async function targetDocumentExists(TargetModel, id, cache) {
  const idStr = id.toString();
  const cacheKey = `${TargetModel.modelName || 'Model'}:${idStr}`;

  if (cache && cache.has(cacheKey)) {
    return cache.get(cacheKey);
  }

  let found = null;
  if (typeof TargetModel.exists === 'function') {
    found = await TargetModel.exists({ _id: id });
  } else if (typeof TargetModel.findById === 'function') {
    found = await TargetModel.findById(id);
  }

  const exists = Boolean(found);
  if (cache) {
    cache.set(cacheKey, exists);
  }
  return exists;
}

/**
 * Validate a single foreign reference rule against a list of candidate IDs.
 *
 * @param {Object} rule
 * @param {string} rule.field - Field path (e.g., 'role', 'department', 'assignedTo')
 * @param {string} rule.ref - Referenced Mongoose model name (e.g., 'Role', 'Department')
 * @param {string} [rule.code] - Machine-readable error code (e.g., 'INVALID_ROLE_REFERENCE')
 * @param {string} [rule.label] - Human-readable entity name (e.g., 'role', 'department', 'employee')
 * @param {boolean} [rule.required=false]
 * @param {Array} values
 * @param {Object} overrides
 * @param {Map} cache
 */
async function validateReferenceRuleValues(rule, values, overrides = {}, cache = new Map()) {
  const label = rule.label || rule.ref.toLowerCase();
  const code = rule.code || `INVALID_${rule.ref.toUpperCase()}_REFERENCE`;

  if (!values || values.length === 0) {
    return;
  }

  const TargetModel = resolveTargetModel(rule.ref, overrides);
  if (!TargetModel) {
    // Model not registered / not yet implemented (e.g., optional File/FaceTemplate placeholders)
    return;
  }

  for (const id of values) {
    if (!mongoose.isValidObjectId(id)) {
      throw new ReferenceValidationError({
        message: `Invalid ${label} reference identifier for field "${rule.field}".`,
        field: rule.field,
        code,
        statusCode: 400,
        ref: rule.ref,
      });
    }

    const exists = await targetDocumentExists(TargetModel, id, cache);
    if (!exists) {
      throw new ReferenceValidationError({
        message: `Referenced ${label} does not exist.`,
        field: rule.field,
        code,
        statusCode: 404,
        ref: rule.ref,
      });
    }
  }
}

/**
 * Validate all modified foreign references on a Mongoose document.
 *
 * @param {mongoose.Document} doc
 * @param {Array<Object>} rules
 * @returns {Promise<void>}
 */
async function validateDocumentReferences(doc, rules) {
  if (!doc || !Array.isArray(rules) || rules.length === 0) {
    return;
  }

  const locals = doc.$locals || {};
  if (locals.skipReferenceValidation) {
    return;
  }

  const isLive = mongoose.connection.readyState === 1;
  const hasOverrides = hasInjectedModelOverrides(locals);
  if (!isLive && !hasOverrides) {
    return;
  }

  const cache = new Map();

  for (const rule of rules) {
    const isArrayRoot = rule.field.includes('.');
    const topPath = rule.field.split('.')[0];
    if (!doc.isNew && !doc.isModified(rule.field) && !(isArrayRoot && doc.isModified(topPath))) {
      continue;
    }

    const rawValue = getNestedValue(doc, rule.field);
    if (rawValue === undefined || rawValue === null) {
      if (rule.required && (!rule.requiredWhen || rule.requiredWhen(doc))) {
        const label = rule.label || rule.ref.toLowerCase();
        const code = rule.code || `INVALID_${rule.ref.toUpperCase()}_REFERENCE`;
        throw new ReferenceValidationError({
          message: `Referenced ${label} (${rule.field}) is required.`,
          field: rule.field,
          code,
          statusCode: 400,
          ref: rule.ref,
        });
      }
      continue;
    }

    const candidates = extractCandidateIds(rawValue);
    await validateReferenceRuleValues(rule, candidates, locals, cache);
  }
}

/**
 * Extract modified reference values for `rule.field` from a Mongoose update payload,
 * including `$set`, `$setOnInsert`, `$unset`, `$push`, `$addToSet`, and top-level keys.
 */
function extractUpdatedReferenceFromPayload(update, fieldPath) {
  if (!update || typeof update !== 'object') {
    return { touched: false, unset: false, values: [] };
  }

  const parts = fieldPath.split('.');
  const rootField = parts[0];

  // Handle explicit $unset
  if (update.$unset && Object.prototype.hasOwnProperty.call(update.$unset, fieldPath)) {
    return { touched: true, unset: true, values: [] };
  }

  // Handle direct replacement or top-level update object (without $ operators)
  const hasDollarTopKeys = Object.keys(update).some((k) => k.startsWith('$'));
  if (!hasDollarTopKeys && Object.prototype.hasOwnProperty.call(update, rootField)) {
    const val = getNestedValue(update, fieldPath);
    if (val === null || val === undefined) {
      return { touched: true, unset: val === null, values: [] };
    }
    return { touched: true, unset: false, values: extractCandidateIds(val) };
  }

  const collected = [];
  let touched = false;
  let explicitlyNulled = false;

  for (const op of ['$set', '$setOnInsert']) {
    const bag = update[op];
    if (!bag || typeof bag !== 'object') {
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(bag, fieldPath)) {
      touched = true;
      const val = bag[fieldPath];
      if (val === null || val === undefined) {
        explicitlyNulled = true;
      } else {
        collected.push(...extractCandidateIds(val));
      }
    } else if (parts.length > 1 && Object.prototype.hasOwnProperty.call(bag, rootField)) {
      const nestedVal = getNestedValue(bag, fieldPath);
      if (nestedVal !== undefined) {
        touched = true;
        if (nestedVal === null) {
          explicitlyNulled = true;
        } else {
          collected.push(...extractCandidateIds(nestedVal));
        }
      }
    }
  }

  for (const op of ['$push', '$addToSet']) {
    const bag = update[op];
    if (!bag || typeof bag !== 'object') {
      continue;
    }

    const rawTarget = bag[fieldPath] !== undefined ? bag[fieldPath] : bag[rootField];
    if (rawTarget === undefined) {
      continue;
    }

    const items = rawTarget && typeof rawTarget === 'object' && Array.isArray(rawTarget.$each)
      ? rawTarget.$each
      : [rawTarget];

    if (parts.length === 1 && bag[fieldPath] !== undefined) {
      touched = true;
      collected.push(...extractCandidateIds(items));
    } else if (parts.length > 1 && bag[rootField] !== undefined) {
      touched = true;
      for (const subdoc of items) {
        const subVal = getNestedValue(subdoc, parts.slice(1).join('.'));
        if (subVal !== undefined && subVal !== null) {
          collected.push(...extractCandidateIds(subVal));
        }
      }
    }
  }

  return {
    touched,
    unset: explicitlyNulled && collected.length === 0,
    values: collected,
  };
}

/**
 * Validate all modified foreign references inside a Mongoose query update operation.
 *
 * @param {mongoose.Query} query
 * @param {Array<Object>} rules
 * @returns {Promise<void>}
 */
async function validateQueryUpdateReferences(query, rules) {
  if (!query || !Array.isArray(rules) || rules.length === 0) {
    return;
  }

  const options = typeof query.getOptions === 'function' ? query.getOptions() : query.options || {};
  if (options.skipReferenceValidation) {
    return;
  }

  const isLive = mongoose.connection.readyState === 1;
  const hasOverrides = hasInjectedModelOverrides(options);
  if (!isLive && !hasOverrides) {
    return;
  }

  const update = typeof query.getUpdate === 'function' ? query.getUpdate() : null;
  if (!update) {
    return;
  }

  const cache = new Map();

  for (const rule of rules) {
    const extracted = extractUpdatedReferenceFromPayload(update, rule.field);
    if (!extracted.touched) {
      continue;
    }

    if (extracted.unset) {
      if (rule.required) {
        const label = rule.label || rule.ref.toLowerCase();
        const code = rule.code || `INVALID_${rule.ref.toUpperCase()}_REFERENCE`;
        throw new ReferenceValidationError({
          message: `Referenced ${label} (${rule.field}) cannot be removed or set to null because it is required.`,
          field: rule.field,
          code,
          statusCode: 400,
          ref: rule.ref,
        });
      }
      continue;
    }

    await validateReferenceRuleValues(rule, extracted.values, options, cache);
  }
}

const QUERY_UPDATE_HOOKS = Object.freeze([
  'findOneAndUpdate',
  'updateOne',
  'updateMany',
  'replaceOne',
  'findOneAndReplace',
]);

/**
 * Attach reusable `pre('validate')` (optional) and query-update foreign reference validation
 * middleware onto a Mongoose schema.
 *
 * @param {mongoose.Schema} schema
 * @param {Array<Object>} rules
 * @param {Object} [config]
 * @param {boolean} [config.attachValidateHook=true]
 * @param {boolean} [config.attachUpdateHooks=true]
 */
function attachReferenceValidation(schema, rules, config = {}) {
  const { attachValidateHook = true, attachUpdateHooks = true } = config;

  if (attachValidateHook) {
    schema.pre('validate', async function runForeignReferenceValidation() {
      await validateDocumentReferences(this, rules);
    });
  }

  if (attachUpdateHooks) {
    for (const hookName of QUERY_UPDATE_HOOKS) {
      schema.pre(hookName, { query: true, document: false }, async function runUpdateReferenceValidation() {
        await validateQueryUpdateReferences(this, rules);
      });
    }
  }
}

module.exports = {
  MODEL_MODULE_PATHS,
  QUERY_UPDATE_HOOKS,
  ReferenceValidationError,
  resolveTargetModel,
  hasInjectedModelOverrides,
  validateReferenceRuleValues,
  validateDocumentReferences,
  validateQueryUpdateReferences,
  extractUpdatedReferenceFromPayload,
  attachReferenceValidation,
};
