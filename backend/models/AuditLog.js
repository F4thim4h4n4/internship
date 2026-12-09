'use strict';

const net = require('node:net');
const mongoose = require('mongoose');

const { Schema } = mongoose;

/**
 * Allowed HTTP methods for audited API activity.
 * @readonly
 */
const ALLOWED_HTTP_METHODS = Object.freeze([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
]);

/**
 * Standard uppercase action identifiers used across SmartCity audit logging.
 * Additional uppercase SNAKE_CASE actions matching /^[A-Z][A-Z0-9_]*$/ are allowed.
 * @readonly
 */
const AUDIT_ACTIONS = Object.freeze([
  'CREATE',
  'READ',
  'VIEW',
  'UPDATE',
  'DELETE',
  'LOGIN',
  'LOGOUT',
  'ASSIGN',
  'REASSIGN',
  'APPROVE',
  'REJECT',
  'ESCALATE',
  'FORWARD',
  'PUNCH_IN',
  'PUNCH_OUT',
  'SYSTEM_EVENT',
]);

/**
 * Case-insensitive key patterns stripped or redacted from eventPayload
 * to prevent credentials, tokens, secrets, PII identifiers, or biometric data
 * from persisting in audit logs.
 */
const SENSITIVE_KEY_PATTERN =
  /pass(word|phrase)?|pwd|hash|salt|token|secret|api[-_]?key|auth(orization)?|cookie|session|credential|private[-_]?key|signature|aadhaar|pan|ssn|biometric|embedding|face[-_]?template|raw[-_]?image|file[-_]?content|buffer/i;

const MAX_PAYLOAD_DEPTH = 4;
const MAX_PAYLOAD_KEYS = 40;
const MAX_ARRAY_ITEMS = 25;
const MAX_STRING_LENGTH = 512;

/**
 * Recursively sanitize an arbitrary payload object so audit logs store only
 * safe auditing metadata and never persist credentials, secrets, or binary data.
 *
 * @param {*} value
 * @param {number} [depth=0]
 * @param {WeakSet<object>} [seen=new WeakSet()]
 * @returns {*}
 */
function sanitizePayload(value, depth = 0, seen = new WeakSet()) {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === 'boolean' || typeof value === 'number') {
    return Number.isNaN(value) || !Number.isFinite(value) ? null : value;
  }

  if (typeof value === 'bigint') {
    return value.toString();
  }

  if (typeof value === 'string') {
    if (/^data:[^;]+;base64,/i.test(value)) {
      return '[REDACTED_DATA_URI]';
    }
    return value.length > MAX_STRING_LENGTH
      ? `${value.slice(0, MAX_STRING_LENGTH)}...[TRUNCATED]`
      : value;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }

  if (value instanceof mongoose.Types.ObjectId) {
    return value.toString();
  }

  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value)) {
    return '[REDACTED_BINARY]';
  }

  if (typeof value !== 'object') {
    return '[UNSUPPORTED_TYPE]';
  }

  if (seen.has(value)) {
    return '[CIRCULAR]';
  }

  if (depth >= MAX_PAYLOAD_DEPTH) {
    return '[MAX_DEPTH_REACHED]';
  }

  seen.add(value);

  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_ARRAY_ITEMS)
      .map((item) => sanitizePayload(item, depth + 1, seen));
  }

  const sanitized = {};
  const entries = Object.entries(value).slice(0, MAX_PAYLOAD_KEYS);

  for (const [key, entryValue] of entries) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      sanitized[key] = '[REDACTED]';
    } else {
      sanitized[key] = sanitizePayload(entryValue, depth + 1, seen);
    }
  }

  return sanitized;
}

/**
 * Normalize an IP string (stripping IPv4-mapped IPv6 prefix ::ffff: when valid)
 * and validate against IPv4/IPv6 or explicit 'unknown'.
 *
 * @param {*} rawIp
 * @returns {string|*}
 */
function normalizeIpAddress(rawIp) {
  if (typeof rawIp !== 'string') {
    return rawIp;
  }

  const trimmed = rawIp.trim();
  if (!trimmed) {
    return trimmed;
  }

  if (trimmed.toLowerCase() === 'unknown') {
    return 'unknown';
  }

  if (trimmed.toLowerCase().startsWith('::ffff:')) {
    const mappedIpv4 = trimmed.slice(7);
    if (net.isIPv4(mappedIpv4)) {
      return mappedIpv4;
    }
  }

  return trimmed;
}

/**
 * Extract the originating client IP from an Express-style request object.
 * Relies on `req.ip` (which respects Express `app.set('trust proxy', ...)`)
 * rather than blindly trusting client-supplied `x-forwarded-for` headers.
 *
 * @param {object} req
 * @returns {string}
 */
function extractClientIp(req) {
  if (!req || typeof req !== 'object') {
    return 'unknown';
  }

  const candidate =
    req.ip ||
    (req.socket && req.socket.remoteAddress) ||
    (req.connection && req.connection.remoteAddress) ||
    '';

  const normalized = normalizeIpAddress(String(candidate));
  if (net.isIP(normalized) !== 0) {
    return normalized;
  }

  return 'unknown';
}

/**
 * Mongoose schema for the `audit_logs` collection (TASK-DB-011).
 * Strictly append-only and immutable after creation.
 */
const auditLogSchema = new Schema(
  {
    operator: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      immutable: true,
      required: [
        function requireOperatorUnlessSystem() {
          return !this.isSystemEvent;
        },
        'operator is required unless isSystemEvent is true.',
      ],
      validate: {
        validator(value) {
          if (value === null || value === undefined) {
            return Boolean(this.isSystemEvent);
          }
          return mongoose.isValidObjectId(value);
        },
        message: 'operator must be a valid User ObjectId.',
      },
    },

    isSystemEvent: {
      type: Boolean,
      default: false,
      immutable: true,
    },

    action: {
      type: String,
      required: [true, 'action is required.'],
      trim: true,
      uppercase: true,
      immutable: true,
      minlength: [2, 'action must be at least 2 characters.'],
      maxlength: [64, 'action cannot exceed 64 characters.'],
      match: [
        /^[A-Z][A-Z0-9_]*$/,
        'action must be an uppercase identifier using letters, numbers, or underscores (e.g., CREATE, UPDATE, LOGIN).',
      ],
    },

    endpoint: {
      type: String,
      required: [true, 'endpoint is required.'],
      trim: true,
      immutable: true,
      minlength: [1, 'endpoint cannot be empty.'],
      maxlength: [300, 'endpoint cannot exceed 300 characters.'],
      match: [
        /^\/[a-zA-Z0-9/_:.-]*$/,
        'endpoint must start with "/" and contain a valid API route path without query secrets.',
      ],
    },

    method: {
      type: String,
      required: [true, 'HTTP method is required.'],
      trim: true,
      uppercase: true,
      immutable: true,
      enum: {
        values: ALLOWED_HTTP_METHODS,
        message: `method must be one of: ${ALLOWED_HTTP_METHODS.join(', ')}.`,
      },
    },

    timestamp: {
      type: Date,
      required: [true, 'timestamp is required.'],
      default: Date.now,
      immutable: true,
      validate: {
        validator(value) {
          return value instanceof Date && !Number.isNaN(value.getTime());
        },
        message: 'timestamp must be a valid Date.',
      },
    },

    eventPayload: {
      type: Schema.Types.Mixed,
      default: undefined,
      immutable: true,
      set: (value) => sanitizePayload(value),
    },

    ipAddress: {
      type: String,
      required: [true, 'ipAddress is required.'],
      trim: true,
      immutable: true,
      maxlength: [45, 'ipAddress cannot exceed 45 characters.'],
      set: normalizeIpAddress,
      validate: {
        validator(value) {
          if (typeof value !== 'string' || !value.trim()) {
            return false;
          }
          return value === 'unknown' || net.isIP(value) !== 0;
        },
        message: 'ipAddress must be a valid IPv4/IPv6 address or "unknown".',
      },
    },

    userAgent: {
      type: String,
      trim: true,
      immutable: true,
      maxlength: [512, 'userAgent cannot exceed 512 characters.'],
      default: undefined,
    },

    correlationId: {
      type: String,
      trim: true,
      immutable: true,
      maxlength: [128, 'correlationId cannot exceed 128 characters.'],
      default: undefined,
    },
  },
  {
    collection: 'audit_logs',
    timestamps: false,
    versionKey: false,
    strict: true,
  }
);

// ---------------------------------------------------------------------------
// Database Indexes
// ---------------------------------------------------------------------------
auditLogSchema.index({ operator: 1, timestamp: -1 });
auditLogSchema.index({ action: 1, timestamp: -1 });
auditLogSchema.index({ endpoint: 1, method: 1, timestamp: -1 });
auditLogSchema.index({ timestamp: -1 });
auditLogSchema.index({ ipAddress: 1, timestamp: -1 });
auditLogSchema.index({ correlationId: 1 }, { sparse: true });

// ---------------------------------------------------------------------------
// Pre-Save & Append-Only Immutability Middleware
// ---------------------------------------------------------------------------
auditLogSchema.pre('save', async function enforceAppendOnlyAndOperator() {
  if (!this.isNew) {
    const err = new Error('AuditLog records are append-only and cannot be modified.');
    err.name = 'ImmutableAuditLogError';
    throw err;
  }

  const hasInjected = Boolean(
    this.$locals.userModel || this.$locals.forceReferenceValidation
  );

  if (
    this.$locals.skipReferenceValidation ||
    (mongoose.connection.readyState !== 1 && !hasInjected)
  ) {
    return;
  }

  if (this.operator) {
    const UserModel =
      this.$locals.userModel || mongoose.models.User || require('./User');
    const operatorExists = await UserModel.exists({ _id: this.operator });
    if (!operatorExists) {
      throw new Error(`Referenced operator user (${this.operator}) does not exist.`);
    }
  }
});

/**
 * Operations blocked at query level to guarantee append-only immutability.
 * Note: findByIdAndUpdate and findByIdAndDelete delegate to findOneAndUpdate
 * and findOneAndDelete internally in Mongoose.
 */
const BLOCKED_MUTATION_HOOKS = Object.freeze([
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
  'findOneAndRemove',
]);

for (const hookName of BLOCKED_MUTATION_HOOKS) {
  auditLogSchema.pre(hookName, { query: true, document: false }, async function rejectAuditMutation() {
    const err = new Error(
      `AuditLog collection is append-only; ${hookName}() operations are strictly prohibited.`
    );
    err.name = 'ImmutableAuditLogError';
    throw err;
  });
}

auditLogSchema.pre(
  'deleteOne',
  { document: true, query: false },
  async function rejectAuditDocumentDelete() {
    const err = new Error(
      'AuditLog documents are immutable and cannot be deleted.'
    );
    err.name = 'ImmutableAuditLogError';
    throw err;
  }
);

// ---------------------------------------------------------------------------
// Static Query & Audit Logging Helpers
// ---------------------------------------------------------------------------
auditLogSchema.statics.findByOperator = function findByOperator(operatorId, options = {}) {
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 50;
  return this.find({ operator: operatorId }).sort({ timestamp: -1 }).limit(limit);
};

auditLogSchema.statics.findByAction = function findByAction(action, options = {}) {
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 50;
  const normalizedAction = String(action || '').trim().toUpperCase();
  return this.find({ action: normalizedAction }).sort({ timestamp: -1 }).limit(limit);
};

auditLogSchema.statics.findByEndpoint = function findByEndpoint(endpoint, method, options = {}) {
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 50;
  const filter = { endpoint: String(endpoint || '').trim() };
  if (method) {
    filter.method = String(method).trim().toUpperCase();
  }
  return this.find(filter).sort({ timestamp: -1 }).limit(limit);
};

auditLogSchema.statics.findByDateRange = function findByDateRange(startDate, endDate, filter = {}) {
  const rangeFilter = { ...filter, timestamp: {} };
  if (startDate) {
    rangeFilter.timestamp.$gte = new Date(startDate);
  }
  if (endDate) {
    rangeFilter.timestamp.$lte = new Date(endDate);
  }
  if (Object.keys(rangeFilter.timestamp).length === 0) {
    delete rangeFilter.timestamp;
  }
  return this.find(rangeFilter).sort({ timestamp: -1 });
};

auditLogSchema.statics.logEvent = async function logEvent(eventData) {
  const entry = new this(eventData);
  return entry.save();
};

auditLogSchema.statics.sanitizePayload = sanitizePayload;
auditLogSchema.statics.extractClientIp = extractClientIp;
auditLogSchema.statics.ALLOWED_HTTP_METHODS = ALLOWED_HTTP_METHODS;
auditLogSchema.statics.AUDIT_ACTIONS = AUDIT_ACTIONS;
auditLogSchema.statics.BLOCKED_MUTATION_HOOKS = BLOCKED_MUTATION_HOOKS;

const AuditLog =
  mongoose.models.AuditLog || mongoose.model('AuditLog', auditLogSchema);

module.exports = AuditLog;
module.exports.ALLOWED_HTTP_METHODS = ALLOWED_HTTP_METHODS;
module.exports.AUDIT_ACTIONS = AUDIT_ACTIONS;
module.exports.BLOCKED_MUTATION_HOOKS = BLOCKED_MUTATION_HOOKS;
module.exports.sanitizePayload = sanitizePayload;
module.exports.extractClientIp = extractClientIp;
