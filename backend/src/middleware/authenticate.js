'use strict';

/**
 * @file backend/src/middleware/authenticate.js
 * @description Express JWT verification middleware (TASK-BE-005).
 */

const AppError = require('../utils/AppError');
const { verifyAccessToken } = require('../utils/jwt');

/**
 * Extracts a Bearer token from the Authorization header (or accessToken cookie).
 * @param {import('express').Request} req
 * @returns {string|null}
 */
function extractToken(req) {
  const authHeader = req.headers && req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      return token;
    }
  }
  if (req.cookies && typeof req.cookies.accessToken === 'string' && req.cookies.accessToken.trim()) {
    return req.cookies.accessToken.trim();
  }
  return null;
}

/**
 * Middleware enforcing a valid JWT access token and attaching `req.user`.
 */
function authenticate(req, _res, next) {
  const token = extractToken(req);

  if (!token) {
    return next(
      new AppError('Authentication token is missing.', 401, 'AUTHENTICATION_REQUIRED')
    );
  }

  try {
    const decoded = verifyAccessToken(token);
    req.user = {
      _id: decoded.userId || decoded.sub,
      userId: decoded.userId || decoded.sub,
      name: decoded.name,
      role: decoded.role,
      roleCode: decoded.roleCode,
      departmentId: decoded.departmentId || null,
      sessionId: decoded.sessionId || null,
    };
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  extractToken,
  authenticate,
};
