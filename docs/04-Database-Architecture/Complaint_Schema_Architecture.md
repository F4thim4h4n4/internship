# SmartCity Complaint Schema Architecture (TASK-DB-005)

## Overview

Implements the Mongoose `Complaint` model (`backend/models/Complaint.js` and proxy `backend/src/models/Complaint.js`) for the `complaints` collection, integrating with the existing `User` model (`TASK-DB-001`).

## Schema Fields

- `category`: `String`, required, trimmed (2–100 chars), configurable (no arbitrary enum restriction).
- `description`: `String`, required, trimmed (10–2000 chars).
- `createdBy`: `ObjectId`, required, `ref: 'User'`, indexed.
- `status`: `String`, required, enum `['Open', 'In Progress', 'Resolved']`, default `'Open'`, indexed.
- `location`: Optional subdocument `{ latitude: Number (-90..90), longitude: Number (-180..180) }`.
- `attachments`: `[String]`, default `[]`, trimmed URI/storage path strings (max 500 chars, rejects `data:` inline binary URIs).
- Automatic `createdAt` and `updatedAt` via `timestamps: true`, `strict: true`, `versionKey: false`.

## Indexes

- `{ createdBy: 1 }`
- `{ status: 1 }`
- `{ createdBy: 1, status: 1, createdAt: -1 }`
- `{ status: 1, createdAt: -1 }`
- `{ category: 1, status: 1 }`
