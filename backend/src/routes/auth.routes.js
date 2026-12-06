'use strict';

/**
 * @file backend/src/routes/auth.routes.js
 * @description Authentication router (TASK-BE-004).
 */

const express = require('express');
const { register, login } = require('../controllers/auth.controller');
const { validate } = require('../middleware/validate');
const { registerSchema, loginSchema } = require('../validators/auth.validator');
const { authLimiter } = require('../middleware/rateLimiter');

function createAuthRouter(controller = { register, login }) {
  const router = express.Router();

  router.post('/register', authLimiter, validate({ body: registerSchema }), controller.register);
  router.post('/login', authLimiter, validate({ body: loginSchema }), controller.login);

  return router;
}

module.exports = createAuthRouter();
module.exports.createAuthRouter = createAuthRouter;
