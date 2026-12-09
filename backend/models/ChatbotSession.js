'use strict';

const crypto = require('node:crypto');
const mongoose = require('mongoose');

const { Schema } = mongoose;

const CHATBOT_LANGUAGES = Object.freeze(['en', 'ml']);
const CHATBOT_CHANNELS = Object.freeze(['web', 'mobile', 'kiosk', 'staff_portal', 'api']);
const CHATBOT_SESSION_STATUSES = Object.freeze(['active', 'closed', 'escalated', 'expired']);
const MESSAGE_ROLES = Object.freeze(['user', 'assistant', 'system']);
const MESSAGE_STATUSES = Object.freeze(['Pending', 'Completed', 'Failed']);

const DEFAULT_RETENTION_DAYS = 180; // 6 months per SmartCity_DB_Architecture_v4.0_AI_Extension_Updated.md
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Resolve configured session retention period (in days) from environment or default (180 days / 6 months).
 * @returns {number}
 */
function getSessionRetentionDays() {
  const raw = process.env.CHATBOT_SESSION_RETENTION_DAYS;
  if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return DEFAULT_RETENTION_DAYS;
}

/**
 * Calculate server-side TTL expiration timestamp from a reference date.
 * @param {Date} [fromDate=new Date()]
 * @returns {Date}
 */
function calculateExpiresAt(fromDate = new Date()) {
  const base = fromDate instanceof Date && !Number.isNaN(fromDate.getTime())
    ? fromDate.getTime()
    : Date.now();
  return new Date(base + Math.round(getSessionRetentionDays() * MS_PER_DAY));
}

/**
 * Generate a cryptographically unique server-side session identifier.
 * Never depends on untrusted client-supplied session IDs.
 * @returns {string}
 */
function generateSessionId() {
  if (typeof crypto.randomUUID === 'function') {
    return `CHAT-${crypto.randomUUID()}`;
  }
  return `CHAT-${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
}

/**
 * Sanitize chatbot message text: preserves English and Malayalam Unicode (including ZWJ/ZWNJ),
 * strips unsafe ASCII control characters, and redacts accidental credential/token leaks.
 *
 * @param {*} rawText
 * @returns {*}
 */
function sanitizeMessageText(rawText) {
  if (typeof rawText !== 'string') {
    return rawText;
  }

  // Strip control chars except tab (\x09), LF (\x0A), CR (\x0D)
  let cleaned = rawText.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();

  // Redact common credential / API token patterns without altering regular text or Malayalam script
  cleaned = cleaned.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [REDACTED_TOKEN]');
  cleaned = cleaned.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_JWT]');
  cleaned = cleaned.replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,})\b/g, '[REDACTED_API_KEY]');
  cleaned = cleaned.replace(
    /\b(password|passcode|pwd|api[_-]?key|access[_-]?token|refresh[_-]?token|secret)\s*([:=])\s*([^\s,;]+)/gi,
    '$1$2[REDACTED]'
  );

  return cleaned;
}

/**
 * Validate non-negative integers for AI token counters.
 * @param {*} value
 * @returns {boolean}
 */
function isNonNegativeInteger(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * Deduplicate RAG source entries by (documentPath, chunkId, pageNumber).
 * @param {Array<object>} sources
 * @returns {Array<object>}
 */
function deduplicateRagSources(sources) {
  if (!Array.isArray(sources)) {
    return sources;
  }

  const seen = new Set();
  const deduped = [];

  for (const src of sources) {
    if (!src || typeof src !== 'object') {
      continue;
    }
    const pathKey = typeof src.documentPath === 'string' ? src.documentPath.trim() : '';
    const chunkKey = typeof src.chunkId === 'string' ? src.chunkId.trim() : '';
    const pageKey = src.pageNumber !== undefined && src.pageNumber !== null ? String(src.pageNumber) : '';
    const compositeKey = `${pathKey}::${chunkKey}::${pageKey}`;

    if (pathKey && seen.has(compositeKey)) {
      continue;
    }
    seen.add(compositeKey);
    deduped.push(src);
  }

  return deduped;
}

/**
 * Mask private server filesystem paths so internal locations are never leaked to citizens.
 * @param {object} source
 * @returns {object}
 */
function sanitizeRagSourceForCitizen(source) {
  if (!source || typeof source !== 'object') {
    return source;
  }

  const plain = typeof source.toObject === 'function' ? source.toObject() : { ...source };
  const docPath = typeof plain.documentPath === 'string' ? plain.documentPath : '';
  const isInternalPath =
    /^(?:[a-zA-Z]:\\|\\\\|\/(?:etc|var|usr|opt|srv|home|Users|root|app|private)\/)/i.test(docPath);

  if (isInternalPath) {
    const baseName = docPath.split(/[\\/]/).filter(Boolean).pop() || plain.documentName || 'document';
    plain.documentPath = `[INTERNAL_DOCUMENT:${baseName}]`;
  }

  return plain;
}

const tokenUsageSchema = new Schema(
  {
    promptTokens: {
      type: Number,
      default: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: 'promptTokens must be a non-negative integer.',
      },
    },
    completionTokens: {
      type: Number,
      default: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: 'completionTokens must be a non-negative integer.',
      },
    },
    totalTokens: {
      type: Number,
      default: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: 'totalTokens must be a non-negative integer.',
      },
    },
  },
  { _id: false }
);

const messageTokenUsageSchema = new Schema(
  {
    promptTokens: {
      type: Number,
      required: false,
      validate: {
        validator: (v) => v === undefined || v === null || isNonNegativeInteger(v),
        message: 'Message promptTokens must be a non-negative integer.',
      },
    },
    completionTokens: {
      type: Number,
      required: false,
      validate: {
        validator: (v) => v === undefined || v === null || isNonNegativeInteger(v),
        message: 'Message completionTokens must be a non-negative integer.',
      },
    },
    totalTokens: {
      type: Number,
      required: false,
      validate: {
        validator: (v) => v === undefined || v === null || isNonNegativeInteger(v),
        message: 'Message totalTokens must be a non-negative integer.',
      },
    },
  },
  { _id: false }
);

const ragSourceSchema = new Schema(
  {
    documentPath: {
      type: String,
      required: [true, 'RAG documentPath is required.'],
      trim: true,
      minlength: [1, 'RAG documentPath cannot be empty.'],
      maxlength: [500, 'RAG documentPath cannot exceed 500 characters.'],
      validate: {
        validator(value) {
          if (typeof value !== 'string' || !value.trim()) {
            return false;
          }
          if (/^data:/i.test(value.trim())) {
            return false;
          }
          if (/(^|[\\/])\.\.([\\/]|$)/.test(value)) {
            return false;
          }
          return true;
        },
        message: 'RAG documentPath must be a valid non-empty storage reference without path traversal or inline binary data.',
      },
    },
    documentName: {
      type: String,
      trim: true,
      maxlength: [255, 'RAG documentName cannot exceed 255 characters.'],
    },
    pageNumber: {
      type: Number,
      validate: {
        validator: (v) => v === undefined || v === null || (Number.isInteger(v) && v >= 1),
        message: 'pageNumber must be a positive integer (>= 1).',
      },
    },
    chunkId: {
      type: String,
      trim: true,
      maxlength: [128, 'chunkId cannot exceed 128 characters.'],
    },
    retrievedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false }
);

const messageSchema = new Schema(
  {
    role: {
      type: String,
      required: [true, 'Message role is required.'],
      trim: true,
      lowercase: true,
      enum: {
        values: MESSAGE_ROLES,
        message: `Message role must be one of: ${MESSAGE_ROLES.join(', ')}.`,
      },
    },
    queryMessage: {
      type: String,
      trim: true,
      maxlength: [4000, 'queryMessage cannot exceed 4000 characters.'],
      set: (value) => sanitizeMessageText(value),
    },
    aiResponse: {
      type: String,
      trim: true,
      maxlength: [12000, 'aiResponse cannot exceed 12000 characters.'],
      set: (value) => sanitizeMessageText(value),
    },
    timestamp: {
      type: Date,
      required: [true, 'Message timestamp is required.'],
      default: Date.now,
      validate: {
        validator: (v) => v instanceof Date && !Number.isNaN(v.getTime()),
        message: 'Message timestamp must be a valid Date.',
      },
    },
    language: {
      type: String,
      trim: true,
      lowercase: true,
      enum: {
        values: CHATBOT_LANGUAGES,
        message: `language must be one of: ${CHATBOT_LANGUAGES.join(', ')}.`,
      },
    },
    status: {
      type: String,
      trim: true,
      enum: {
        values: MESSAGE_STATUSES,
        message: `Message status must be one of: ${MESSAGE_STATUSES.join(', ')}.`,
      },
      default: 'Completed',
    },
    tokenUsage: {
      type: messageTokenUsageSchema,
      default: undefined,
    },
    ragSources: {
      type: [ragSourceSchema],
      default: undefined,
      set: (value) => deduplicateRagSources(value),
    },
  },
  {
    _id: true,
    strict: true,
  }
);

messageSchema.pre('validate', function validateMessageByRole() {
  const hasQuery = typeof this.queryMessage === 'string' && this.queryMessage.trim().length > 0;
  const hasResponse = typeof this.aiResponse === 'string' && this.aiResponse.trim().length > 0;

  if (this.role === 'user' && !hasQuery) {
    this.invalidate('queryMessage', 'queryMessage is required for user messages.');
  }

  if (this.role === 'assistant' && !hasResponse) {
    this.invalidate('aiResponse', 'aiResponse is required for assistant messages.');
  }

  if (this.role === 'system' && !hasQuery && !hasResponse) {
    this.invalidate('queryMessage', 'System messages require either queryMessage or aiResponse.');
  }

  if (this.tokenUsage) {
    const { promptTokens, completionTokens, totalTokens } = this.tokenUsage;
    if (
      isNonNegativeInteger(promptTokens) &&
      isNonNegativeInteger(completionTokens)
    ) {
      if (totalTokens === undefined || totalTokens === null) {
        this.tokenUsage.totalTokens = promptTokens + completionTokens;
      } else if (isNonNegativeInteger(totalTokens) && totalTokens !== promptTokens + completionTokens) {
        this.invalidate(
          'tokenUsage.totalTokens',
          'Message totalTokens must equal promptTokens + completionTokens.'
        );
      }
    }
  }
});

/**
 * Mongoose schema for the `chatbot_sessions` collection (TASK-DB-012).
 */
const chatbotSessionSchema = new Schema(
  {
    sessionId: {
      type: String,
      required: [true, 'sessionId is required.'],
      trim: true,
      immutable: true,
      default: generateSessionId,
      minlength: [8, 'sessionId must be at least 8 characters.'],
      maxlength: [128, 'sessionId cannot exceed 128 characters.'],
    },

    citizenId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      immutable: true,
      required: [
        function requireCitizenUnlessAnonymous() {
          return !this.isAnonymous;
        },
        'citizenId is required unless isAnonymous is true.',
      ],
      validate: {
        validator(value) {
          if (value === null || value === undefined) {
            return Boolean(this.isAnonymous);
          }
          return mongoose.isValidObjectId(value);
        },
        message: 'citizenId must be a valid User ObjectId.',
      },
    },

    isAnonymous: {
      type: Boolean,
      default: false,
      immutable: true,
    },

    messages: {
      type: [messageSchema],
      default: [],
    },

    tokenUsage: {
      type: tokenUsageSchema,
      default: () => ({ promptTokens: 0, completionTokens: 0, totalTokens: 0 }),
    },

    ragSources: {
      type: [ragSourceSchema],
      default: [],
      set: (value) => deduplicateRagSources(value),
    },

    language: {
      type: String,
      trim: true,
      lowercase: true,
      default: 'en',
      enum: {
        values: CHATBOT_LANGUAGES,
        message: `language must be one of: ${CHATBOT_LANGUAGES.join(', ')}.`,
      },
    },

    channel: {
      type: String,
      trim: true,
      lowercase: true,
      default: 'web',
      enum: {
        values: CHATBOT_CHANNELS,
        message: `channel must be one of: ${CHATBOT_CHANNELS.join(', ')}.`,
      },
    },

    status: {
      type: String,
      trim: true,
      lowercase: true,
      default: 'active',
      enum: {
        values: CHATBOT_SESSION_STATUSES,
        message: `status must be one of: ${CHATBOT_SESSION_STATUSES.join(', ')}.`,
      },
    },

    isActive: {
      type: Boolean,
      default: true,
    },

    startedAt: {
      type: Date,
      required: [true, 'startedAt is required.'],
      default: Date.now,
      immutable: true,
      validate: {
        validator: (v) => v instanceof Date && !Number.isNaN(v.getTime()),
        message: 'startedAt must be a valid Date.',
      },
    },

    lastActivityAt: {
      type: Date,
      required: [true, 'lastActivityAt is required.'],
      default: Date.now,
      validate: {
        validator: (v) => v instanceof Date && !Number.isNaN(v.getTime()),
        message: 'lastActivityAt must be a valid Date.',
      },
    },

    expiresAt: {
      type: Date,
      required: [true, 'expiresAt is required.'],
      default: () => calculateExpiresAt(new Date()),
      validate: {
        validator: (v) => v instanceof Date && !Number.isNaN(v.getTime()),
        message: 'expiresAt must be a valid Date.',
      },
    },

    ticketId: {
      type: Schema.Types.ObjectId,
      ref: 'Complaint',
      default: undefined,
    },

    correlationId: {
      type: String,
      trim: true,
      maxlength: [128, 'correlationId cannot exceed 128 characters.'],
      default: undefined,
    },
  },
  {
    collection: 'chatbot_sessions',
    timestamps: false,
    versionKey: false,
    strict: true,
  }
);

// ---------------------------------------------------------------------------
// Database Indexes (including MongoDB TTL index on expiresAt)
// ---------------------------------------------------------------------------
chatbotSessionSchema.index({ sessionId: 1 }, { unique: true });
chatbotSessionSchema.index({ citizenId: 1 });
chatbotSessionSchema.index({ lastActivityAt: -1 });
chatbotSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
chatbotSessionSchema.index({ citizenId: 1, lastActivityAt: -1 });
chatbotSessionSchema.index({ status: 1, lastActivityAt: -1 });
chatbotSessionSchema.index({ correlationId: 1 }, { sparse: true });

// ---------------------------------------------------------------------------
// Validation & Reference Middleware
// ---------------------------------------------------------------------------
chatbotSessionSchema.pre('validate', function validateSessionInvariants() {
  if (this.tokenUsage) {
    const prompt = this.tokenUsage.promptTokens ?? 0;
    const completion = this.tokenUsage.completionTokens ?? 0;
    const total = this.tokenUsage.totalTokens;

    if (isNonNegativeInteger(prompt) && isNonNegativeInteger(completion)) {
      const totalExplicitlySet = this.isDirectModified('tokenUsage.totalTokens');
      const partsModified =
        this.isModified('tokenUsage.promptTokens') ||
        this.isModified('tokenUsage.completionTokens');

      if (!totalExplicitlySet && (partsModified || total === undefined)) {
        this.tokenUsage.totalTokens = prompt + completion;
      } else if (
        isNonNegativeInteger(this.tokenUsage.totalTokens) &&
        this.tokenUsage.totalTokens !== prompt + completion
      ) {
        this.invalidate(
          'tokenUsage.totalTokens',
          'totalTokens must equal promptTokens + completionTokens.'
        );
      }
    }
  }

  if (
    this.startedAt instanceof Date &&
    this.expiresAt instanceof Date &&
    this.expiresAt.getTime() <= this.startedAt.getTime()
  ) {
    this.invalidate('expiresAt', 'expiresAt must be later than startedAt.');
  }

  if (
    this.startedAt instanceof Date &&
    this.lastActivityAt instanceof Date &&
    this.lastActivityAt.getTime() < this.startedAt.getTime()
  ) {
    this.invalidate('lastActivityAt', 'lastActivityAt cannot be earlier than startedAt.');
  }
});

chatbotSessionSchema.pre('save', async function validateCitizenReference() {
  const hasInjected = Boolean(
    this.$locals.userModel || this.$locals.forceReferenceValidation
  );

  if (
    this.$locals.skipReferenceValidation ||
    (mongoose.connection.readyState !== 1 && !hasInjected)
  ) {
    return;
  }

  if (this.citizenId) {
    const UserModel =
      this.$locals.userModel || mongoose.models.User || require('./User');
    const citizenExists = await UserModel.exists({ _id: this.citizenId });
    if (!citizenExists) {
      throw new Error(`Referenced citizen user (${this.citizenId}) does not exist.`);
    }
  }
});

// ---------------------------------------------------------------------------
// Instance Methods
// ---------------------------------------------------------------------------
chatbotSessionSchema.methods.isExpired = function isExpired(now = new Date()) {
  return (
    this.status === 'expired' ||
    !this.isActive ||
    !(this.expiresAt instanceof Date) ||
    this.expiresAt.getTime() <= now.getTime()
  );
};

chatbotSessionSchema.methods.getChronologicalMessages = function getChronologicalMessages() {
  return [...(this.messages || [])].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
};

chatbotSessionSchema.methods.toCitizenSafeJSON = function toCitizenSafeJSON() {
  const plain = this.toObject();
  if (Array.isArray(plain.ragSources)) {
    plain.ragSources = plain.ragSources.map(sanitizeRagSourceForCitizen);
  }
  if (Array.isArray(plain.messages)) {
    plain.messages = plain.messages.map((msg) => {
      if (Array.isArray(msg.ragSources)) {
        return { ...msg, ragSources: msg.ragSources.map(sanitizeRagSourceForCitizen) };
      }
      return msg;
    });
  }
  return plain;
};

// ---------------------------------------------------------------------------
// Static Query & Atomic Mutation Helpers
// ---------------------------------------------------------------------------
function activeSessionFilter(now = new Date(), extraFilter = {}) {
  return {
    ...extraFilter,
    isActive: true,
    status: { $ne: 'expired' },
    expiresAt: { $gt: now },
  };
}

/**
 * Create a new chatbot session with a server-generated sessionId and server-calculated expiresAt.
 * Strips any client-supplied sessionId or expiresAt.
 */
chatbotSessionSchema.statics.createSession = async function createSession(data = {}) {
  const safeData = { ...data };
  delete safeData.sessionId;
  delete safeData.expiresAt;

  const now = new Date();
  const doc = new this({
    ...safeData,
    sessionId: generateSessionId(),
    startedAt: now,
    lastActivityAt: now,
    expiresAt: calculateExpiresAt(now),
  });
  return doc.save();
};

/**
 * Find a non-expired session by sessionId, enforcing citizen ownership unless allowSystemLookup is set.
 */
chatbotSessionSchema.statics.findBySessionId = function findBySessionId(
  sessionId,
  citizenId,
  options = {}
) {
  const filter = activeSessionFilter(options.now || new Date(), {
    sessionId: String(sessionId || '').trim(),
  });

  if (!options.allowSystemLookup) {
    if (!citizenId) {
      filter.isAnonymous = true;
    } else {
      filter.citizenId = citizenId;
    }
  }

  return this.findOne(filter);
};

/**
 * Retrieve active, non-expired sessions for a citizen sorted by most recent activity with pagination.
 */
chatbotSessionSchema.statics.findSessionsByCitizen = function findSessionsByCitizen(
  citizenId,
  options = {}
) {
  const page = Number.isInteger(options.page) && options.page >= 1 ? options.page : 1;
  const rawLimit = Number.isInteger(options.limit) && options.limit >= 1 ? options.limit : 20;
  const limit = Math.min(rawLimit, 100);
  const skip = (page - 1) * limit;

  const filter = options.includeExpired
    ? { citizenId }
    : activeSessionFilter(options.now || new Date(), { citizenId });

  return this.find(filter).sort({ lastActivityAt: -1 }).skip(skip).limit(limit);
};

chatbotSessionSchema.statics.findLatestSessionsByCitizen = function findLatestSessionsByCitizen(
  citizenId,
  limit = 10
) {
  return this.findSessionsByCitizen(citizenId, { page: 1, limit });
};

chatbotSessionSchema.statics.findActiveSessions = function findActiveSessions(options = {}) {
  const page = Number.isInteger(options.page) && options.page >= 1 ? options.page : 1;
  const rawLimit = Number.isInteger(options.limit) && options.limit >= 1 ? options.limit : 20;
  const limit = Math.min(rawLimit, 100);
  const skip = (page - 1) * limit;

  return this.find(activeSessionFilter(options.now || new Date()))
    .sort({ lastActivityAt: -1 })
    .skip(skip)
    .limit(limit);
};

/**
 * Atomically append a user query message to an active, non-expired session.
 * Rejects expired sessions and enforces citizen ownership when citizenId is provided.
 */
chatbotSessionSchema.statics.appendUserMessage = async function appendUserMessage({
  sessionId,
  citizenId,
  queryMessage,
  language,
  timestamp = new Date(),
}) {
  const sanitizedQuery = sanitizeMessageText(queryMessage);
  if (typeof sanitizedQuery !== 'string' || !sanitizedQuery.trim()) {
    throw new Error('queryMessage is required for user messages.');
  }

  const now = timestamp instanceof Date && !Number.isNaN(timestamp.getTime())
    ? timestamp
    : new Date();
  const filter = activeSessionFilter(now, { sessionId });
  if (citizenId) {
    filter.citizenId = citizenId;
  }

  const messagePayload = {
    role: 'user',
    queryMessage: sanitizedQuery,
    timestamp: now,
    status: 'Completed',
    ...(language ? { language } : {}),
  };

  const updated = await this.findOneAndUpdate(
    filter,
    {
      $push: { messages: messagePayload },
      $set: {
        lastActivityAt: now,
        expiresAt: calculateExpiresAt(now),
      },
    },
    { new: true, runValidators: true }
  );

  if (!updated) {
    throw new Error('Active, non-expired chatbot session not found for this citizen.');
  }
  return updated;
};

/**
 * Atomically append an assistant response, increment tokenUsage with $inc,
 * and merge deduplicated ragSources without lost updates under concurrency.
 */
chatbotSessionSchema.statics.appendAssistantResponse = async function appendAssistantResponse({
  sessionId,
  citizenId,
  aiResponse,
  language,
  status = 'Completed',
  tokenUsage,
  ragSources,
  timestamp = new Date(),
}) {
  const sanitizedResponse = sanitizeMessageText(aiResponse);
  if (typeof sanitizedResponse !== 'string' || !sanitizedResponse.trim()) {
    throw new Error('aiResponse is required for assistant messages.');
  }

  let validatedTokens = null;
  if (tokenUsage !== undefined && tokenUsage !== null) {
    const prompt = tokenUsage.promptTokens ?? 0;
    const completion = tokenUsage.completionTokens ?? 0;
    const total =
      tokenUsage.totalTokens !== undefined ? tokenUsage.totalTokens : prompt + completion;

    if (
      !isNonNegativeInteger(prompt) ||
      !isNonNegativeInteger(completion) ||
      !isNonNegativeInteger(total)
    ) {
      throw new Error('tokenUsage fields must be non-negative integers.');
    }
    if (total !== prompt + completion) {
      throw new Error('totalTokens must equal promptTokens + completionTokens.');
    }
    validatedTokens = { promptTokens: prompt, completionTokens: completion, totalTokens: total };
  }

  const normalizedSources = Array.isArray(ragSources)
    ? deduplicateRagSources(ragSources)
    : undefined;

  if (normalizedSources) {
    for (const src of normalizedSources) {
      if (!src || typeof src.documentPath !== 'string' || !src.documentPath.trim()) {
        throw new Error('Each RAG source must include a non-empty documentPath.');
      }
    }
  }

  const now = timestamp instanceof Date && !Number.isNaN(timestamp.getTime())
    ? timestamp
    : new Date();
  const filter = activeSessionFilter(now, { sessionId });
  if (citizenId) {
    filter.citizenId = citizenId;
  }

  const messagePayload = {
    role: 'assistant',
    aiResponse: sanitizedResponse,
    timestamp: now,
    status,
    ...(language ? { language } : {}),
    ...(validatedTokens ? { tokenUsage: validatedTokens } : {}),
    ...(normalizedSources && normalizedSources.length > 0 ? { ragSources: normalizedSources } : {}),
  };

  const updateOp = {
    $push: { messages: messagePayload },
    $set: {
      lastActivityAt: now,
      expiresAt: calculateExpiresAt(now),
    },
  };

  if (validatedTokens) {
    updateOp.$inc = {
      'tokenUsage.promptTokens': validatedTokens.promptTokens,
      'tokenUsage.completionTokens': validatedTokens.completionTokens,
      'tokenUsage.totalTokens': validatedTokens.totalTokens,
    };
  }

  if (normalizedSources && normalizedSources.length > 0) {
    updateOp.$addToSet = {
      ragSources: { $each: normalizedSources },
    };
  }

  const updated = await this.findOneAndUpdate(filter, updateOp, {
    new: true,
    runValidators: true,
  });

  if (!updated) {
    throw new Error('Active, non-expired chatbot session not found for this citizen.');
  }
  return updated;
};

chatbotSessionSchema.statics.generateSessionId = generateSessionId;
chatbotSessionSchema.statics.calculateExpiresAt = calculateExpiresAt;
chatbotSessionSchema.statics.getSessionRetentionDays = getSessionRetentionDays;
chatbotSessionSchema.statics.sanitizeMessageText = sanitizeMessageText;
chatbotSessionSchema.statics.sanitizeRagSourceForCitizen = sanitizeRagSourceForCitizen;
chatbotSessionSchema.statics.deduplicateRagSources = deduplicateRagSources;
chatbotSessionSchema.statics.isSessionExpired = (session, now = new Date()) => {
  if (!session) {
    return true;
  }
  const exp = session.expiresAt ? new Date(session.expiresAt) : null;
  return (
    session.status === 'expired' ||
    session.isActive === false ||
    !exp ||
    Number.isNaN(exp.getTime()) ||
    exp.getTime() <= now.getTime()
  );
};

chatbotSessionSchema.statics.CHATBOT_LANGUAGES = CHATBOT_LANGUAGES;
chatbotSessionSchema.statics.CHATBOT_CHANNELS = CHATBOT_CHANNELS;
chatbotSessionSchema.statics.CHATBOT_SESSION_STATUSES = CHATBOT_SESSION_STATUSES;
chatbotSessionSchema.statics.MESSAGE_ROLES = MESSAGE_ROLES;
chatbotSessionSchema.statics.MESSAGE_STATUSES = MESSAGE_STATUSES;
chatbotSessionSchema.statics.DEFAULT_RETENTION_DAYS = DEFAULT_RETENTION_DAYS;

// ── Foreign Reference Update Validation (TASK-DB-014) ─────────────────────────
const { attachReferenceValidation } = require('../utils/referenceValidator');
attachReferenceValidation(
  chatbotSessionSchema,
  [
    {
      field: 'citizenId',
      ref: 'User',
      code: 'INVALID_USER_REFERENCE',
      label: 'citizen user',
      required: false,
    },
    {
      field: 'ticketId',
      ref: 'Complaint',
      code: 'INVALID_COMPLAINT_REFERENCE',
      label: 'complaint',
      required: false,
    },
  ],
  { attachValidateHook: false, attachUpdateHooks: true }
);

const ChatbotSession =
  mongoose.models.ChatbotSession ||
  mongoose.model('ChatbotSession', chatbotSessionSchema);

module.exports = ChatbotSession;
module.exports.CHATBOT_LANGUAGES = CHATBOT_LANGUAGES;
module.exports.CHATBOT_CHANNELS = CHATBOT_CHANNELS;
module.exports.CHATBOT_SESSION_STATUSES = CHATBOT_SESSION_STATUSES;
module.exports.MESSAGE_ROLES = MESSAGE_ROLES;
module.exports.MESSAGE_STATUSES = MESSAGE_STATUSES;
module.exports.DEFAULT_RETENTION_DAYS = DEFAULT_RETENTION_DAYS;
module.exports.generateSessionId = generateSessionId;
module.exports.calculateExpiresAt = calculateExpiresAt;
module.exports.getSessionRetentionDays = getSessionRetentionDays;
module.exports.sanitizeMessageText = sanitizeMessageText;
module.exports.sanitizeRagSourceForCitizen = sanitizeRagSourceForCitizen;
module.exports.deduplicateRagSources = deduplicateRagSources;
