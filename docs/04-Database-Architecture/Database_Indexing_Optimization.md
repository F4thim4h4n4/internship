# TASK-DB-013: Database Indexing and Optimization Guide

## Index Initialization & Production Safety

- Run `npm --prefix backend run db:indexes` (`node backend/seed/ensureIndexes.js`) against a connected MongoDB deployment to verify zero duplicate unique-key conflicts and run non-destructive `createIndexes()` across all 12 SmartCity models.
- In production Express initialization, configure `mongoose.set('autoIndex', process.env.NODE_ENV !== 'production')` so indexes are deployed deliberately via `ensureIndexes.js` rather than on every app boot.

## Live MongoDB CLI Verification (`mongosh`)

Once `mongosh` and network access to the MongoDB Atlas cluster are available, run:

```javascript
db.users.getIndexes()
db.file_tracking.getIndexes()
db.complaints.getIndexes()
db.attendance.getIndexes()
db.notifications.getIndexes()
db.audit_logs.getIndexes()
db.chatbot_sessions.getIndexes()
```

### Representative Query Execution Plans

```javascript
db.users.find({ email: "admin@municipality.gov" }).explain("executionStats")
db.file_tracking.find({ trackingNumber: "MUN-FILE-2026-00001" }).explain("executionStats")
db.complaints.find({ status: "Open" }).sort({ createdAt: -1 }).explain("executionStats")
db.complaints.find({
  location: { $nearSphere: { $geometry: { type: "Point", coordinates: [76.2673, 9.9312] }, $maxDistance: 5000 } }
}).explain("executionStats")
db.attendance.find({ employeeId: ObjectId("000000000000000000000001") }).sort({ punchIn: -1 }).explain("executionStats")
db.notifications.find({ userId: ObjectId("000000000000000000000001"), isRead: false }).sort({ createdAt: -1 }).explain("executionStats")
db.audit_logs.find({ operator: ObjectId("000000000000000000000001") }).sort({ timestamp: -1 }).explain("executionStats")
db.chatbot_sessions.find({ citizenId: ObjectId("000000000000000000000001") }).sort({ lastActivityAt: -1 }).explain("executionStats")
```

Verify each plan uses `IXSCAN` (or `GEO_NEAR_2DSPHERE` for `$nearSphere`) rather than `COLLSCAN`.
