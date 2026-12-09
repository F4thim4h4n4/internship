'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const User = require('../models/User');
const Complaint = require('../models/Complaint');
const Attendance = require('../models/Attendance');
const errorHandler = require('../middleware/errorHandler');

const {
  validateIndianMobile,
  validateEmail,
  validateLatitude,
  validateLongitude,
  validateCoordinates,
  validateWithinMunicipalBoundary,
  validateSanitizedText,
} = require('../utils/validators');

const VALID_ROLE_ID = new mongoose.Types.ObjectId();
const VALID_USER_ID = new mongoose.Types.ObjectId();
const SAMPLE_HASH = '$2b$12$123456789012345678901u12345678901234567890123456789012';

test('1. Mobile number validation accepts valid Indian prefixes and rejects invalid numbers', async () => {
  // Utility tests
  assert.equal(validateIndianMobile('9876543210', { required: true }).valid, true);
  assert.equal(validateIndianMobile('6123456789', { required: true }).valid, true);

  for (const badMobile of ['1234567890', '987654321', '98765432101', '98765abc10', '+919876543210']) {
    const res = validateIndianMobile(badMobile, { required: true });
    assert.equal(res.valid, false, `Expected invalid for "${badMobile}"`);
    assert.equal(res.message, 'Please enter a valid 10-digit Indian mobile number.');
  }

  // Empty handling depends on required configuration
  assert.equal(validateIndianMobile('', { required: false }).valid, true);
  assert.equal(validateIndianMobile('', { required: true }).valid, false);

  // User model integration (`phone` and `mobileNumber` virtual alias)
  const validUser = new User({
    name: 'Ravi Kumar',
    email: 'ravi.kumar@example.org',
    passwordHash: SAMPLE_HASH,
    role: VALID_ROLE_ID,
    mobileNumber: '  9876543210  ',
  });
  await validUser.validate();
  assert.equal(validUser.phone, '9876543210');

  for (const invalidMobile of ['1234567890', '987654321', '98765432101', '98765abc10']) {
    const badUser = new User({
      name: 'Ravi Kumar',
      email: 'ravi.bad@example.org',
      passwordHash: SAMPLE_HASH,
      role: VALID_ROLE_ID,
      phone: invalidMobile,
    });
    await assert.rejects(
      () => badUser.validate(),
      (err) => err.errors.phone && /10-digit Indian mobile number/i.test(err.errors.phone.message)
    );
  }
});

test('2. Email address and domain validation handles diverse valid providers and rejects malformed domains', async () => {
  for (const goodEmail of ['user@gmail.com', 'user@example.org', 'user@college.ac.in']) {
    assert.equal(validateEmail(goodEmail).valid, true, `Expected valid for ${goodEmail}`);
    const u = new User({
      name: 'Email Tester',
      email: `  ${goodEmail.toUpperCase()}  `,
      passwordHash: SAMPLE_HASH,
      role: VALID_ROLE_ID,
    });
    await u.validate();
    assert.equal(u.email, goodEmail);
  }

  for (const badEmail of [
    'usergmail.com',
    'user@',
    '@gmail.com',
    'user@@gmail.com',
    'user@invalid_domain.com',
  ]) {
    assert.equal(validateEmail(badEmail).valid, false, `Expected invalid for ${badEmail}`);
    const u = new User({
      name: 'Bad Email Tester',
      email: badEmail,
      passwordHash: SAMPLE_HASH,
      role: VALID_ROLE_ID,
    });
    await assert.rejects(() => u.validate(), (err) => Boolean(err.errors.email));
  }
});

test('3. Geographic coordinate validation enforces numeric finite ranges [-90..90] and [-180..180]', async () => {
  assert.equal(validateLatitude(9.98).valid, true);
  assert.equal(validateLongitude(76.28).valid, true);
  assert.equal(validateCoordinates(76.28, 9.98, { checkBoundary: false }).valid, true);

  for (const [lat, lng] of [
    [91, 76.28],
    [-91, 76.28],
    [9.98, 181],
    [9.98, -181],
    [Number.NaN, 76.28],
    [Number.POSITIVE_INFINITY, 76.28],
  ]) {
    assert.equal(validateCoordinates(lng, lat, { checkBoundary: false }).valid, false);
    const complaint = new Complaint({
      category: 'Roads',
      description: 'Valid complaint text describing road damage.',
      createdBy: VALID_USER_ID,
      location: { type: 'Point', coordinates: [lng, lat] },
    });
    await assert.rejects(() => complaint.validate());
  }
});

test('4. Municipal boundary validator supports bbox, polygon, boundary edges, and explicit unconfigured mode without invented coords', () => {
  // Unconfigured default in repository must not invent boundaries
  const savedEnv = {
    minLat: process.env.MUNICIPAL_BOUNDARY_MIN_LAT,
    maxLat: process.env.MUNICIPAL_BOUNDARY_MAX_LAT,
    minLng: process.env.MUNICIPAL_BOUNDARY_MIN_LNG,
    maxLng: process.env.MUNICIPAL_BOUNDARY_MAX_LNG,
    poly: process.env.MUNICIPAL_BOUNDARY_POLYGON_JSON,
  };

  try {
    delete process.env.MUNICIPAL_BOUNDARY_MIN_LAT;
    delete process.env.MUNICIPAL_BOUNDARY_MAX_LAT;
    delete process.env.MUNICIPAL_BOUNDARY_MIN_LNG;
    delete process.env.MUNICIPAL_BOUNDARY_MAX_LNG;
    delete process.env.MUNICIPAL_BOUNDARY_POLYGON_JSON;

    const unconfigured = validateWithinMunicipalBoundary(76.28, 9.98);
    assert.equal(unconfigured.valid, true);
    assert.equal(unconfigured.configured, false);
    assert.equal(unconfigured.mode, 'COORDINATE_RANGE_ONLY');

    // Bounding-box test configuration (synthetic test fixture bounds)
    const bbox = { minLat: 10.95, maxLat: 11.05, minLng: 75.95, maxLng: 76.05 };
    assert.equal(validateWithinMunicipalBoundary(76.0, 11.0, bbox).valid, true);
    assert.equal(validateWithinMunicipalBoundary(75.95, 10.95, bbox).valid, true); // on boundary edge
    assert.equal(validateWithinMunicipalBoundary(76.2, 11.0, bbox).valid, false); // outside

    // Polygon point-in-polygon boundary fixture
    const polygonConfig = {
      polygon: {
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
      },
    };
    assert.equal(validateWithinMunicipalBoundary(76.0, 11.0, polygonConfig).valid, true);
    assert.equal(validateWithinMunicipalBoundary(75.9, 11.0, polygonConfig).valid, true); // edge
    assert.equal(validateWithinMunicipalBoundary(76.5, 11.0, polygonConfig).valid, false);
    assert.equal(validateWithinMunicipalBoundary(Number.NaN, 11.0, polygonConfig).valid, false);

    // Verify Schema integration honors configured env bbox on Complaint & Attendance
    process.env.MUNICIPAL_BOUNDARY_MIN_LAT = '10.95';
    process.env.MUNICIPAL_BOUNDARY_MAX_LAT = '11.05';
    process.env.MUNICIPAL_BOUNDARY_MIN_LNG = '75.95';
    process.env.MUNICIPAL_BOUNDARY_MAX_LNG = '76.05';

    const outsideComplaint = new Complaint({
      category: 'Water',
      description: 'Valid complaint description outside test jurisdiction.',
      createdBy: VALID_USER_ID,
      location: { type: 'Point', coordinates: [77.0, 12.0] },
    });
    assert.ok(outsideComplaint._invalidLocationError);

    const outsideAttendance = new Attendance({
      employeeId: VALID_USER_ID,
      punchIn: new Date(Date.now() - 3600000),
      verificationType: 'device_card',
      location: { type: 'Point', coordinates: [77.0, 12.0] },
    });
    assert.ok(outsideAttendance._invalidLocationError);
  } finally {
    if (savedEnv.minLat === undefined) delete process.env.MUNICIPAL_BOUNDARY_MIN_LAT;
    else process.env.MUNICIPAL_BOUNDARY_MIN_LAT = savedEnv.minLat;
    if (savedEnv.maxLat === undefined) delete process.env.MUNICIPAL_BOUNDARY_MAX_LAT;
    else process.env.MUNICIPAL_BOUNDARY_MAX_LAT = savedEnv.maxLat;
    if (savedEnv.minLng === undefined) delete process.env.MUNICIPAL_BOUNDARY_MIN_LNG;
    else process.env.MUNICIPAL_BOUNDARY_MIN_LNG = savedEnv.minLng;
    if (savedEnv.maxLng === undefined) delete process.env.MUNICIPAL_BOUNDARY_MAX_LNG;
    else process.env.MUNICIPAL_BOUNDARY_MAX_LNG = savedEnv.maxLng;
    if (savedEnv.poly === undefined) delete process.env.MUNICIPAL_BOUNDARY_POLYGON_JSON;
    else process.env.MUNICIPAL_BOUNDARY_POLYGON_JSON = savedEnv.poly;
  }
});

test('5. General input sanity checks preserve Malayalam & English text and reject whitespace/type/length errors', async () => {
  const malayalamText = 'കോട്ടക്കൽ ബസ് സ്റ്റാൻഡിന് സമീപം തെരുവ് വിളക്ക് കത്തുന്നില്ല.';
  const englishText = 'Streetlight pole damaged near municipal market.';

  assert.equal(validateSanitizedText(malayalamText, { minLength: 10 }).valid, true);
  assert.equal(validateSanitizedText(englishText, { minLength: 10 }).valid, true);
  assert.equal(validateSanitizedText('     ', { required: true }).valid, false);
  assert.equal(validateSanitizedText(12345, { required: true }).valid, false);
  assert.equal(validateSanitizedText('x'.repeat(201), { maxLength: 200 }).valid, false);

  const mlComplaint = new Complaint({
    category: 'തെരുവ് വിളക്ക്',
    description: `  ${malayalamText}  `,
    createdBy: VALID_USER_ID,
  });
  await mlComplaint.validate();
  assert.equal(mlComplaint.description, malayalamText);

  const whitespaceUser = new User({
    name: '     ',
    email: 'valid.user@example.org',
    passwordHash: SAMPLE_HASH,
    role: VALID_ROLE_ID,
  });
  await assert.rejects(() => whitespaceUser.validate(), (err) => Boolean(err.errors.name));
});

test('6. Update operations automatically enable runValidators: true and validate email, mobile, coordinates, and municipal bounds', async () => {
  // Verify query hook sets runValidators: true automatically
  const preEntries = User.schema.s.hooks._pres.get('findOneAndUpdate') || [];
  const validQuery = User.findOneAndUpdate({}, { $set: { phone: '9876543210' } });
  for (const entry of preEntries) {
    if (entry.fn && entry.fn.name === 'enableUpdateValidators') {
      entry.fn.call(validQuery);
    }
  }
  assert.equal(validQuery.getOptions().runValidators, true);

  // Invalid mobile update rejected via real Mongoose query validation
  await assert.rejects(
    () => User.findOneAndUpdate({}, { $set: { phone: '12345' } }).exec(),
    (err) => err.name === 'ValidationError' && Boolean(err.errors.phone)
  );

  // Invalid email update rejected via real Mongoose query validation
  await assert.rejects(
    () => User.updateOne({}, { $set: { email: 'user@invalid_domain.com' } }).exec(),
    (err) => err.name === 'ValidationError' && Boolean(err.errors.email)
  );

  // Invalid coordinate update rejected via real Mongoose query validation
  await assert.rejects(
    () =>
      Complaint.findOneAndUpdate(
        {},
        { $set: { location: { type: 'Point', coordinates: [200, 9.98] } } }
      ).exec(),
    /Validation failed|Longitude|location/i
  );

  // Invalid municipal boundary update rejected when boundary env configured
  const prevMinLat = process.env.MUNICIPAL_BOUNDARY_MIN_LAT;
  const prevMaxLat = process.env.MUNICIPAL_BOUNDARY_MAX_LAT;
  const prevMinLng = process.env.MUNICIPAL_BOUNDARY_MIN_LNG;
  const prevMaxLng = process.env.MUNICIPAL_BOUNDARY_MAX_LNG;
  try {
    process.env.MUNICIPAL_BOUNDARY_MIN_LAT = '10.95';
    process.env.MUNICIPAL_BOUNDARY_MAX_LAT = '11.05';
    process.env.MUNICIPAL_BOUNDARY_MIN_LNG = '75.95';
    process.env.MUNICIPAL_BOUNDARY_MAX_LNG = '76.05';

    await assert.rejects(
      () =>
        Complaint.findOneAndUpdate(
          {},
          { $set: { location: { type: 'Point', coordinates: [76.28, 9.98] } } }
        ).exec(),
      /municipal boundary/i
    );
  } finally {
    if (prevMinLat === undefined) delete process.env.MUNICIPAL_BOUNDARY_MIN_LAT;
    else process.env.MUNICIPAL_BOUNDARY_MIN_LAT = prevMinLat;
    if (prevMaxLat === undefined) delete process.env.MUNICIPAL_BOUNDARY_MAX_LAT;
    else process.env.MUNICIPAL_BOUNDARY_MAX_LAT = prevMaxLat;
    if (prevMinLng === undefined) delete process.env.MUNICIPAL_BOUNDARY_MIN_LNG;
    else process.env.MUNICIPAL_BOUNDARY_MIN_LNG = prevMinLng;
    if (prevMaxLng === undefined) delete process.env.MUNICIPAL_BOUNDARY_MAX_LNG;
    else process.env.MUNICIPAL_BOUNDARY_MAX_LNG = prevMaxLng;
  }
});

test('7. errorHandler formats Mongoose ValidationError with structured errors array and HTTP 400', async () => {
  const badUser = new User({
    name: 'Valid Name',
    email: 'valid@example.org',
    passwordHash: SAMPLE_HASH,
    role: VALID_ROLE_ID,
    phone: '1234567890',
  });

  let validationError = null;
  try {
    await badUser.validate();
  } catch (err) {
    validationError = err;
  }
  assert.ok(validationError);

  let status = null;
  let body = null;
  errorHandler(
    validationError,
    {},
    {
      status(code) {
        status = code;
        return this;
      },
      json(payload) {
        body = payload;
        return payload;
      },
    },
    () => {}
  );

  assert.equal(status, 400);
  assert.equal(body.success, false);
  assert.equal(body.message, 'Validation failed');
  assert.equal(body.field, 'phone');
  assert.ok(Array.isArray(body.errors) && body.errors.length > 0);
  assert.equal(body.errors[0].field, 'phone');
  assert.equal(body.errors[0].message, 'Please enter a valid 10-digit Indian mobile number.');
});
