# SmartCity Citizen Feedback Schema (TASK-DB-008)

## Overview

Implements `Feedback` (`backend/models/Feedback.js` and proxy `backend/src/models/Feedback.js`) for the `feedback` collection, integrating with `Complaint` (`TASK-DB-005`) and `User` (`TASK-DB-001`).

## Schema Fields

- `complaintId`: `ObjectId`, required, unique (`unique: true`), `ref: 'Complaint'`.
- `citizenId`: `ObjectId`, required, `ref: 'User'`, indexed.
- `rating`: `Number`, required, strict integer `1`–`5` (rejects strings, decimals, `<1`, `>5`).
- `description`: `String`, optional, trimmed, max `1000` chars.
- `timestamps: true`, `strict: true`, `versionKey: false`, `collection: 'feedback'`.

## Eligibility & Security

`pre('save')` verifies:
1. The linked `Complaint` exists and has status `'Resolved'` or `'Closed'`.
2. The linked `User` (`citizenId`) exists, is active, and matches `complaint.createdBy`.
3. Optional `$locals.authenticatedUserId` matches `citizenId` so client-supplied IDs cannot spoof ownership.
