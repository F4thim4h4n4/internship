'use strict';

/**
 * @file backend/src/validators/complaint.validator.js
 * @description Zod validation schemas for complaint creation, update, assignment, and query filters.
 */

const { z } = require('zod');

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

const objectIdString = z.string().regex(OBJECT_ID_REGEX, 'Must be a valid 24-character ObjectId.');

const geoPointSchema = z.object({
  type: z.literal('Point').default('Point'),
  coordinates: z
    .tuple([
      z.number().min(-180, 'Longitude must be >= -180').max(180, 'Longitude must be <= 180'),
      z.number().min(-90, 'Latitude must be >= -90').max(90, 'Latitude must be <= 90'),
    ])
    .describe('[longitude, latitude]'),
});

const createComplaintSchema = z.object({
  title: z.string().trim().min(5, 'Title must be at least 5 characters.').max(200),
  description: z.string().trim().min(10, 'Description must be at least 10 characters.').max(3000),
  category: z.string().trim().min(2).max(100),
  wardId: z.string().trim().min(1).max(64).optional(),
  departmentId: objectIdString.optional(),
  priority: z.enum(['low', 'medium', 'high', 'critical']).default('medium'),
  location: geoPointSchema.optional(),
  attachments: z.array(objectIdString).max(5).optional(),
});

const updateComplaintSchema = z
  .object({
    title: z.string().trim().min(5).max(200).optional(),
    description: z.string().trim().min(10).max(3000).optional(),
    priority: z.enum(['low', 'medium', 'high', 'critical']).optional(),
    status: z
      .enum(['submitted', 'assigned', 'in_progress', 'resolved', 'rejected', 'closed'])
      .optional(),
    publicNote: z.string().trim().max(1000).optional(),
    officerNote: z.string().trim().max(1000).optional(),
    resolutionProofIds: z.array(objectIdString).max(5).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one updatable field must be provided.',
  });

const assignComplaintSchema = z.object({
  assignedStaffId: objectIdString,
  departmentId: objectIdString.optional(),
  remarks: z.string().trim().max(500).optional(),
});

const complaintIdParamsSchema = z.object({
  id: objectIdString,
});

const listComplaintsQuerySchema = z.object({
  status: z
    .enum(['submitted', 'assigned', 'in_progress', 'resolved', 'rejected', 'closed'])
    .optional(),
  priority: z.enum(['low', 'medium', 'high', 'critical']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

module.exports = {
  OBJECT_ID_REGEX,
  objectIdString,
  createComplaintSchema,
  updateComplaintSchema,
  assignComplaintSchema,
  complaintIdParamsSchema,
  listComplaintsQuerySchema,
};
