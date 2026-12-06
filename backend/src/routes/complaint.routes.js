'use strict';

/**
 * @file backend/src/routes/complaint.routes.js
 * @description Grievance complaint CRUD & assignment routes (TASK-BE-012).
 */

const express = require('express');
const controller = require('../controllers/complaint.controller');
const { authenticate } = require('../middleware/authenticate');
const { authorizePermissions } = require('../middleware/authorize');
const { validate } = require('../middleware/validate');
const {
  createComplaintSchema,
  updateComplaintSchema,
  assignComplaintSchema,
  complaintIdParamsSchema,
  listComplaintsQuerySchema,
} = require('../validators/complaint.validator');

function createComplaintRouter(ctrl = controller) {
  const router = express.Router();

  router.use(authenticate);

  router.post(
    '/',
    authorizePermissions('complaints:create'),
    validate({ body: createComplaintSchema }),
    ctrl.createComplaint
  );

  router.get(
    '/',
    authorizePermissions(
      ['complaints:read_own', 'complaints:read_assigned', 'complaints:read_department', 'complaints:read_all'],
      { mode: 'any' }
    ),
    validate({ query: listComplaintsQuerySchema }),
    ctrl.listComplaints
  );

  router.get(
    '/:id',
    authorizePermissions(
      ['complaints:read_own', 'complaints:read_assigned', 'complaints:read_department', 'complaints:read_all'],
      { mode: 'any' }
    ),
    validate({ params: complaintIdParamsSchema }),
    ctrl.getComplaintById
  );

  router.patch(
    '/:id',
    authorizePermissions(
      ['complaints:update_own', 'complaints:update_assigned', 'complaints:update_department', 'complaints:update_all'],
      { mode: 'any' }
    ),
    validate({ params: complaintIdParamsSchema, body: updateComplaintSchema }),
    ctrl.updateComplaint
  );

  router.patch(
    '/:id/assign',
    authorizePermissions('complaints:assign'),
    validate({ params: complaintIdParamsSchema, body: assignComplaintSchema }),
    ctrl.assignComplaint
  );

  return router;
}

module.exports = createComplaintRouter();
module.exports.createComplaintRouter = createComplaintRouter;
