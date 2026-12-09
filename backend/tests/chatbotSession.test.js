'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const ChatbotSession = require('../models/ChatbotSession');
const ChatbotSessionProxy = require('../src/models/ChatbotSession');

function createBaseSessionData(overrides = {}) {
  return {
    citizenId: new mongoose.Types.ObjectId(),
    language: 'en',
    channel: 'web',
    messages: [
      {
        role: 'user',
        queryMessage: 'How do I apply for a building permit?',
        language: 'en',
      },
      {
        role: 'assistant',
        aiResponse: 'You can submit Form-B online via the SmartCity Portal.',
        language: 'en',
        status: 'Completed',
        ragSources: [
          {
            documentPath: 'kb/permits/building-permit-guide.pdf',
            documentName: 'Building Permit Guide',
            pageNumber: 3,
            chunkId: 'chunk-bp-03',
          },
        ],
      },
    ],
    tokenUsage: {
      promptTokens: 120,
      completionTokens: 45,
      totalTokens: 165,
    },
    ragSources: [
      {
        documentPath: 'kb/permits/building-permit-guide.pdf',
        documentName: 'Building Permit Guide',
        pageNumber: 3,
        chunkId: 'chunk-bp-03',
      },
    ],
    ...overrides,
  };
}

test('1 & 2. ChatbotSession proxy exports identical model and auto-generates unique server sessionId', async () => {
  assert.equal(ChatbotSessionProxy, ChatbotSession);
  assert.equal(ChatbotSession.collection.name, 'chatbot_sessions');
  assert.equal(ChatbotSession.schema.get('strict'), true);

  const sessionA = new ChatbotSession(createBaseSessionData());
  const sessionB = new ChatbotSession(createBaseSessionData());

  await sessionA.validate();
  await sessionB.validate();

  assert.ok(sessionA.sessionId.startsWith('CHAT-'));
  assert.ok(sessionB.sessionId.startsWith('CHAT-'));
  assert.notEqual(sessionA.sessionId, sessionB.sessionId);
  assert.equal(sessionA.isActive, true);
  assert.equal(sessionA.status, 'active');
});

test('3 & 4. Validates citizen User reference and rejects missing required fields', async () => {
  const missingCitizen = new ChatbotSession({ language: 'en' });
  await assert.rejects(() => missingCitizen.validate(), /citizenId is required/i);

  const invalidCitizen = new ChatbotSession({ citizenId: 'not-an-objectid' });
  await assert.rejects(() => invalidCitizen.validate(), /Cast to ObjectId failed|citizenId/i);

  const anonymousDoc = new ChatbotSession({ isAnonymous: true, language: 'ml' });
  await anonymousDoc.validate();
  assert.equal(anonymousDoc.citizenId, undefined);

  const missingUserDoc = new ChatbotSession(createBaseSessionData());
  missingUserDoc.$locals.userModel = { exists: async () => null };
  await assert.rejects(
    () => ChatbotSession.schema.s.hooks.execPre('save', missingUserDoc),
    /does not exist/i
  );

  const validUserDoc = new ChatbotSession(createBaseSessionData());
  validUserDoc.$locals.userModel = { exists: async () => ({ _id: validUserDoc.citizenId }) };
  await ChatbotSession.schema.s.hooks.execPre('save', validUserDoc);
});

test('5, 6, 7 & 8. Validates message roles, role-specific fields, and preserves Malayalam Unicode + sanitizes credentials', async () => {
  const malayalamQuery = 'വാട്ടർ കണക്ഷൻ അപേക്ഷ എങ്ങനെ സമർപ്പിക്കാം? (സ്മാർട്ട് സിറ്റി)';
  const malayalamReply = 'നിങ്ങൾക്ക് ഓൺലൈൻ പോർട്ടലിലൂടെ അപേക്ഷ സമർപ്പിക്കാവുന്നതാണ്.';

  const bilingualSession = new ChatbotSession(
    createBaseSessionData({
      language: 'ml',
      messages: [
        { role: 'user', queryMessage: `  ${malayalamQuery}  `, language: 'ml' },
        { role: 'assistant', aiResponse: malayalamReply, language: 'ml' },
        {
          role: 'system',
          queryMessage: 'Session context reset with password=SuperSecret123 Bearer abcdefghijklmnop',
        },
      ],
    })
  );

  await bilingualSession.validate();
  assert.equal(bilingualSession.messages[0].queryMessage, malayalamQuery);
  assert.equal(bilingualSession.messages[1].aiResponse, malayalamReply);
  assert.match(bilingualSession.messages[2].queryMessage, /password=\[REDACTED\]/);
  assert.match(bilingualSession.messages[2].queryMessage, /Bearer \[REDACTED_TOKEN\]/);

  const userWithoutQuery = new ChatbotSession(
    createBaseSessionData({
      messages: [{ role: 'user', aiResponse: 'wrong field' }],
    })
  );
  await assert.rejects(() => userWithoutQuery.validate(), /queryMessage is required/i);

  const assistantWithoutReply = new ChatbotSession(
    createBaseSessionData({
      messages: [{ role: 'assistant', queryMessage: 'wrong field' }],
    })
  );
  await assert.rejects(() => assistantWithoutReply.validate(), /aiResponse is required/i);

  const invalidRole = new ChatbotSession(
    createBaseSessionData({
      messages: [{ role: 'moderator', queryMessage: 'hello' }],
    })
  );
  await assert.rejects(() => invalidRole.validate(), /Message role must be one of/i);
});

test('9, 10 & 11. Validates non-negative integer token counts and totalTokens sum consistency', async () => {
  const autoSumSession = new ChatbotSession(
    createBaseSessionData({
      tokenUsage: { promptTokens: 40, completionTokens: 60 },
    })
  );
  await autoSumSession.validate();
  assert.equal(autoSumSession.tokenUsage.totalTokens, 100);

  const negativeTokens = new ChatbotSession(
    createBaseSessionData({
      tokenUsage: { promptTokens: -5, completionTokens: 10, totalTokens: 5 },
    })
  );
  await assert.rejects(() => negativeTokens.validate(), /non-negative integer/i);

  const fractionalTokens = new ChatbotSession(
    createBaseSessionData({
      tokenUsage: { promptTokens: 10.5, completionTokens: 4, totalTokens: 14.5 },
    })
  );
  await assert.rejects(() => fractionalTokens.validate(), /non-negative integer/i);

  const mismatchedTotal = new ChatbotSession(
    createBaseSessionData({
      tokenUsage: { promptTokens: 20, completionTokens: 30, totalTokens: 99 },
    })
  );
  await assert.rejects(() => mismatchedTotal.validate(), /totalTokens must equal/i);
});

test('12 & 13. Stores multiple deduplicated RAG sources, rejects empty paths, and masks private filesystem paths', async () => {
  const multiRagSession = new ChatbotSession(
    createBaseSessionData({
      ragSources: [
        { documentPath: 'kb/property-tax.pdf', documentName: 'Property Tax Manual', pageNumber: 2, chunkId: 'c1' },
        { documentPath: 'kb/property-tax.pdf', documentName: 'Property Tax Manual', pageNumber: 2, chunkId: 'c1' },
        { documentPath: '/var/app/private/internal-memo.pdf', documentName: 'Internal Memo', pageNumber: 1, chunkId: 'c2' },
      ],
    })
  );
  await multiRagSession.validate();
  assert.equal(multiRagSession.ragSources.length, 2);

  const citizenView = multiRagSession.toCitizenSafeJSON();
  assert.equal(citizenView.ragSources[0].documentPath, 'kb/property-tax.pdf');
  assert.equal(citizenView.ragSources[1].documentPath, '[INTERNAL_DOCUMENT:internal-memo.pdf]');

  const emptyPath = new ChatbotSession(
    createBaseSessionData({
      ragSources: [{ documentPath: '   ', documentName: 'Empty' }],
    })
  );
  await assert.rejects(() => emptyPath.validate(), /documentPath/i);

  const traversalPath = new ChatbotSession(
    createBaseSessionData({
      ragSources: [{ documentPath: '../../etc/passwd' }],
    })
  );
  await assert.rejects(() => traversalPath.validate(), /documentPath/i);
});

test('14, 15, 16, 18, 19, 20 & 21. Enforces ownership, expiry filtering, chronological sort, pagination, and TTL/standard indexes', async () => {
  const citizenA = new mongoose.Types.ObjectId();
  const citizenB = new mongoose.Types.ObjectId();

  // Check indexes including TTL expireAfterSeconds: 0
  const indexes = ChatbotSession.schema.indexes();
  const findIdx = (keys) =>
    indexes.find(([fields]) => JSON.stringify(fields) === JSON.stringify(keys));

  const sessionIdx = findIdx({ sessionId: 1 });
  assert.ok(sessionIdx && sessionIdx[1].unique === true);

  assert.ok(findIdx({ citizenId: 1 }));
  assert.ok(findIdx({ lastActivityAt: -1 }));
  assert.ok(findIdx({ citizenId: 1, lastActivityAt: -1 }));

  const ttlIdx = findIdx({ expiresAt: 1 });
  assert.ok(ttlIdx && ttlIdx[1].expireAfterSeconds === 0);

  // Verify retention calculation honors env override and defaults to 180 days (6 months)
  const prevRetention = process.env.CHATBOT_SESSION_RETENTION_DAYS;
  try {
    delete process.env.CHATBOT_SESSION_RETENTION_DAYS;
    assert.equal(ChatbotSession.getSessionRetentionDays(), 180);

    process.env.CHATBOT_SESSION_RETENTION_DAYS = '30';
    const baseTime = new Date('2026-12-01T00:00:00.000Z');
    const exp = ChatbotSession.calculateExpiresAt(baseTime);
    assert.equal(exp.toISOString(), '2026-12-31T00:00:00.000Z');
  } finally {
    if (prevRetention === undefined) {
      delete process.env.CHATBOT_SESSION_RETENTION_DAYS;
    } else {
      process.env.CHATBOT_SESSION_RETENTION_DAYS = prevRetention;
    }
  }

  // Ownership & expiration filter verification
  const now = new Date('2026-12-09T12:00:00.000Z');
  const queryA = ChatbotSession.findBySessionId('CHAT-123', citizenA, { now });
  const filterA = queryA.getFilter();
  assert.equal(filterA.sessionId, 'CHAT-123');
  assert.equal(String(filterA.citizenId), String(citizenA));
  assert.equal(filterA.isActive, true);
  assert.deepEqual(filterA.status, { $ne: 'expired' });
  assert.deepEqual(filterA.expiresAt, { $gt: now });

  // Citizen B cannot match Citizen A's query filter
  assert.notEqual(String(filterA.citizenId), String(citizenB));

  // Expired session detection helper
  const expiredDoc = new ChatbotSession(createBaseSessionData());
  expiredDoc.expiresAt = new Date(Date.now() - 60000);
  assert.equal(expiredDoc.isExpired(), true);

  // Chronological message ordering
  const unsorted = new ChatbotSession(
    createBaseSessionData({
      messages: [
        { role: 'assistant', aiResponse: 'Second', timestamp: new Date('2026-12-09T10:05:00Z') },
        { role: 'user', queryMessage: 'First', timestamp: new Date('2026-12-09T10:00:00Z') },
      ],
    })
  );
  const ordered = unsorted.getChronologicalMessages();
  assert.equal(ordered[0].queryMessage, 'First');
  assert.equal(ordered[1].aiResponse, 'Second');

  // Pagination & sorting
  const paginatedQuery = ChatbotSession.findSessionsByCitizen(citizenA, { page: 2, limit: 15, now });
  assert.deepEqual(paginatedQuery.getOptions().sort, { lastActivityAt: -1 });
  assert.equal(paginatedQuery.getOptions().skip, 15);
  assert.equal(paginatedQuery.getOptions().limit, 15);
});

test('17, 19 & 22. Concurrent message additions atomically update messages, lastActivityAt, tokenUsage, and reject expired/unauthorized sessions', async () => {
  const ownerId = new mongoose.Types.ObjectId();
  const otherCitizenId = new mongoose.Types.ObjectId();
  const store = {
    sessionId: 'CHAT-CONCURRENT-001',
    citizenId: ownerId,
    isActive: true,
    status: 'active',
    startedAt: new Date('2026-12-09T09:00:00.000Z'),
    lastActivityAt: new Date('2026-12-09T09:00:00.000Z'),
    expiresAt: new Date(Date.now() + 86400000),
    messages: [],
    tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    ragSources: [],
  };

  const originalFindOneAndUpdate = ChatbotSession.findOneAndUpdate;
  ChatbotSession.findOneAndUpdate = async (filter, update) => {
    const matchesOwner = !filter.citizenId || String(filter.citizenId) === String(store.citizenId);
    const notExpired = !filter.expiresAt?.$gt || store.expiresAt > filter.expiresAt.$gt;
    const isActiveMatch = filter.isActive === undefined || store.isActive === filter.isActive;
    if (filter.sessionId !== store.sessionId || !matchesOwner || !notExpired || !isActiveMatch) {
      return null;
    }

    if (update.$push?.messages) {
      store.messages.push(update.$push.messages);
    }
    if (update.$set) {
      Object.assign(store, update.$set);
    }
    if (update.$inc) {
      store.tokenUsage.promptTokens += update.$inc['tokenUsage.promptTokens'] || 0;
      store.tokenUsage.completionTokens += update.$inc['tokenUsage.completionTokens'] || 0;
      store.tokenUsage.totalTokens += update.$inc['tokenUsage.totalTokens'] || 0;
    }
    if (update.$addToSet?.ragSources?.$each) {
      store.ragSources.push(...update.$addToSet.ragSources.$each);
    }
    return store;
  };

  try {
    await Promise.all([
      ChatbotSession.appendUserMessage({
        sessionId: store.sessionId,
        citizenId: ownerId,
        queryMessage: 'Where is my tax receipt?',
        language: 'en',
      }),
      ChatbotSession.appendAssistantResponse({
        sessionId: store.sessionId,
        citizenId: ownerId,
        aiResponse: 'Tax receipts are downloadable from Citizen Services.',
        language: 'en',
        tokenUsage: { promptTokens: 30, completionTokens: 20 },
        ragSources: [{ documentPath: 'kb/tax-receipts.pdf', documentName: 'Tax Guide' }],
      }),
      ChatbotSession.appendAssistantResponse({
        sessionId: store.sessionId,
        citizenId: ownerId,
        aiResponse: 'നികുതി രസീത് പോർട്ടലിൽ നിന്ന് ഡൗൺലോഡ് ചെയ്യാം.',
        language: 'ml',
        tokenUsage: { promptTokens: 50, completionTokens: 40 },
      }),
    ]);

    assert.equal(store.messages.length, 3);
    assert.equal(store.tokenUsage.promptTokens, 80);
    assert.equal(store.tokenUsage.completionTokens, 60);
    assert.equal(store.tokenUsage.totalTokens, 140);
    assert.ok(store.lastActivityAt > store.startedAt);

    // Unauthorized citizen rejected
    await assert.rejects(
      () =>
        ChatbotSession.appendUserMessage({
          sessionId: store.sessionId,
          citizenId: otherCitizenId,
          queryMessage: 'Unauthorized hijack attempt',
        }),
      /Active, non-expired chatbot session not found/i
    );

    // Expired session rejected even before MongoDB TTL monitor removes it
    store.expiresAt = new Date(Date.now() - 1000);
    await assert.rejects(
      () =>
        ChatbotSession.appendUserMessage({
          sessionId: store.sessionId,
          citizenId: ownerId,
          queryMessage: 'Message after expiration',
        }),
      /Active, non-expired chatbot session not found/i
    );
  } finally {
    ChatbotSession.findOneAndUpdate = originalFindOneAndUpdate;
  }
});
