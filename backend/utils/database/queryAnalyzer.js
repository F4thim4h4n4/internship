'use strict';

/**
 * @file backend/utils/database/queryAnalyzer.js
 * @description Reusable MongoDB query execution plan (`explain()`) analyzer for
 * detecting collection scans, verifying index utilization and covered queries,
 * inspecting aggregation cursor stages, and recommending optimizations (TASK-DB-016).
 */

const ALLOWED_EXPLAIN_VERBOSITIES = Object.freeze([
  'queryPlanner',
  'executionStats',
  'allPlansExecution',
]);

const INDEX_SCAN_STAGES = new Set([
  'IXSCAN',
  'COUNT_SCAN',
  'IDHACK',
  'GEO_NEAR_2DSPHERE',
  'DISTINCT_SCAN',
]);

/**
 * Traverse a MongoDB winningPlan / executionStages tree to extract stage names and index metadata.
 *
 * @param {Object|null} node
 * @param {Array<string>} [stages]
 * @param {Set<string>} [indexNames]
 * @returns {{ stages: Array<string>, indexNames: Array<string> }}
 */
function extractPlanStages(node, stages = [], indexNames = new Set()) {
  if (!node || typeof node !== 'object') {
    return { stages, indexNames: [...indexNames] };
  }

  if (typeof node.stage === 'string') {
    stages.push(node.stage);
    if (typeof node.indexName === 'string' && node.indexName.trim()) {
      indexNames.add(node.indexName.trim());
    }
  }

  if (node.inputStage) {
    extractPlanStages(node.inputStage, stages, indexNames);
  }

  if (Array.isArray(node.inputStages)) {
    for (const child of node.inputStages) {
      extractPlanStages(child, stages, indexNames);
    }
  }

  if (node.shards && typeof node.shards === 'object') {
    for (const shardNode of Object.values(node.shards)) {
      if (shardNode && shardNode.winningPlan) {
        extractPlanStages(shardNode.winningPlan, stages, indexNames);
      }
      if (shardNode && shardNode.executionStages) {
        extractPlanStages(shardNode.executionStages, stages, indexNames);
      }
    }
  }

  return { stages, indexNames: [...indexNames] };
}

/**
 * Normalize MongoDB `explain()` output across `find()` and `aggregate()` cursors.
 *
 * @param {Object} explainOutput
 * @returns {{ queryPlanner: Object, executionStats: Object, pipelineStages: Array<string> }}
 */
function unwrapExplainPayload(explainOutput) {
  if (!explainOutput || typeof explainOutput !== 'object') {
    return { queryPlanner: {}, executionStats: {}, pipelineStages: [] };
  }

  // Aggregation explain format wraps cursor plan in `stages[0].$cursor`
  if (Array.isArray(explainOutput.stages) && explainOutput.stages.length > 0) {
    const pipelineStages = explainOutput.stages.map((st) => Object.keys(st)[0]).filter(Boolean);
    const cursorStage = explainOutput.stages.find((st) => st && st.$cursor);
    const cursorPlan = cursorStage ? cursorStage.$cursor : {};
    return {
      queryPlanner: cursorPlan.queryPlanner || explainOutput.queryPlanner || {},
      executionStats: cursorPlan.executionStats || explainOutput.executionStats || {},
      pipelineStages,
    };
  }

  return {
    queryPlanner: explainOutput.queryPlanner || {},
    executionStats: explainOutput.executionStats || {},
    pipelineStages: [],
  };
}

/**
 * Analyze raw MongoDB `.explain()` output and generate structured metrics & recommendations.
 *
 * @param {Object} explainOutput
 * @param {Object} [meta]
 * @param {string} [meta.queryName]
 * @param {string} [meta.collection]
 * @param {string} [meta.verbosity='executionStats']
 * @returns {Object} Structured query analysis record
 */
function analyzeExplainOutput(explainOutput, meta = {}) {
  const { queryPlanner, executionStats, pipelineStages } = unwrapExplainPayload(explainOutput);
  const rootStage =
    executionStats.executionStages || queryPlanner.winningPlan || {};

  const { stages, indexNames } = extractPlanStages(rootStage);
  const winningStage = stages[0] || rootStage.stage || 'UNKNOWN';

  const hasCollectionScan = stages.includes('COLLSCAN');
  const hasIndexScan = stages.some((stage) => INDEX_SCAN_STAGES.has(stage));
  const hasFetchStage = stages.includes('FETCH');
  const hasInMemorySort = stages.includes('SORT');

  const nReturned = Number.isFinite(executionStats.nReturned)
    ? executionStats.nReturned
    : null;
  const totalKeysExamined = Number.isFinite(executionStats.totalKeysExamined)
    ? executionStats.totalKeysExamined
    : null;
  const totalDocsExamined = Number.isFinite(executionStats.totalDocsExamined)
    ? executionStats.totalDocsExamined
    : null;
  const executionTimeMillis = Number.isFinite(executionStats.executionTimeMillis)
    ? executionStats.executionTimeMillis
    : null;

  // Truly covered query requires an index scan, NO document FETCH stage, NO COLLSCAN,
  // and (when executionStats are present) zero documents examined.
  const isCoveredQuery = Boolean(
    hasIndexScan &&
      !hasFetchStage &&
      !hasCollectionScan &&
      (totalDocsExamined === null ? stages.includes('PROJECTION_COVERED') : totalDocsExamined === 0)
  );

  const recommendations = [];
  if (hasCollectionScan) {
    recommendations.push(
      'COLLSCAN detected: evaluate selective compound or single-field index alignment if collection grows large.'
    );
  }
  if (hasInMemorySort) {
    recommendations.push(
      'In-memory SORT stage detected: include sort fields as index suffix matching Equality -> Sort -> Range order.'
    );
  }
  if (hasFetchStage && hasIndexScan) {
    recommendations.push(
      'Index used with FETCH stage (not covered): project `_id: 0` and only indexed fields where a covered query is desired.'
    );
  }
  if (
    totalDocsExamined !== null &&
    nReturned !== null &&
    nReturned > 0 &&
    totalDocsExamined > nReturned * 5
  ) {
    recommendations.push(
      `Low selectivity ratio (totalDocsExamined=${totalDocsExamined} vs nReturned=${nReturned}): tighten compound index prefix.`
    );
  }

  return {
    queryName: meta.queryName || 'UnnamedQuery',
    collection:
      meta.collection ||
      (queryPlanner.namespace ? String(queryPlanner.namespace).split('.').slice(1).join('.') : 'unknown'),
    verbosity: meta.verbosity || 'executionStats',
    winningStage,
    stages,
    pipelineStages,
    indexNames,
    hasCollectionScan,
    hasIndexScan,
    hasFetchStage,
    hasInMemorySort,
    isCoveredQuery,
    nReturned,
    totalKeysExamined,
    totalDocsExamined,
    executionTimeMillis,
    efficiencyRatio:
      nReturned !== null && totalDocsExamined !== null
        ? Number((nReturned / Math.max(totalDocsExamined, 1)).toFixed(3))
        : null,
    recommendations,
  };
}

/**
 * Execute `.explain(verbosity)` against a Mongoose Query and analyze the plan.
 *
 * @param {import('mongoose').Query} mongooseQuery
 * @param {Object} [options]
 */
async function explainQuery(mongooseQuery, options = {}) {
  if (!mongooseQuery || typeof mongooseQuery.explain !== 'function') {
    throw new Error('A valid Mongoose Query with explain() support is required.');
  }

  const verbosity = ALLOWED_EXPLAIN_VERBOSITIES.includes(options.verbosity)
    ? options.verbosity
    : 'executionStats';

  const explainResult = await mongooseQuery.explain(verbosity);
  const collection =
    options.collection ||
    (mongooseQuery.model && mongooseQuery.model.collection && mongooseQuery.model.collection.name) ||
    'unknown';

  return analyzeExplainOutput(explainResult, {
    queryName: options.queryName,
    collection,
    verbosity,
  });
}

/**
 * Execute `.explain(verbosity)` against a Mongoose Aggregation pipeline and analyze the plan.
 *
 * @param {import('mongoose').Model} Model
 * @param {Array<Object>} pipeline
 * @param {Object} [options]
 */
async function explainAggregation(Model, pipeline, options = {}) {
  if (!Model || typeof Model.aggregate !== 'function' || !Array.isArray(pipeline)) {
    throw new Error('A valid Mongoose Model and aggregation pipeline array are required.');
  }

  const verbosity = ALLOWED_EXPLAIN_VERBOSITIES.includes(options.verbosity)
    ? options.verbosity
    : 'executionStats';

  const explainResult = await Model.aggregate(pipeline).explain(verbosity);
  const collection =
    options.collection || (Model.collection && Model.collection.name) || 'unknown';

  return analyzeExplainOutput(explainResult, {
    queryName: options.queryName,
    collection,
    verbosity,
  });
}

module.exports = {
  ALLOWED_EXPLAIN_VERBOSITIES,
  INDEX_SCAN_STAGES,
  extractPlanStages,
  unwrapExplainPayload,
  analyzeExplainOutput,
  explainQuery,
  explainAggregation,
};
