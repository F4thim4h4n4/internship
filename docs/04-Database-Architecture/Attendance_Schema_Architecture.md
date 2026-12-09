# SmartCity Staff Attendance Schema (TASK-DB-009)

## Overview

Implements `Attendance` (`backend/models/Attendance.js` and proxy `backend/src/models/Attendance.js`) for the `attendance` collection, integrating with `User` (`TASK-DB-001`).

## Key Safeguards

- **Authorized Staff Only**: `pre('save')` verifies `employeeId` references an active staff user and rejects citizen accounts.
- **Biometric Consent**: `biometricConsent` defaults to `false`; `'face'` verification is rejected unless `biometricConsent === true`.
- **No Raw Biometrics**: Stores metadata and reference IDs (`templateId`, `consentId`, `confidenceScore`) only; never stores raw facial images or embeddings.
- **Authorized Manual Workflow**: `'manual'` and `'supervisor_override'` require an authorized supervisor (`verifiedBy !== employeeId`) and non-empty remarks/fallback reason.
- **Duplicate Session Prevention**: Partial unique index `{ employeeId: 1 }` (`punchOut: null`), shift-aware unique daily index `{ employeeId: 1, attendanceDate: 1, shift_id: 1 }`, and pre-save active-session check.
