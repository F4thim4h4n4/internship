# SmartCity File Tracking & Progress Steps Schema (TASK-DB-007)

## Overview

Implements `FileTracking` (`backend/models/FileTracking.js` and proxy `backend/src/models/FileTracking.js`) for the `file_tracking` collection, integrating with `Department` (`TASK-DB-004`), `Complaint` (`TASK-DB-005`), and `User` (`TASK-DB-001`).

## Features

- Auto-generated unique `trackingNumber` (`MUN-FILE-YYYY-NNNNN`) backed by an atomic MongoDB `counters` sequence and unique DB index.
- Strict `sourceDepartment !== targetDepartment` validation and DB existence checks.
- Embedded chronological `timeline` subdocuments with non-decreasing timestamps, initial-state and terminal-state transition validation, transfer department checks on `Forwarded` steps, and `currentStatus` synchronization.
- Optional `metadata` (`fileTitle`, `fileDescription`, `fileType`, `referenceNumber`, URI-only `attachments`) and optional `relatedComplaint` linkage.
- Append-only `addTimelineStep(step)` instance helper and static query helpers (`findByTrackingNumber`, `findBySourceDepartment`, `findByTargetDepartment`, `findByCurrentStatus`, `getTimeline`, `findSortedByLatestTransfer`).
