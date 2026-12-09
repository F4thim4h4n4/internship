'use strict';

/**
 * @file backend/scripts/analyzeQueryPlans.js
 * @description Executes MongoDB `.explain('executionStats')` across representative SmartCity
 * dashboard queries, covered queries, geospatial lookups, and aggregation pipelines (TASK-DB-016).
 */

const path = require('node:path');
const dotenv = require('dotenv');
const mongoose = require('mongoose');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const User = require('../models/User');
const Complaint = require('../models/Complaint');
const Attendance = require('../models/Attendance');
const FileTracking = require('../models/FileTracking');
const Notification = require('../models/Notification');
const AuditLog = require('../models/AuditLog');
const ChatbotSession = require('../models/ChatbotSession');
const Feedback = require('../models/Feedback');

const { explainQuery, explainAggregation } = require('../utils/database/queryAnalyzer');
const {
  buildCoveredComplaintStatusQuery,
  buildCoveredUnreadNotificationIndexQuery,
  buildRecentComplaintsQuery,
  buildActiveAttendanceQuery,
  buildUnreadNotificationsQuery,
  buildComplaintStatusAggregation,
  buildDailyAttendanceSummaryPipeline,
  buildUserRoleSummaryPipeline,
} = require('../utils/database/dashboardQueryService');

/**
 * Builds the catalog of representative query & aggregation probes using valid ObjectId fixtures.
 */
function buildQueryAnalysisCatalog(sampleIds = {}) {
  const userId = sampleIds.userId || new mongoose.Types.ObjectId();
  const operatorId = sampleIds.operatorId || userId;
  const now = new Date();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dayEnd = new Date(dayStart.getTime() + 86399999);

  return [
    {
      name: 'UserEmailUniqueLookup',
      kind: 'query',
      run: (v) =>
        explainQuery(
          User.findOne({ email: 'admin@municipality.gov' }).select('name email role isActive').lean(),
          { queryName: 'UserEmailUniqueLookup', verbosity: v }
        ),
    },
    {
      name: 'ComplaintsRecentOpenPaginated',
      kind: 'query',
      run: (v) =>
        explainQuery(
          buildRecentComplaintsQuery({ status: 'Open', limit: 20 }),
          { queryName: 'ComplaintsRecentOpenPaginated', verbosity: v }
        ),
    },
    {
      name: 'ComplaintsCoveredStatusCount',
      kind: 'query',
      run: (v) =>
        explainQuery(
          buildCoveredComplaintStatusQuery('Open'),
          { queryName: 'ComplaintsCoveredStatusCount', verbosity: v }
        ),
    },
    {
      name: 'ComplaintsGeospatialNear',
      kind: 'query',
      run: (v) =>
        explainQuery(
          Complaint.findNear(76.2673, 9.9312, 5000, { status: 'Open' }).select('category status location').lean(),
          { queryName: 'ComplaintsGeospatialNear', verbosity: v }
        ),
    },
    {
      name: 'AttendanceActiveSessionLookup',
      kind: 'query',
      run: (v) =>
        explainQuery(
          buildActiveAttendanceQuery(userId),
          { queryName: 'AttendanceActiveSessionLookup', verbosity: v }
        ),
    },
    {
      name: 'AttendanceDailySummaryAgg',
      kind: 'aggregation',
      run: (v) =>
        explainAggregation(
          Attendance,
          buildDailyAttendanceSummaryPipeline(dayStart, dayEnd),
          { queryName: 'AttendanceDailySummaryAgg', verbosity: v }
        ),
    },
    {
      name: 'NotificationUnreadFeed',
      kind: 'query',
      run: (v) =>
        explainQuery(
          buildUnreadNotificationsQuery(userId, 20),
          { queryName: 'NotificationUnreadFeed', verbosity: v }
        ),
    },
    {
      name: 'NotificationUnreadCovered',
      kind: 'query',
      run: (v) =>
        explainQuery(
          buildCoveredUnreadNotificationIndexQuery(userId),
          { queryName: 'NotificationUnreadCovered', verbosity: v }
        ),
    },
    {
      name: 'FileTrackingByTrackingNumber',
      kind: 'query',
      run: (v) =>
        explainQuery(
          FileTracking.findOne({ trackingNumber: 'MUN-FILE-2026-00001' }).select('trackingNumber currentStatus').lean(),
          { queryName: 'FileTrackingByTrackingNumber', verbosity: v }
        ),
    },
    {
      name: 'AuditLogOperatorHistory',
      kind: 'query',
      run: (v) =>
        explainQuery(
          AuditLog.findByOperator(operatorId, { limit: 25 }).lean(),
          { queryName: 'AuditLogOperatorHistory', verbosity: v }
        ),
    },
    {
      name: 'ChatbotLatestCitizenSessions',
      kind: 'query',
      run: (v) =>
        explainQuery(
          ChatbotSession.findLatestSessionsByCitizen(userId, 10).lean(),
          { queryName: 'ChatbotLatestCitizenSessions', verbosity: v }
        ),
    },
    {
      name: 'DashboardComplaintsByStatusAgg',
      kind: 'aggregation',
      run: (v) =>
        explainAggregation(
          Complaint,
          buildComplaintStatusAggregation(),
          { queryName: 'DashboardComplaintsByStatusAgg', verbosity: v }
        ),
    },
    {
      name: 'DashboardUsersByRoleAgg',
      kind: 'aggregation',
      run: (v) =>
        explainAggregation(
          User,
          buildUserRoleSummaryPipeline(),
          { queryName: 'DashboardUsersByRoleAgg', verbosity: v }
        ),
    },
    {
      name: 'FeedbackAverageRatingAgg',
      kind: 'aggregation',
      run: (v) =>
        explainAggregation(
          Feedback,
          [{ $match: {} }, { $project: { _id: 0, rating: 1 } }, { $group: { _id: null, averageRating: { $avg: '$rating' }, totalCount: { $sum: 1 } } }],
          { queryName: 'FeedbackAverageRatingAgg', verbosity: v }
        ),
    },
  ];
}

/**
 * Connect (unless already connected) and analyze all representative query plans.
 */
async function runQueryPlanAnalysis(options = {}) {
  const verbosity = options.verbosity || 'executionStats';
  let connectedHere = false;

  if (!options.existingConnection && mongoose.connection.readyState !== 1) {
    const uri = options.uri || process.env.MONGODB_URI;
    if (!uri) {
      throw new Error('MONGODB_URI environment variable is not set.');
    }
    await mongoose.connect(uri, { serverSelectionTimeoutMS: options.serverSelectionTimeoutMS || 5000 });
    connectedHere = true;
  }

  try {
    const catalog = options.catalog || buildQueryAnalysisCatalog(options.sampleIds);
    const reports = [];
    for (const probe of catalog) {
      const report = await probe.run(verbosity);
      reports.push(report);
    }
    return reports;
  } finally {
    if ((connectedHere || options.disconnectAfter) && mongoose.connection.readyState === 1) {
      await mongoose.disconnect();
    }
  }
}

if (require.main === module) {
  runQueryPlanAnalysis({ disconnectAfter: true })
    .then((reports) => {
      console.log('=== SmartCity MongoDB Explain Query Plan Analysis ===');
      for (const r of reports) {
        console.log(
          `${r.queryName} [${r.collection}] -> winningStage=${r.winningStage}, indexScan=${r.hasIndexScan}, collScan=${r.hasCollectionScan}, covered=${r.isCoveredQuery}, docsExamined=${r.totalDocsExamined}, keysExamined=${r.totalKeysExamined}, nReturned=${r.nReturned}, ms=${r.executionTimeMillis}`
        );
      }
      process.exit(0);
    })
    .catch((err) => {
      console.error('Query plan analysis could not complete against live MongoDB:', err.message);
      process.exit(1);
    });
}

module.exports = {
  buildQueryAnalysisCatalog,
  runQueryPlanAnalysis,
};
