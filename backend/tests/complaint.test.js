'use strict';

/**
 * @file backend/tests/complaint.test.js
 * @description Comprehensive automated test suite for TASK-DB-005: Complaint Mongoose Schema.
 *
 * Verifies:
 *  - Required fields & trimming (category, description, createdBy, status)
 *  - Length constraints & empty string rejection
 *  - Status enum validation ('Open', 'In Progress', 'Resolved') & default ('Open')
 *  - Optional geolocation subdocument & latitude/longitude range validation (-90..90, -180..180)
 *  - Attachment URI/path array validation & binary/data-URI rejection
 *  - Strict schema mode preventing unexpected fields
 *  - Automatic timestamps and collection naming ('complaints')
 *  - Single and compound indexes without duplicate definitions
 *  - Helper methods & User model reference integration
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Complaint = require('../models/Complaint');
const User = require('../models/User');

const VALID_USER_ID = new mongoose.Types.ObjectId();

describe('TASK-DB-005: Complaint Schema & Validation Suite', () => {
  // ── 1. Valid complaint creation with all fields ────────────────────────────
  it('1. Successfully creates and validates a complete complaint document with defaults and timestamps', async () => {
    const complaint = new Complaint({
      category: '  Road Maintenance  ',
      description: '  Large pothole causing traffic disruption near Kottakkal Bus Stand.  ',
      createdBy: VALID_USER_ID,
      location: { latitude: 10.9994, longitude: 76.0046 },
      attachments: ['  /uploads/complaints/pothole-1.jpg  ', 'https://cdn.smartcity.gov/files/pothole-2.png'],
    });

    await assert.doesNotReject(async () => {
      await complaint.validate();
    });

    assert.equal(complaint.category, 'Road Maintenance');
    assert.equal(
      complaint.description,
      'Large pothole causing traffic disruption near Kottakkal Bus Stand.'
    );
    assert.equal(complaint.createdBy.toString(), VALID_USER_ID.toString());
    assert.equal(complaint.status, 'Open');
    assert.equal(complaint.location.latitude, 10.9994);
    assert.equal(complaint.location.longitude, 76.0046);
    assert.deepEqual(complaint.attachments, [
      '/uploads/complaints/pothole-1.jpg',
      'https://cdn.smartcity.gov/files/pothole-2.png',
    ]);
    assert.equal(Complaint.schema.options.collection, 'complaints');
    assert.equal(Complaint.schema.options.timestamps, true);
    assert.equal(Complaint.schema.options.strict, true);
  });

  // ── 2. Optional location & attachments ─────────────────────────────────────
  it('2. Allows creating a valid complaint without optional location or attachments', async () => {
    const complaint = new Complaint({
      category: 'Street Lighting',
      description: 'Streetlight pole #14 on Market Road has been out for three days.',
      createdBy: VALID_USER_ID,
    });

    await assert.doesNotReject(async () => {
      await complaint.validate();
    });

    assert.equal(complaint.location, undefined);
    assert.deepEqual(complaint.attachments, []);
    assert.equal(complaint.status, 'Open');

    const nullLocationComplaint = new Complaint({
      category: 'Water Supply',
      description: 'Low water pressure in Ward 5 residential area since morning.',
      createdBy: VALID_USER_ID,
      location: null,
    });
    await assert.doesNotReject(async () => {
      await nullLocationComplaint.validate();
    });
  });

  // ── 3. Category validation ─────────────────────────────────────────────────
  it('3. Rejects missing, empty, or over-length category values', async () => {
    for (const badCategory of [undefined, '', '   ', 'A', 'X'.repeat(101)]) {
      const complaint = new Complaint({
        category: badCategory,
        description: 'Valid complaint description with sufficient length.',
        createdBy: VALID_USER_ID,
      });

      await assert.rejects(
        async () => complaint.validate(),
        (err) => {
          assert.ok(err.errors.category, `Expected category error for value: ${String(badCategory)}`);
          return true;
        }
      );
    }
  });

  // ── 4. Description validation ──────────────────────────────────────────────
  it('4. Rejects missing, empty, too-short, or over-length descriptions', async () => {
    for (const badDescription of [undefined, '', '         ', 'Too short', 'D'.repeat(2001)]) {
      const complaint = new Complaint({
        category: 'Sanitation',
        description: badDescription,
        createdBy: VALID_USER_ID,
      });

      await assert.rejects(
        async () => complaint.validate(),
        (err) => {
          assert.ok(err.errors.description, 'Expected validation error on description');
          return true;
        }
      );
    }
  });

  // ── 5. Citizen creator reference (createdBy) ───────────────────────────────
  it('5. Requires valid ObjectId createdBy reference to User model', async () => {
    assert.equal(Complaint.schema.path('createdBy').options.ref, 'User');

    const missingCreator = new Complaint({
      category: 'Sanitation',
      description: 'Overflowing public garbage bin near municipal park.',
    });
    await assert.rejects(
      async () => missingCreator.validate(),
      (err) => {
        assert.ok(err.errors.createdBy);
        return true;
      }
    );

    const invalidCreator = new Complaint({
      category: 'Sanitation',
      description: 'Overflowing public garbage bin near municipal park.',
      createdBy: 'not-a-valid-object-id',
    });
    await assert.rejects(
      async () => invalidCreator.validate(),
      (err) => {
        assert.ok(err.errors.createdBy);
        return true;
      }
    );
  });

  // ── 6. Status enum validation ──────────────────────────────────────────────
  it('6. Accepts valid complaint statuses and rejects invalid enum values', async () => {
    for (const validStatus of ['Open', 'In Progress', 'Resolved']) {
      const complaint = new Complaint({
        category: 'Drainage',
        description: 'Blocked stormwater drain causing waterlogging during rain.',
        createdBy: VALID_USER_ID,
        status: validStatus,
      });
      await assert.doesNotReject(async () => complaint.validate());
    }

    for (const badStatus of ['Closed', 'open', 'Pending', 'Archived', '']) {
      const complaint = new Complaint({
        category: 'Drainage',
        description: 'Blocked stormwater drain causing waterlogging during rain.',
        createdBy: VALID_USER_ID,
        status: badStatus,
      });
      await assert.rejects(
        async () => complaint.validate(),
        (err) => {
          assert.ok(err.errors.status, `Expected status enum rejection for "${badStatus}"`);
          return true;
        }
      );
    }
  });

  // ── 7. Geolocation coordinate validation ───────────────────────────────────
  it('7. Validates geolocation boundaries (-90..90, -180..180) and rejects invalid/partial coordinates', async () => {
    // Boundary values including 0, -90, 90, -180, 180
    for (const coords of [
      { latitude: 0, longitude: 0 },
      { latitude: -90, longitude: -180 },
      { latitude: 90, longitude: 180 },
    ]) {
      const validLoc = new Complaint({
        category: 'Public Works',
        description: 'Damaged footpath railing requiring immediate inspection.',
        createdBy: VALID_USER_ID,
        location: coords,
      });
      await assert.doesNotReject(async () => validLoc.validate());
    }

    // Out-of-range coordinates
    for (const badCoords of [
      { latitude: -90.001, longitude: 76.0 },
      { latitude: 90.001, longitude: 76.0 },
      { latitude: 10.9, longitude: -180.001 },
      { latitude: 10.9, longitude: 180.001 },
      { latitude: Number.NaN, longitude: 76.0 },
      { latitude: 10.9, longitude: Number.POSITIVE_INFINITY },
      { latitude: 10.9 },
      { longitude: 76.0 },
      { latitude: 'not-a-number', longitude: 76.0 },
    ]) {
      const badLoc = new Complaint({
        category: 'Public Works',
        description: 'Damaged footpath railing requiring immediate inspection.',
        createdBy: VALID_USER_ID,
        location: badCoords,
      });
      await assert.rejects(
        async () => badLoc.validate(),
        (err) => {
          assert.ok(
            err.errors['location.latitude'] || err.errors['location.longitude'] || err.errors.location,
            `Expected location validation error for ${JSON.stringify(badCoords)}`
          );
          return true;
        }
      );
    }
  });

  // ── 8. Attachments array validation ────────────────────────────────────────
  it('8. Validates attachment URI strings and rejects empty strings, non-strings, over-length, and inline binary/data URIs', async () => {
    for (const badAttachments of [
      [''],
      ['   '],
      [12345],
      ['https://example.com/' + 'a'.repeat(500)],
      ['data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA'],
      'not-an-array',
    ]) {
      const badComplaint = new Complaint({
        category: 'Sanitation',
        description: 'Waste collection delayed for two days in Ward 3.',
        createdBy: VALID_USER_ID,
        attachments: badAttachments,
      });
      await assert.rejects(
        async () => badComplaint.validate(),
        (err) => {
          assert.ok(err.errors.attachments, 'Expected attachments validation error');
          return true;
        }
      );
    }
  });

  // ── 9. Strict schema mode ──────────────────────────────────────────────────
  it('9. Enforces strict schema mode by ignoring unexpected fields', () => {
    const complaint = new Complaint({
      category: 'Road Maintenance',
      description: 'Broken culvert cover near primary school gate.',
      createdBy: VALID_USER_ID,
      unexpectedAdminOverride: true,
      internalSecretNote: 'should-not-be-stored',
    });

    const plain = complaint.toObject();
    assert.equal(plain.unexpectedAdminOverride, undefined);
    assert.equal(plain.internalSecretNote, undefined);
    assert.equal(complaint.get('unexpectedAdminOverride'), undefined);
  });

  // ── 10. Database indexing verification ─────────────────────────────────────
  it('10. Defines required single-field and compound indexes without redundant duplicates', () => {
    assert.equal(Complaint.schema.path('createdBy').options.index, true);
    assert.equal(Complaint.schema.path('status').options.index, true);

    const indexes = Complaint.schema.indexes();
    const hasCitizenStatusIdx = indexes.some(
      ([def]) => def.createdBy === 1 && def.status === 1 && def.createdAt === -1
    );
    const hasStatusCreatedIdx = indexes.some(
      ([def]) => def.status === 1 && def.createdAt === -1 && def.createdBy === undefined
    );
    const hasCategoryStatusIdx = indexes.some(
      ([def]) => def.category === 1 && def.status === 1
    );

    assert.ok(hasCitizenStatusIdx, 'Compound index { createdBy: 1, status: 1, createdAt: -1 } must exist');
    assert.ok(hasStatusCreatedIdx, 'Compound index { status: 1, createdAt: -1 } must exist');
    assert.ok(hasCategoryStatusIdx, 'Compound index { category: 1, status: 1 } must exist');
  });

  // ── 11. Helper methods and User compatibility ──────────────────────────────
  it('11. Provides findByCitizen, findByStatus, updateStatus helpers and maintains User compatibility', async () => {
    const byCitizenQ = Complaint.findByCitizen(VALID_USER_ID);
    assert.equal(byCitizenQ.getFilter().createdBy.toString(), VALID_USER_ID.toString());

    const byStatusQ = Complaint.findByStatus('In Progress');
    assert.equal(byStatusQ.getFilter().status, 'In Progress');

    assert.throws(() => Complaint.findByCitizen('bad-id'), /Invalid User ObjectId/);
    assert.throws(() => Complaint.findByStatus('InvalidStatus'), /Invalid status/);

    const complaint = new Complaint({
      category: 'Water Supply',
      description: 'Leaking main water pipe near Ward 2 junction.',
      createdBy: VALID_USER_ID,
    });
    complaint.save = async function () {
      return this;
    };

    await complaint.updateStatus('In Progress');
    assert.equal(complaint.status, 'In Progress');
    await assert.rejects(async () => complaint.updateStatus('Closed'), /Invalid status/);

    assert.ok(mongoose.models.Complaint);
    assert.ok(mongoose.models.User);
    assert.equal(Complaint.schema.path('createdBy').options.ref, User.modelName);
  });
});
