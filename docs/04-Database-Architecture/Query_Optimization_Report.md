# TASK-DB-016: Query Optimization & Explain Plan Analysis Report

## 1. Current Backend & Query Audit

- **Dashboard Routes / Controllers**: Currently `backend/src/controllers/`, `backend/src/routes/`, and `backend/src/services/` contain `.gitkeep` placeholders only (Express endpoints are not yet implemented).
- **Existing Implemented Queries & Aggregations Analyzed**:
  - Schema static queries in `User`, `Department`, `Complaint`, `ComplaintAssignment`, `FileTracking`, `Feedback`, `Attendance`, `Notification`, `AuditLog`, and `ChatbotSession`.
  - Existing aggregation `Feedback.getAverageRating()` (`$match` -> `$group`).

## 2. Optimizations Implemented

1. **Query Analyzer (`backend/utils/database/queryAnalyzer.js`)**:
   - Inspects `.explain('queryPlanner' | 'executionStats' | 'allPlansExecution')` across `find()` and `aggregate()` (`$cursor`) plans.
   - Detects `COLLSCAN`, `IXSCAN` / `GEO_NEAR_2DSPHERE` / `COUNT_SCAN`, `FETCH`, in-memory `SORT`, `totalDocsExamined`, `totalKeysExamined`, `nReturned`, `executionTimeMillis`, and strict covered-query checks (`hasIndexScan && !hasFetchStage && !hasCollectionScan && totalDocsExamined === 0`).
2. **Optimized Read & Dashboard Service (`backend/utils/database/dashboardQueryService.js`)**:
   - **Covered queries** (`_id: 0` + indexed fields only): `buildCoveredComplaintStatusQuery`, `buildCoveredCitizenComplaintQuery`, `buildCoveredUnreadNotificationIndexQuery`, `buildCoveredActiveUsersByRoleQuery`.
   - **Lean, Projected, Cursor-Paginated queries**: `buildRecentComplaintsQuery` (`createdAt < cursor` + `.sort({ createdAt: -1 })` + `.select()` + `.limit()` + `.lean()`), `buildActiveAttendanceQuery`, `buildUnreadNotificationsQuery`, `buildDepartmentFileQueueQuery`.
   - **Aggregation optimizations**: Early `$match` + minimal `$project` (`_id: 0` + grouped fields) before `$group` (`Feedback.getAverageRating`, `buildComplaintStatusAggregation`, `buildDailyAttendanceSummaryPipeline`, `buildUserRoleSummaryPipeline`, `buildFileTrackingStatusSummaryPipeline`), filtered `$lookup` sub-pipeline with projection, and parallel execution in `getDashboardSummary()`.
   - **Supporting Index Added**: `{ isActive: 1, role: 1 }` on `User` (`users`) supporting active-user role breakdowns and covered counts without duplicating existing indexes.

## 3. Explain Execution Measurement Status (Before / After Record)

> [!NOTE]
> Live MongoDB Atlas (`cluster0.pfnx2ao.mongodb.net`) could not be reached from this environment (`querySrv ENOTFOUND`), and no local `mongod` or `mongosh` instance is installed. Per engineering integrity rules, **no timing, `totalDocsExamined`, or throughput numbers have been fabricated**.

| Query / Pipeline | Target Index | Before Execution | Before Docs Examined | After Execution | After Docs Examined | Covered / Optimization Status |
| --- | --- | --- | --- | --- | --- | --- |
| Dashboard complaints (`buildRecentComplaintsQuery`) | `{ status: 1, createdAt: -1 }` | Pending live DB | Pending live DB | Pending live DB | Pending live DB | `.lean()`, `.select()`, cursor `< createdAt`, `.limit()` |
| Covered pending complaints (`buildCoveredComplaintStatusQuery`) | `{ status: 1, createdAt: -1 }` | Pending live DB | Pending live DB | Pending live DB | Pending live DB | Index-only `_id: 0, status: 1, createdAt: 1` |
| Daily attendance summary (`buildDailyAttendanceSummaryPipeline`) | `{ attendanceDate: 1 }` | Pending live DB | Pending live DB | Pending live DB | Pending live DB | Early `$match` + `$project` before `$group` |
| Active user role summary (`buildUserRoleSummaryPipeline`) | `{ isActive: 1, role: 1 }` | Pending live DB | Pending live DB | Pending live DB | Pending live DB | Early `$match` + `$project` + projected `$lookup` |
| Feedback average rating (`Feedback.getAverageRating`) | `{ rating: 1 }` | Pending live DB | Pending live DB | Pending live DB | Pending live DB | Added `{ $project: { _id: 0, rating: 1 } }` before `$group` |
| Unread notification count (`buildCoveredUnreadNotificationIndexQuery`) | `{ userId: 1, isRead: 1, createdAt: -1 }` | Pending live DB | Pending live DB | Pending live DB | Pending live DB | Index-only `_id: 0, userId: 1, isRead: 1, createdAt: 1` |

### Command to Populate Live Measurements

Once network/DNS access to the configured MongoDB cluster is available, execute:

```bash
npm --prefix backend run db:analyze
```

(`node backend/scripts/analyzeQueryPlans.js`) and update the table above with the printed `executionStats` values.
