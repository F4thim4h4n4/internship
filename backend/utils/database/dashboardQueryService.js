'use strict';

/**
 * @file backend/utils/database/dashboardQueryService.js
 * @description Optimized read-only `.lean()`, `.select()`, covered-index, cursor-paginated,
 * and aggregation pipeline builders for SmartCity dashboard & reporting queries (TASK-DB-016).
 */

const mongoose = require('mongoose');
const User = require('../../models/User');
const Department = require('../../models/Department');
const Complaint = require('../../models/Complaint');
const Attendance = require('../../models/Attendance');
const FileTracking = require('../../models/FileTracking');
const Notification = require('../../models/Notification');
const Feedback = require('../../models/Feedback');

const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 100;

function normalizeLimit(rawLimit) {
  if (typeof rawLimit !== 'number' || !Number.isInteger(rawLimit) || rawLimit < 1) {
    return DEFAULT_PAGE_LIMIT;
  }
  return Math.min(rawLimit, MAX_PAGE_LIMIT);
}

// ---------------------------------------------------------------------------
// Covered Queries (`IXSCAN` + `_id: 0` + indexed projection => 0 FETCH stages)
// ---------------------------------------------------------------------------

/**
 * Covered query returning status + createdAt timestamps from index `{ status: 1, createdAt: -1 }`.
 */
function buildCoveredComplaintStatusQuery(status) {
  return Complaint.find({ status })
    .sort({ createdAt: -1 })
    .select({ _id: 0, status: 1, createdAt: 1 })
    .lean();
}

/**
 * Covered query using `{ createdBy: 1, status: 1, createdAt: -1 }`.
 */
function buildCoveredCitizenComplaintQuery(citizenId, status) {
  return Complaint.find({ createdBy: citizenId, status })
    .sort({ createdAt: -1 })
    .select({ _id: 0, createdBy: 1, status: 1, createdAt: 1 })
    .lean();
}

/**
 * Covered query using `{ userId: 1, isRead: 1, createdAt: -1 }`.
 */
function buildCoveredUnreadNotificationIndexQuery(userId) {
  return Notification.find({ userId, isRead: false })
    .sort({ createdAt: -1 })
    .select({ _id: 0, userId: 1, isRead: 1, createdAt: 1 })
    .lean();
}

/**
 * Covered query using `{ isActive: 1, role: 1 }`.
 */
function buildCoveredActiveUsersByRoleQuery(roleId) {
  return User.find({ isActive: true, role: roleId })
    .select({ _id: 0, isActive: 1, role: 1 })
    .lean();
}

// ---------------------------------------------------------------------------
// Lean, Projected & Cursor-Paginated Queries
// ---------------------------------------------------------------------------

/**
 * Range-paginated recent complaints query avoiding deep `$skip` scans.
 * Backed by `{ status: 1, createdAt: -1 }`.
 */
function buildRecentComplaintsQuery({ status = 'Open', limit = 20, beforeCreatedAt } = {}) {
  const filter = { status };
  if (beforeCreatedAt) {
    filter.createdAt = { $lt: new Date(beforeCreatedAt) };
  }

  return Complaint.find(filter)
    .sort({ createdAt: -1 })
    .select('category description status createdBy createdAt')
    .limit(normalizeLimit(limit))
    .lean();
}

/**
 * Optimized single-session active punch-in lookup backed by `idx_unique_active_attendance_session`.
 */
function buildActiveAttendanceQuery(employeeId) {
  return Attendance.findOne({ employeeId, punchOut: null })
    .select('employeeId punchIn attendanceDate verificationType')
    .lean();
}

/**
 * Optimized unread notifications feed backed by `{ userId: 1, isRead: 1, createdAt: -1 }`.
 */
function buildUnreadNotificationsQuery(userId, limit = 20) {
  return Notification.find({ userId, isRead: false })
    .sort({ createdAt: -1 })
    .select('title message type severity createdAt')
    .limit(normalizeLimit(limit))
    .lean();
}

/**
 * Optimized department incoming files query backed by `{ targetDepartment: 1, currentStatus: 1, transferDate: -1 }`.
 */
function buildDepartmentFileQueueQuery(targetDepartmentId, currentStatus = 'Forwarded', limit = 20) {
  return FileTracking.find({ targetDepartment: targetDepartmentId, currentStatus })
    .sort({ transferDate: -1 })
    .select('trackingNumber sourceDepartment targetDepartment currentStatus transferDate')
    .limit(normalizeLimit(limit))
    .lean();
}

// ---------------------------------------------------------------------------
// Optimized Aggregation Pipelines (Early $match -> Early $project -> $group)
// ---------------------------------------------------------------------------

/**
 * Complaint status summary pipeline placing selective $match and slim $project before $group.
 */
function buildComplaintStatusAggregation({ startDate, endDate, status } = {}) {
  const match = {};
  if (status) {
    match.status = status;
  }
  if (startDate || endDate) {
    match.createdAt = {};
    if (startDate) {
      match.createdAt.$gte = new Date(startDate);
    }
    if (endDate) {
      match.createdAt.$lte = new Date(endDate);
    }
  }

  const pipeline = [];
  if (Object.keys(match).length > 0) {
    pipeline.push({ $match: match });
  }

  pipeline.push(
    { $project: { _id: 0, status: 1 } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
    { $sort: { count: -1 } }
  );
  return pipeline;
}

/**
 * Daily attendance verification summary pipeline backed by `{ attendanceDate: 1 }`.
 */
function buildDailyAttendanceSummaryPipeline(startDate, endDate) {
  const dateFilter = {};
  if (startDate) {
    dateFilter.$gte = new Date(startDate);
  }
  if (endDate) {
    dateFilter.$lte = new Date(endDate);
  }

  const pipeline = [];
  if (Object.keys(dateFilter).length > 0) {
    pipeline.push({ $match: { attendanceDate: dateFilter } });
  }

  pipeline.push(
    {
      $project: {
        _id: 0,
        verificationType: 1,
        late_flag: 1,
      },
    },
    {
      $group: {
        _id: '$verificationType',
        totalRecords: { $sum: 1 },
        lateCount: {
          $sum: { $cond: [{ $eq: ['$late_flag', true] }, 1, 0] },
        },
      },
    },
    { $sort: { totalRecords: -1 } }
  );
  return pipeline;
}

/**
 * Active user role breakdown using covered `{ isActive: 1, role: 1 }` prefix + projected `$lookup`.
 */
function buildUserRoleSummaryPipeline() {
  return [
    { $match: { isActive: true } },
    { $project: { _id: 0, role: 1 } },
    { $group: { _id: '$role', count: { $sum: 1 } } },
    {
      $lookup: {
        from: 'roles',
        let: { roleId: '$_id' },
        pipeline: [
          { $match: { $expr: { $eq: ['$_id', '$$roleId'] } } },
          { $project: { _id: 0, name: 1, code: 1 } },
        ],
        as: 'roleInfo',
      },
    },
    {
      $project: {
        _id: 0,
        roleId: '$_id',
        roleName: { $ifNull: [{ $arrayElemAt: ['$roleInfo.name', 0] }, 'Unknown'] },
        roleCode: { $ifNull: [{ $arrayElemAt: ['$roleInfo.code', 0] }, 'UNKNOWN'] },
        count: 1,
      },
    },
    { $sort: { count: -1 } },
  ];
}

/**
 * File tracking summary grouped by currentStatus for a target department.
 */
function buildFileTrackingStatusSummaryPipeline(targetDepartmentId) {
  const pipeline = [];
  if (targetDepartmentId && mongoose.isValidObjectId(targetDepartmentId)) {
    pipeline.push({
      $match: {
        targetDepartment: new mongoose.Types.ObjectId(String(targetDepartmentId)),
      },
    });
  }

  pipeline.push(
    { $project: { _id: 0, currentStatus: 1 } },
    { $group: { _id: '$currentStatus', count: { $sum: 1 } } },
    { $sort: { count: -1 } }
  );
  return pipeline;
}

/**
 * Aggregate dashboard KPIs concurrently in parallel (avoids sequential waterfall queries).
 */
async function getDashboardSummary(models = {}) {
  const UserModel = models.User || User;
  const DepartmentModel = models.Department || Department;
  const ComplaintModel = models.Complaint || Complaint;
  const AttendanceModel = models.Attendance || Attendance;
  const FeedbackModel = models.Feedback || Feedback;

  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);
  const todayEnd = new Date();
  todayEnd.setUTCHours(23, 59, 59, 999);

  const [
    userByRole,
    activeDepartmentsCount,
    complaintsByStatus,
    attendanceToday,
    feedbackSummary,
  ] = await Promise.all([
    UserModel.aggregate(buildUserRoleSummaryPipeline()),
    DepartmentModel.countDocuments({ isActive: true }),
    ComplaintModel.aggregate(buildComplaintStatusAggregation()),
    AttendanceModel.aggregate(buildDailyAttendanceSummaryPipeline(todayStart, todayEnd)),
    FeedbackModel.getAverageRating(),
  ]);

  return {
    userByRole,
    activeDepartmentsCount,
    complaintsByStatus,
    attendanceToday,
    feedbackSummary,
  };
}

module.exports = {
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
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
};
