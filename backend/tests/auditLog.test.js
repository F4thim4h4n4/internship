'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const AuditLog = require('../models/AuditLog');
const AuditLogProxy = require('../src/models/AuditLog');

function createBaseAuditPayload(overrides = {}) {
  return {
    operator: new mongoose.Types.ObjectId(),
    action: 'CREATE',
    endpoint: '/api/complaints',
    method: 'POST',
    ipAddress: '192.168.1.42',
    userAgent: 'SmartCityTestClient/1.0',
    eventPayload: {
      resourceId: 'cmp-001',
      status: 'Open',
    },
    ...overrides,
  };
}

test('AuditLog proxy exports identical Mongoose model', () => {
  assert.equal(AuditLogProxy, AuditLog);
  assert.equal(AuditLog.collection.name, 'audit_logs');
  assert.equal(AuditLog.schema.get('timestamps'), false);
  assert.equal(AuditLog.schema.get('strict'), true);
});

test('accepts valid operator audit log with IPv4 and IPv6 addresses', async () => {
  const ipv4Doc = new AuditLog(createBaseAuditPayload({ ipAddress: '::ffff:10.0.0.15' }));
  await ipv4Doc.validate();
  assert.equal(ipv4Doc.ipAddress, '10.0.0.15');
  assert.ok(ipv4Doc.timestamp instanceof Date);
  assert.equal(ipv4Doc.isSystemEvent, false);

  const ipv6Doc = new AuditLog(
    createBaseAuditPayload({ ipAddress: '2001:0db8:85a3:0000:0000:8a2e:0370:7334' })
  );
  await ipv6Doc.validate();
  assert.equal(ipv6Doc.ipAddress, '2001:0db8:85a3:0000:0000:8a2e:0370:7334');
});

test('allows system-generated audit events without operator when isSystemEvent is true', async () => {
  const doc = new AuditLog({
    isSystemEvent: true,
    action: 'SYSTEM_EVENT',
    endpoint: '/internal/scheduler/attendance-sync',
    method: 'POST',
    ipAddress: '127.0.0.1',
    eventPayload: { processedCount: 12 },
  });

  await doc.validate();
  assert.equal(doc.operator, undefined);
  assert.equal(doc.isSystemEvent, true);
});

test('rejects missing operator on non-system events and invalid field values', async () => {
  const missingOperator = new AuditLog({
    action: 'LOGIN',
    endpoint: '/api/auth/login',
    method: 'POST',
    ipAddress: '127.0.0.1',
  });
  await assert.rejects(() => missingOperator.validate(), /operator is required/i);

  const invalidAction = new AuditLog(createBaseAuditPayload({ action: 'invalid action!' }));
  await assert.rejects(() => invalidAction.validate(), /action must be an uppercase/i);

  const invalidEndpoint = new AuditLog(
    createBaseAuditPayload({ endpoint: 'api/complaints?token=secret' })
  );
  await assert.rejects(() => invalidEndpoint.validate(), /endpoint must start with "\/"/i);

  const invalidMethod = new AuditLog(createBaseAuditPayload({ method: 'TRACE' }));
  await assert.rejects(() => invalidMethod.validate(), /method must be one of/i);

  const invalidIp = new AuditLog(createBaseAuditPayload({ ipAddress: 'not-an-ip' }));
  await assert.rejects(() => invalidIp.validate(), /ipAddress must be a valid/i);

  const oversizedUserAgent = new AuditLog(
    createBaseAuditPayload({ userAgent: 'x'.repeat(513) })
  );
  await assert.rejects(() => oversizedUserAgent.validate(), /userAgent cannot exceed/i);
});

test('sanitizes sensitive keys, inline data URIs, and binary buffers in eventPayload', () => {
  const doc = new AuditLog(
    createBaseAuditPayload({
      eventPayload: {
        complaintId: '65f000000000000000000001',
        password: 'PlainTextPassword123!',
        passwordHash: '$2b$12$hash',
        accessToken: 'jwt.header.sig',
        apiKey: 'sk-live-12345',
        aadhaarNumber: '1234-5678-9012',
        faceEmbedding: [0.12, 0.34],
        nested: {
          authorization: 'Bearer secret',
          attachmentPreview: 'data:image/png;base64,iVBORw0KGgo=',
          uploadedBytes: Buffer.from('binary-bytes'),
          changedFields: ['status', 'department'],
        },
      },
    })
  );

  assert.equal(doc.eventPayload.complaintId, '65f000000000000000000001');
  assert.equal(doc.eventPayload.password, '[REDACTED]');
  assert.equal(doc.eventPayload.passwordHash, '[REDACTED]');
  assert.equal(doc.eventPayload.accessToken, '[REDACTED]');
  assert.equal(doc.eventPayload.apiKey, '[REDACTED]');
  assert.equal(doc.eventPayload.aadhaarNumber, '[REDACTED]');
  assert.equal(doc.eventPayload.faceEmbedding, '[REDACTED]');
  assert.equal(doc.eventPayload.nested.authorization, '[REDACTED]');
  assert.equal(doc.eventPayload.nested.attachmentPreview, '[REDACTED_DATA_URI]');
  assert.equal(doc.eventPayload.nested.uploadedBytes, '[REDACTED_BINARY]');
  assert.deepEqual(doc.eventPayload.nested.changedFields, ['status', 'department']);
});

test('extractClientIp ignores spoofed x-forwarded-for headers and uses Express req.ip', () => {
  const ipFromTrustedReq = AuditLog.extractClientIp({
    ip: '::ffff:203.0.113.10',
    headers: { 'x-forwarded-for': '1.2.3.4' },
  });
  assert.equal(ipFromTrustedReq, '203.0.113.10');

  const fallbackUnknown = AuditLog.extractClientIp({
    headers: { 'x-forwarded-for': '1.2.3.4' },
  });
  assert.equal(fallbackUnknown, 'unknown');
});

test('strict schema mode drops unknown fields and schema fields are marked immutable', () => {
  const doc = new AuditLog(
    createBaseAuditPayload({
      unexpectedSecret: 'should-be-stripped',
    })
  );
  assert.equal(doc.get('unexpectedSecret'), undefined);

  for (const fieldName of [
    'operator',
    'isSystemEvent',
    'action',
    'endpoint',
    'method',
    'timestamp',
    'eventPayload',
    'ipAddress',
    'userAgent',
    'correlationId',
  ]) {
    assert.equal(
      AuditLog.schema.path(fieldName).options.immutable,
      true,
      `${fieldName} must be immutable`
    );
  }
});

test('pre-save hook rejects updates to existing documents and validates operator existence', async () => {
  const existingDoc = new AuditLog(createBaseAuditPayload());
  existingDoc.isNew = false;

  await assert.rejects(
    () => AuditLog.schema.s.hooks.execPre('save', existingDoc),
    (err) => err.name === 'ImmutableAuditLogError' && /append-only/i.test(err.message)
  );

  const missingUserDoc = new AuditLog(createBaseAuditPayload());
  missingUserDoc.$locals.userModel = {
    exists: async () => null,
  };
  await assert.rejects(
    () => AuditLog.schema.s.hooks.execPre('save', missingUserDoc),
    /does not exist/i
  );

  const validUserDoc = new AuditLog(createBaseAuditPayload());
  validUserDoc.$locals.userModel = {
    exists: async () => ({ _id: validUserDoc.operator }),
  };
  await AuditLog.schema.s.hooks.execPre('save', validUserDoc);
});

test('blocks all update, replace, and delete operations via query and document middleware', async () => {
  const id = new mongoose.Types.ObjectId();

  await assert.rejects(
    () => AuditLog.updateOne({ _id: id }, { action: 'DELETE' }).exec(),
    (err) => err.name === 'ImmutableAuditLogError' && /updateOne/i.test(err.message)
  );
  await assert.rejects(
    () => AuditLog.updateMany({}, { action: 'DELETE' }).exec(),
    (err) => err.name === 'ImmutableAuditLogError' && /updateMany/i.test(err.message)
  );
  await assert.rejects(
    () => AuditLog.findOneAndUpdate({ _id: id }, { action: 'DELETE' }).exec(),
    (err) => err.name === 'ImmutableAuditLogError' && /findOneAndUpdate/i.test(err.message)
  );
  await assert.rejects(
    () => AuditLog.findByIdAndUpdate(id, { action: 'DELETE' }).exec(),
    (err) => err.name === 'ImmutableAuditLogError' && /findOneAndUpdate/i.test(err.message)
  );
  await assert.rejects(
    () => AuditLog.replaceOne({ _id: id }, createBaseAuditPayload()).exec(),
    (err) => err.name === 'ImmutableAuditLogError' && /replaceOne/i.test(err.message)
  );
  await assert.rejects(
    () => AuditLog.findOneAndReplace({ _id: id }, createBaseAuditPayload()).exec(),
    (err) => err.name === 'ImmutableAuditLogError' && /findOneAndReplace/i.test(err.message)
  );
  await assert.rejects(
    () => AuditLog.deleteOne({ _id: id }).exec(),
    (err) => err.name === 'ImmutableAuditLogError' && /deleteOne/i.test(err.message)
  );
  await assert.rejects(
    () => AuditLog.deleteMany({}).exec(),
    (err) => err.name === 'ImmutableAuditLogError' && /deleteMany/i.test(err.message)
  );
  await assert.rejects(
    () => AuditLog.findOneAndDelete({ _id: id }).exec(),
    (err) => err.name === 'ImmutableAuditLogError' && /findOneAndDelete/i.test(err.message)
  );
  await assert.rejects(
    () => AuditLog.findByIdAndDelete(id).exec(),
    (err) => err.name === 'ImmutableAuditLogError' && /findOneAndDelete/i.test(err.message)
  );
  await assert.rejects(
    () =>
      AuditLog.schema.s.hooks.execPre(
        'findOneAndRemove',
        AuditLog.findOne({ _id: id })
      ),
    (err) => err.name === 'ImmutableAuditLogError' && /findOneAndRemove/i.test(err.message)
  );

  const doc = new AuditLog(createBaseAuditPayload());
  await assert.rejects(
    () => doc.deleteOne(),
    (err) => err.name === 'ImmutableAuditLogError' && /cannot be deleted/i.test(err.message)
  );
});

test('defines required indexes and static query helpers build expected queries', () => {
  const indexes = AuditLog.schema.indexes();
  const hasIndex = (keys) =>
    indexes.some(([fields]) => JSON.stringify(fields) === JSON.stringify(keys));

  assert.ok(hasIndex({ operator: 1, timestamp: -1 }));
  assert.ok(hasIndex({ action: 1, timestamp: -1 }));
  assert.ok(hasIndex({ endpoint: 1, method: 1, timestamp: -1 }));
  assert.ok(hasIndex({ timestamp: -1 }));
  assert.ok(hasIndex({ ipAddress: 1, timestamp: -1 }));
  assert.ok(hasIndex({ correlationId: 1 }));

  const operatorId = new mongoose.Types.ObjectId();
  const opQuery = AuditLog.findByOperator(operatorId, { limit: 15 });
  assert.equal(String(opQuery.getFilter().operator), String(operatorId));
  assert.deepEqual(opQuery.getOptions().sort, { timestamp: -1 });
  assert.equal(opQuery.getOptions().limit, 15);

  const actionQuery = AuditLog.findByAction('login');
  assert.equal(actionQuery.getFilter().action, 'LOGIN');

  const endpointQuery = AuditLog.findByEndpoint('/api/complaints', 'post');
  assert.equal(endpointQuery.getFilter().endpoint, '/api/complaints');
  assert.equal(endpointQuery.getFilter().method, 'POST');

  const start = new Date('2026-12-01T00:00:00.000Z');
  const end = new Date('2026-12-09T23:59:59.999Z');
  const rangeQuery = AuditLog.findByDateRange(start, end, { action: 'LOGIN' });
  assert.equal(rangeQuery.getFilter().action, 'LOGIN');
  assert.deepEqual(rangeQuery.getFilter().timestamp, { $gte: start, $lte: end });
});
