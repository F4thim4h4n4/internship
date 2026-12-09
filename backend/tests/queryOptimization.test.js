'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Feedback = require('../models/Feedback');
const Complaint = require('../models/Complaint');
const User = require('../models/User');
const { summarizeSchemaIndexes } = require('../seed/ensureIndexes');
const {
  analyzeExplainOutput,
  explainQuery,
  explainAggregation,
} = require('../utils/database/queryAnalyzer');
const {
  buildCoveredComplaintStatusQuery,
  buildCoveredCitizenComplaintQuery,
  buildCoveredUnreadNotificationIndexQuery,
  buildCoveredActiveUsersByRoleQuery,
  buildRecentComplaintsQuery,
  buildActiveAttendanceQuery,
  buildUnreadNotificationsQuery,
  buildDepartmentFileQueueQuery,
  buildComplaintStatusAggregation,
  buildDailyAttendanceSummaryPipeline,
  buildUserRoleSummaryPipeline,
  buildFileTrackingStatusSummaryPipeline,
  getDashboardSummary,
} = require('../utils/database/dashboardQueryService');
const { buildQueryAnalysisCatalog } = require('../scripts/analyzeQueryPlans');

test('1. queryAnalyzer accurately identifies COLLSCAN, non-covered IXSCAN+FETCH, and genuinely covered IXSCAN', () => {
  const collscanReport = analyzeExplainOutput(
    {
      queryPlanner: { namespace: 'municipality_db.complaints', winningPlan: { stage: 'COLLSCAN' } },
      executionStats: {
        nReturned: 5,
        executionTimeMillis: 12,
        totalKeysExamined: 0,
        totalDocsExamined: 1000,
        executionStages: { stage: 'COLLSCAN' },
      },
    },
    { queryName: 'UnindexedFilter' }
  );
  assert.equal(collscanReport.hasCollectionScan, true);
  assert.equal(collscanReport.hasIndexScan, false);
  assert.equal(collscanReport.isCoveredQuery, false);
  assert.ok(collscanReport.recommendations.some((r) => /COLLSCAN/i.test(r)));

  const ixscanWithFetch = analyzeExplainOutput(
    {
      queryPlanner: {
        namespace: 'municipality_db.complaints',
        winningPlan: { stage: 'FETCH', inputStage: { stage: 'IXSCAN', indexName: 'status_1_createdAt_-1' } },
      },
      executionStats: {
        nReturned: 10,
        executionTimeMillis: 2,
        totalKeysExamined: 10,
        totalDocsExamined: 10,
        executionStages: {
          stage: 'FETCH',
          inputStage: { stage: 'IXSCAN', indexName: 'status_1_createdAt_-1' },
        },
      },
    },
    { queryName: 'StatusFetch' }
  );
  assert.equal(ixscanWithFetch.hasIndexScan, true);
  assert.equal(ixscanWithFetch.hasFetchStage, true);
  assert.equal(ixscanWithFetch.isCoveredQuery, false);
  assert.deepEqual(ixscanWithFetch.indexNames, ['status_1_createdAt_-1']);

  const coveredReport = analyzeExplainOutput(
    {
      queryPlanner: {
        namespace: 'municipality_db.complaints',
        winningPlan: {
          stage: 'PROJECTION_COVERED',
          inputStage: { stage: 'IXSCAN', indexName: 'status_1_createdAt_-1' },
        },
      },
      executionStats: {
        nReturned: 10,
        executionTimeMillis: 0,
        totalKeysExamined: 10,
        totalDocsExamined: 0,
        executionStages: {
          stage: 'PROJECTION_COVERED',
          inputStage: { stage: 'IXSCAN', indexName: 'status_1_createdAt_-1' },
        },
      },
    },
    { queryName: 'StatusCovered' }
  );
  assert.equal(coveredReport.hasIndexScan, true);
  assert.equal(coveredReport.hasFetchStage, false);
  assert.equal(coveredReport.hasCollectionScan, false);
  assert.equal(coveredReport.totalDocsExamined, 0);
  assert.equal(coveredReport.isCoveredQuery, true);
});

test('2. queryAnalyzer parses aggregation explain output and explainQuery/explainAggregation wrappers invoke explain()', async () => {
  const aggExplain = await explainAggregation(
    {
      collection: { name: 'feedback' },
      aggregate: () => ({
        explain: async (verbosity) => {
          assert.equal(verbosity, 'executionStats');
          return {
            stages: [
              {
                $cursor: {
                  queryPlanner: { namespace: 'municipality_db.feedback' },
                  executionStats: {
                    nReturned: 3,
                    executionTimeMillis: 1,
                    totalKeysExamined: 3,
                    totalDocsExamined: 0,
                    executionStages: {
                      stage: 'PROJECTION_COVERED',
                      inputStage: { stage: 'IXSCAN', indexName: 'rating_1' },
                    },
                  },
                },
              },
              { $group: {} },
            ],
          };
        },
      }),
    },
    [{ $match: {} }, { $group: { _id: null, avg: { $avg: '$rating' } } }],
    { queryName: 'FeedbackRatingAgg' }
  );

  assert.equal(aggExplain.collection, 'feedback');
  assert.equal(aggExplain.hasIndexScan, true);
  assert.equal(aggExplain.isCoveredQuery, true);
  assert.deepEqual(aggExplain.pipelineStages, ['$cursor', '$group']);

  const queryExplain = await explainQuery(
    {
      model: Complaint,
      explain: async (v) => {
        assert.equal(v, 'queryPlanner');
        return {
          queryPlanner: {
            namespace: 'municipality_db.complaints',
            winningPlan: { stage: 'SORT', inputStage: { stage: 'IXSCAN', indexName: 'status_1' } },
          },
        };
      },
    },
    { queryName: 'MockQuery', verbosity: 'queryPlanner' }
  );
  assert.equal(queryExplain.hasInMemorySort, true);
  assert.ok(queryExplain.recommendations.some((r) => /SORT/i.test(r)));
});

test('3. Covered, lean, projected, and cursor-paginated queries configure optimal Mongoose options', () => {
  const userId = new mongoose.Types.ObjectId();
  const roleId = new mongoose.Types.ObjectId();
  const deptId = new mongoose.Types.ObjectId();

  const coveredStatusQ = buildCoveredComplaintStatusQuery('Open');
  assert.equal(coveredStatusQ._mongooseOptions.lean, true);
  assert.deepEqual(coveredStatusQ._fields, { _id: 0, status: 1, createdAt: 1 });

  const coveredCitizenQ = buildCoveredCitizenComplaintQuery(userId, 'Resolved');
  assert.equal(coveredCitizenQ._mongooseOptions.lean, true);
  assert.deepEqual(coveredCitizenQ._fields, { _id: 0, createdBy: 1, status: 1, createdAt: 1 });

  const coveredNotifQ = buildCoveredUnreadNotificationIndexQuery(userId);
  assert.equal(coveredNotifQ._mongooseOptions.lean, true);
  assert.deepEqual(coveredNotifQ._fields, { _id: 0, userId: 1, isRead: 1, createdAt: 1 });

  const coveredUserQ = buildCoveredActiveUsersByRoleQuery(roleId);
  assert.equal(coveredUserQ._mongooseOptions.lean, true);
  assert.deepEqual(coveredUserQ._fields, { _id: 0, isActive: 1, role: 1 });

  const cursor = new Date('2026-12-09T10:00:00.000Z');
  const recentQ = buildRecentComplaintsQuery({ status: 'Open', limit: 250, beforeCreatedAt: cursor });
  assert.equal(recentQ._mongooseOptions.lean, true);
  assert.equal(recentQ.getOptions().limit, 100); // capped at MAX_PAGE_LIMIT
  assert.equal(recentQ.getFilter().createdAt.$lt.toISOString(), cursor.toISOString());

  assert.equal(buildActiveAttendanceQuery(userId)._mongooseOptions.lean, true);
  assert.equal(buildUnreadNotificationsQuery(userId, 15)._mongooseOptions.lean, true);
  assert.equal(buildDepartmentFileQueueQuery(deptId, 'Forwarded', 10)._mongooseOptions.lean, true);
});

test('4. Aggregation pipelines place selective $match and slim $project before $group and Feedback.getAverageRating remains compatible', async () => {
  const statusPipeline = buildComplaintStatusAggregation({
    status: 'Open',
    startDate: '2026-12-01T00:00:00.000Z',
  });
  assert.ok(statusPipeline[0].$match);
  assert.deepEqual(statusPipeline[1], { $project: { _id: 0, status: 1 } });
  assert.ok(statusPipeline[2].$group);

  const attendancePipeline = buildDailyAttendanceSummaryPipeline('2026-12-01', '2026-12-09');
  assert.ok(attendancePipeline[0].$match.attendanceDate);
  assert.ok(attendancePipeline[1].$project);
  assert.ok(attendancePipeline[2].$group);

  const userPipeline = buildUserRoleSummaryPipeline();
  assert.deepEqual(userPipeline[0], { $match: { isActive: true } });
  assert.deepEqual(userPipeline[1], { $project: { _id: 0, role: 1 } });
  assert.ok(userPipeline[3].$lookup.pipeline.some((stage) => stage.$project));

  const filePipeline = buildFileTrackingStatusSummaryPipeline(new mongoose.Types.ObjectId());
  assert.ok(filePipeline[0].$match.targetDepartment);
  assert.deepEqual(filePipeline[1], { $project: { _id: 0, currentStatus: 1 } });

  // Verify Feedback.getAverageRating uses early $project and preserves output shape
  const originalAggregate = Feedback.aggregate;
  let capturedPipeline = null;
  Feedback.aggregate = async (pipeline) => {
    capturedPipeline = pipeline;
    return [{ averageRating: 4.3333, totalCount: 12 }];
  };
  try {
    const ratingRes = await Feedback.getAverageRating({ rating: { $gte: 4 } });
    assert.deepEqual(capturedPipeline[1], { $project: { _id: 0, rating: 1 } });
    assert.deepEqual(ratingRes, { averageRating: 4.33, totalCount: 12 });
  } finally {
    Feedback.aggregate = originalAggregate;
  }

  // Verify parallel dashboard summary aggregation
  const summary = await getDashboardSummary({
    User: { aggregate: async () => [{ roleName: 'Citizen', count: 10 }] },
    Department: { countDocuments: async () => 6 },
    Complaint: { aggregate: async () => [{ _id: 'Open', count: 4 }] },
    Attendance: { aggregate: async () => [{ _id: 'face', totalRecords: 8, lateCount: 1 }] },
    Feedback: { getAverageRating: async () => ({ averageRating: 4.5, totalCount: 2 }) },
  });
  assert.equal(summary.activeDepartmentsCount, 6);
  assert.equal(summary.feedbackSummary.averageRating, 4.5);
});

test('5. Query analysis catalog builds all probes cleanly and User indexes remain duplicate-free', () => {
  const catalog = buildQueryAnalysisCatalog();
  assert.ok(catalog.length >= 12);
  assert.ok(User.schema.indexes().some(([def]) => def.isActive === 1 && def.role === 1));

  const summaries = summarizeSchemaIndexes();
  for (const summary of summaries) {
    assert.deepEqual(summary.duplicates, []);
  }
});
