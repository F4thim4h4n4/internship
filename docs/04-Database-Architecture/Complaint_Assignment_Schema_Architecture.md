# SmartCity Complaint Assignment Schema Architecture (TASK-DB-006)

## Overview

Implements `ComplaintAssignment` (`backend/models/ComplaintAssignment.js` and proxy `backend/src/models/ComplaintAssignment.js`) for the `complaint_assignments` collection, integrating with `User` (`TASK-DB-001`) and `Complaint` (`TASK-DB-005`).

## Core Fields

- `complaintId`: `ObjectId`, required, `ref: 'Complaint'`, indexed (non-unique to preserve full assignment history).
- `assignedTo`: `ObjectId`, required, `ref: 'User'`, indexed (authorized active staff role).
- `assignedBy`: `ObjectId`, required, `ref: 'User'`, indexed (authorized active manager/dispatcher role).
- `assignedAt`: `Date`, required, default `Date.now`.
- `status`: `String`, required, enum `['assigned', 'accepted', 'in_progress', 'resolved', 'reassigned', 'cancelled']` (matching DB Architecture v4.0 Section 4), default `'assigned'`, indexed.

## Pre-Save Validation

Async Mongoose `pre('save')` middleware verifies complaint existence, employee existence + active staff role eligibility, and dispatcher existence + manager role authorization.
