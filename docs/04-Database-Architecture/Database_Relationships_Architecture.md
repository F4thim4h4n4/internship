# TASK-DB-014: Foreign Object Reference Bounds Architecture

## Overview

Application-level relational integrity across SmartCity MongoDB collections is enforced via [referenceValidator.js](file:///C:/Users/Fathima%20hana%20HS/Documents/internship/internship/backend/utils/referenceValidator.js) and translated into HTTP responses by [errorHandler.js](file:///C:/Users/Fathima%20hana%20HS/Documents/internship/internship/backend/middleware/errorHandler.js).

## Foreign Reference Relationships

| Model | Field | Target Collection (`ref`) | Required | Error Code |
| --- | --- | --- | --- | --- |
| `User` | `role` | `Role` (`roles`) | Yes | `INVALID_ROLE_REFERENCE` |
| `User` | `department` | `Department` (`departments`) | No (nullable) | `INVALID_DEPARTMENT_REFERENCE` |
| `Role` | `permissions` | `Permission` (`permissions`) | No | `INVALID_PERMISSION_REFERENCE` |
| `Department` | `departmentLead`, `staffMembers` | `User` (`users`) | No | `INVALID_EMPLOYEE_REFERENCE` |
| `Complaint` | `createdBy` | `User` (`users`) | Yes | `INVALID_USER_REFERENCE` |
| `ComplaintAssignment` | `complaintId` | `Complaint` (`complaints`) | Yes | `INVALID_COMPLAINT_REFERENCE` |
| `ComplaintAssignment` | `assignedTo`, `assignedBy` | `User` (`users`) | Yes | `INVALID_EMPLOYEE_REFERENCE` / `INVALID_USER_REFERENCE` |
| `FileTracking` | `sourceDepartment`, `targetDepartment`, `timeline.department` | `Department` (`departments`) | Source/Target Yes | `INVALID_DEPARTMENT_REFERENCE` |
| `FileTracking` | `timeline.updatedBy`, `relatedComplaint` | `User` / `Complaint` | No | `INVALID_EMPLOYEE_REFERENCE` / `INVALID_COMPLAINT_REFERENCE` |
| `Feedback` | `complaintId`, `citizenId` | `Complaint` / `User` | Yes | `INVALID_COMPLAINT_REFERENCE` / `INVALID_USER_REFERENCE` |
| `Attendance` | `employeeId`, `verificationDetails.verifiedBy` | `User` (`users`) | Employee Yes | `INVALID_EMPLOYEE_REFERENCE` |
| `Notification` | `userId` | `User` (`users`) | Yes | `INVALID_USER_REFERENCE` |
| `AuditLog` | `operator` | `User` (`users`) | Conditional | `INVALID_USER_REFERENCE` |
| `ChatbotSession` | `citizenId`, `ticketId` | `User` / `Complaint` | Citizen conditional | `INVALID_USER_REFERENCE` / `INVALID_COMPLAINT_REFERENCE` |

## Validation Behavior & Error Payload

- Document validation runs in `pre('validate')` (and domain eligibility checks in `pre('save')`).
- Query updates (`findOneAndUpdate`, `findByIdAndUpdate`, `updateOne`, `updateMany`, `replaceOne`, `findOneAndReplace`) inspect `$set`, `$setOnInsert`, `$unset`, `$push`, and `$addToSet` payloads and block nonexistent IDs or unsetting required references.
- Null/omitted optional references and updates that do not modify foreign reference fields execute zero reference lookups.
- Missing targets raise `ReferenceValidationError` rendered by `errorHandler` as `{ "success": false, "message": "...", "field": "...", "code": "INVALID_*_REFERENCE" }` with HTTP `404` (or `400` for missing required/invalid ObjectId format).
