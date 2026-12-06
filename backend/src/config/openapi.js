'use strict';

/**
 * @file backend/src/config/openapi.js
 * @description OpenAPI 3.0.3 specification for the Smart Municipal Assistance System API (TASK-BE-020).
 */

const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Smart Municipal Citizen Assistance & Staff Attendance API',
    version: '1.0.0',
    description:
      'REST API documentation for authentication, RBAC, complaints, public file tracking, feedback, biometric attendance, notifications, audit logs, and admin configuration.',
  },
  servers: [
    {
      url: '/api/v1',
      description: 'Version 1 API Base',
    },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          error: {
            type: 'object',
            properties: {
              code: { type: 'string', example: 'VALIDATION_ERROR' },
              message: { type: 'string', example: 'Request validation failed.' },
            },
          },
          requestId: { type: 'string' },
          correlationId: { type: 'string' },
        },
      },
      AuthRegisterRequest: {
        type: 'object',
        required: ['name', 'email', 'password'],
        properties: {
          name: { type: 'string', example: 'Citizen Fatima' },
          email: { type: 'string', format: 'email', example: 'fatima@kottakkal.gov.in' },
          password: { type: 'string', minLength: 8, example: 'StrongPass#123' },
        },
      },
      AuthLoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string' },
        },
      },
      ComplaintCreateRequest: {
        type: 'object',
        required: ['title', 'description', 'category'],
        properties: {
          title: { type: 'string', example: 'Street light outage near Ward 4' },
          description: { type: 'string', example: 'Lamp post #14 has been dark for three days.' },
          category: { type: 'string', example: 'street_lighting' },
          wardId: { type: 'string', example: 'WARD-04' },
          priority: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
        },
      },
      FeedbackCreateRequest: {
        type: 'object',
        required: ['complaintId', 'rating'],
        properties: {
          complaintId: { type: 'string' },
          rating: { type: 'integer', minimum: 1, maximum: 5 },
          comment: { type: 'string' },
        },
      },
      AttendancePunchRequest: {
        type: 'object',
        required: ['punchType', 'longitude', 'latitude', 'biometricConsent'],
        properties: {
          punchType: { type: 'string', enum: ['check_in', 'check_out'] },
          longitude: { type: 'number', example: 75.991 },
          latitude: { type: 'number', example: 11.001 },
          biometricConsent: { type: 'boolean', example: true },
          faceVerified: { type: 'boolean', example: true },
          faceConfidence: { type: 'number', minimum: 0, maximum: 1, example: 0.94 },
        },
      },
    },
  },
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'API health and database readiness diagnostics',
        responses: { 200: { description: 'Healthy' }, 503: { description: 'Degraded' } },
      },
    },
    '/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Register a new citizen account',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthRegisterRequest' } } },
        },
        responses: {
          201: { description: 'Registered' },
          409: { description: 'Duplicate email', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Authenticate and issue JWT access + HttpOnly refresh token',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthLoginRequest' } } },
        },
        responses: { 200: { description: 'Authenticated' }, 401: { description: 'Invalid credentials' } },
      },
    },
    '/auth/refresh': {
      post: {
        tags: ['Auth'],
        summary: 'Rotate refresh token cookie and issue fresh access token',
        responses: { 200: { description: 'Refreshed' }, 401: { description: 'Invalid or reused token' } },
      },
    },
    '/auth/logout': {
      post: {
        tags: ['Auth'],
        summary: 'Revoke active refresh session and clear cookie',
        responses: { 200: { description: 'Logged out' } },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Return authenticated user profile',
        security: [{ bearerAuth: [] }],
        responses: { 200: { description: 'User profile' }, 401: { description: 'Unauthorized' } },
      },
    },
    '/complaints': {
      get: {
        tags: ['Complaints'],
        summary: 'List complaints scoped by RBAC role',
        security: [{ bearerAuth: [] }],
        responses: { 200: { description: 'Complaints list' } },
      },
      post: {
        tags: ['Complaints'],
        summary: 'Submit a new municipal complaint',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ComplaintCreateRequest' } } },
        },
        responses: { 201: { description: 'Created' } },
      },
    },
    '/complaints/{id}': {
      get: {
        tags: ['Complaints'],
        summary: 'Get complaint details with ownership checks',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Complaint details' }, 403: { description: 'Forbidden' } },
      },
      patch: {
        tags: ['Complaints'],
        summary: 'Update complaint details or status',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Updated' } },
      },
    },
    '/complaints/{id}/assign': {
      patch: {
        tags: ['Complaints'],
        summary: 'Assign complaint to a staff member',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Assigned' } },
      },
    },
    '/file-tracking/{fileNo}': {
      get: {
        tags: ['File Tracking'],
        summary: 'Public file tracking lookup (internal notes redacted)',
        parameters: [{ name: 'fileNo', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Public timeline' }, 404: { description: 'Not found' } },
      },
    },
    '/feedback': {
      post: {
        tags: ['Feedback'],
        summary: 'Submit rating (1-5) for a completed complaint',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/FeedbackCreateRequest' } } },
        },
        responses: { 201: { description: 'Submitted' }, 409: { description: 'Already locked' } },
      },
    },
    '/attendance/punch': {
      post: {
        tags: ['Attendance'],
        summary: 'Record staff check-in/out punch with biometric consent validation',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/AttendancePunchRequest' } } },
        },
        responses: { 201: { description: 'Recorded' }, 403: { description: 'Consent required' } },
      },
    },
    '/attendance': {
      get: {
        tags: ['Attendance'],
        summary: 'List attendance logs scoped by role',
        security: [{ bearerAuth: [] }],
        responses: { 200: { description: 'Attendance list' } },
      },
    },
    '/admin/departments': {
      get: {
        tags: ['Admin'],
        summary: 'List municipal departments',
        security: [{ bearerAuth: [] }],
        responses: { 200: { description: 'Departments list' } },
      },
      post: {
        tags: ['Admin'],
        summary: 'Create a municipal department',
        security: [{ bearerAuth: [] }],
        responses: { 201: { description: 'Created' } },
      },
    },
    '/admin/settings/{key}': {
      put: {
        tags: ['Admin'],
        summary: 'Upsert SLA or system configuration setting',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'key', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Updated' } },
      },
    },
    '/admin/users/{userId}/role': {
      patch: {
        tags: ['Admin'],
        summary: 'Assign role and department to a user',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'userId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Role updated' } },
      },
    },
    '/notifications': {
      get: {
        tags: ['Notifications'],
        summary: 'List current user notifications',
        security: [{ bearerAuth: [] }],
        responses: { 200: { description: 'Notifications list' } },
      },
      post: {
        tags: ['Notifications'],
        summary: 'Create/dispatch a notification record',
        security: [{ bearerAuth: [] }],
        responses: { 201: { description: 'Dispatched' } },
      },
    },
    '/notifications/{id}/read': {
      patch: {
        tags: ['Notifications'],
        summary: 'Mark notification as read',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Marked read' } },
      },
    },
    '/audit-logs': {
      get: {
        tags: ['Audit'],
        summary: 'Query hash-chained audit logs (Admin & System Auditor)',
        security: [{ bearerAuth: [] }],
        responses: { 200: { description: 'Audit logs' } },
      },
    },
  },
};

module.exports = openApiSpec;
