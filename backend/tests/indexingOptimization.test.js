'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const User = require('../models/User');
const FileTracking = require('../models/FileTracking');
const Complaint = require('../models/Complaint');
const ComplaintAssignment = require('../models/ComplaintAssignment');
const Attendance = require('../models/Attendance');
const Notification = require('../models/Notification');
const AuditLog = require('../models/AuditLog');
const ChatbotSession = require('../models/ChatbotSession');

const {
  summarizeSchemaIndexes,
  checkDuplicateUniqueKeys,
  ensureAllIndexes,
} = require('../seed/ensureIndexes');

function findIndex(model, keyObj) {
  return model.schema
    .indexes()
    .find(([fields]) => JSON.stringify(fields) === JSON.stringify(keyObj));
}

test('1, 2 & 3. User email unique index, normalization, and E11000 duplicate handling', () => {
  assert.equal(User.schema.path('email').options.unique, true);

  const u = new User({
    name: 'Citizen Zero',
    email: '  CITIZEN.TEST@Kottakkal.Gov.In  ',
    passwordHash: '$2b$12$123456789012345678901u12345678901234567890123456789012',
    role: new mongoose.Types.ObjectId(),
  });
  assert.equal(u.email, 'citizen.test@kottakkal.gov.in');

  const postHooks = User.schema.s.hooks._posts.get('save') || [];
  const dupHandler = postHooks.find((h) => h.fn && h.fn.length >= 3);
  assert.ok(dupHandler, 'User model must have E11000 post error handler');

  let mappedErr = null;
  const rawDup = Object.assign(new Error('E11000 dup key on email'), {
    name: 'MongoServerError',
    code: 11000,
    keyPattern: { email: 1 },
  });
  dupHandler.fn(rawDup, null, (err) => {
    mappedErr = err;
  });
  assert.match(mappedErr.message, /email already exists/i);
});

test('4 & 5. FileTracking trackingNumber unique index and E11000 duplicate rejection', () => {
  assert.equal(FileTracking.schema.path('trackingNumber').options.unique, true);
  assert.ok(findIndex(FileTracking, { relatedComplaint: 1 }));

  const postHooks = FileTracking.schema.s.hooks._posts.get('save') || [];
  const dupHandler = postHooks.find((h) => h.fn && h.fn.length >= 3);
  assert.ok(dupHandler, 'FileTracking model must handle E11000 duplicate key errors');

  let mappedErr = null;
  const rawDup = Object.assign(new Error('E11000 dup key on trackingNumber'), {
    name: 'MongoServerError',
    code: 11000,
    keyPattern: { trackingNumber: 1 },
  });
  dupHandler.fn(rawDup, null, (err) => {
    mappedErr = err;
  });
  assert.match(mappedErr.message, /trackingNumber|already exists/i);
});

test('6 & 7. Complaint and Attendance 2dsphere sparse indexes exist and optional Attendance omits location cleanly', async () => {
  const complaintGeoIdx = findIndex(Complaint, { location: '2dsphere' });
  assert.ok(complaintGeoIdx, 'Complaint must define { location: "2dsphere" } index');
  assert.equal(complaintGeoIdx[1].sparse, true);

  const attendanceGeoIdx = findIndex(Attendance, { location: '2dsphere' });
  assert.ok(attendanceGeoIdx, 'Attendance must define { location: "2dsphere" } index');
  assert.equal(attendanceGeoIdx[1].sparse, true);

  // Manual attendance without GPS coordinates must still validate and omit location
  const manualAttendance = new Attendance({
    employeeId: new mongoose.Types.ObjectId(),
    punchIn: new Date(Date.now() - 3600 * 1000),
    verificationType: 'device_card',
    biometricConsent: false,
  });
  await manualAttendance.validate();
  assert.equal(manualAttendance.location, undefined);
});

test('8, 9, 10 & 11. Enforces GeoJSON [longitude, latitude] ordering and rejects invalid coordinates', async () => {
  const userId = new mongoose.Types.ObjectId();

  // Canonical GeoJSON Point
  const complaintGeo = new Complaint({
    category: 'Streetlights',
    description: 'Streetlight out near Kottakkal bus stand junction.',
    createdBy: userId,
    location: { type: 'Point', coordinates: [76.2673, 9.9312] },
  });
  await complaintGeo.validate();
  assert.equal(complaintGeo.location.type, 'Point');
  assert.deepEqual(complaintGeo.location.coordinates, [76.2673, 9.9312]);
  assert.equal(complaintGeo.location.longitude, 76.2673);
  assert.equal(complaintGeo.location.latitude, 9.9312);

  // Legacy { latitude, longitude } normalizes to longitude-first GeoJSON
  const attendanceLegacy = new Attendance({
    employeeId: userId,
    punchIn: new Date(Date.now() - 3600 * 1000),
    verificationType: 'face',
    biometricConsent: true,
    location: { latitude: 10.998, longitude: 75.991 },
  });
  await attendanceLegacy.validate();
  assert.equal(attendanceLegacy.location.type, 'Point');
  assert.deepEqual(attendanceLegacy.location.coordinates, [75.991, 10.998]);

  const invalidGeoLocations = [
    { type: 'Point', coordinates: [-180.5, 10] }, // bad longitude
    { type: 'Point', coordinates: [180.5, 10] },
    { type: 'Point', coordinates: [76.2, -90.5] }, // bad latitude
    { type: 'Point', coordinates: [76.2, 90.5] },
    { type: 'Point', coordinates: [76.2] }, // only 1 element
    { type: 'Point', coordinates: [76.2, 9.9, 12] }, // 3 elements
    { type: 'Polygon', coordinates: [76.2, 9.9] }, // wrong GeoJSON type
    { type: 'Point', coordinates: [Number.NaN, 9.9] },
  ];

  for (const badLocation of invalidGeoLocations) {
    const c = new Complaint({
      category: 'Roads',
      description: 'Road pothole reported near municipal market entrance.',
      createdBy: userId,
      location: badLocation,
    });
    await assert.rejects(() => c.validate());
  }
});

test('12. Geospatial query helpers build valid $nearSphere, $centerSphere, and $geoWithin queries', () => {
  const nearQ = Complaint.findNear(76.2673, 9.9312, 2500, { status: 'Open' });
  const nearFilter = nearQ.getFilter();
  assert.equal(nearFilter.status, 'Open');
  assert.deepEqual(nearFilter.location.$nearSphere.$geometry, {
    type: 'Point',
    coordinates: [76.2673, 9.9312],
  });
  assert.equal(nearFilter.location.$nearSphere.$maxDistance, 2500);

  const radiusQ = Complaint.findWithinRadius(76.2673, 9.9312, 1000);
  assert.deepEqual(radiusQ.getFilter().location.$geoWithin.$centerSphere[0], [76.2673, 9.9312]);

  const polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [75.9, 10.9],
        [76.1, 10.9],
        [76.1, 11.1],
        [75.9, 11.1],
        [75.9, 10.9],
      ],
    ],
  };
  const polyQ = Complaint.findWithinGeometry(polygon, { category: 'Water Supply' });
  assert.equal(polyQ.getFilter().category, 'Water Supply');
  assert.deepEqual(polyQ.getFilter().location.$geoWithin.$geometry, polygon);

  const attNearQ = Attendance.findNear(75.991, 10.998, 250);
  assert.deepEqual(attNearQ.getFilter().location.$nearSphere.$geometry.coordinates, [75.991, 10.998]);
  assert.equal(attNearQ.getFilter().location.$nearSphere.$maxDistance, 250);

  assert.throws(() => Complaint.findNear(200, 10), /Longitude must be between -180 and 180/);
  assert.throws(() => Complaint.findNear(76, 100), /Latitude must be between -90 and 90/);
});

test('13, 14, 15 & 16. Preserves compound, TTL, audit, and chatbot indexes with zero duplicates across all models', () => {
  assert.ok(findIndex(Complaint, { createdBy: 1, status: 1, createdAt: -1 }));
  assert.ok(findIndex(ComplaintAssignment, { assignedTo: 1, status: 1, assignedAt: -1 }));
  assert.ok(findIndex(Attendance, { employeeId: 1, punchIn: -1 }));
  assert.ok(findIndex(Notification, { userId: 1, isRead: 1, createdAt: -1 }));
  assert.ok(findIndex(AuditLog, { operator: 1, timestamp: -1 }));
  assert.ok(findIndex(ChatbotSession, { citizenId: 1, lastActivityAt: -1 }));

  const ttlIdx = findIndex(ChatbotSession, { expiresAt: 1 });
  assert.ok(ttlIdx && ttlIdx[1].expireAfterSeconds === 0, 'ChatbotSession TTL index must remain intact');

  // Verify zero duplicate key signatures across every SmartCity schema (fixed User.js duplicates)
  const summaries = summarizeSchemaIndexes();
  assert.equal(summaries.length, 12);
  for (const summary of summaries) {
    assert.deepEqual(
      summary.duplicates,
      [],
      `${summary.modelName} (${summary.collection}) has duplicate index definitions: ${summary.duplicates.join(', ')}`
    );
  }
});

test('ensureAllIndexes aborts cleanly before creating unique indexes when duplicate values exist', async () => {
  const mockModels = [
    {
      modelName: 'User',
      collection: {
        name: 'users',
        aggregate: () => ({
          toArray: async () => [{ _id: 'dup@smartcity.gov', count: 2 }],
        }),
      },
      createIndexes: async () => {
        throw new Error('createIndexes should not run when duplicates exist');
      },
    },
  ];

  const conflicts = await checkDuplicateUniqueKeys(mockModels);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].field, 'email');

  await assert.rejects(
    () =>
      ensureAllIndexes({
        existingConnection: true,
        models: mockModels,
      }),
    /Duplicate records exist/
  );
});
