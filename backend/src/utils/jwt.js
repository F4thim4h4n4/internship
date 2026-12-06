'use strict';

/**
 * @file backend/src/utils/jwt.js
 * @description JWT access token signing and verification helpers (TASK-BE-005).
 * Enforces short 15-minute access token lifetime and standardized claims payload.
 */

const jwt = require('jsonwebtoken');

const DEFAULT_ACCESS_TOKEN_EXPIRES_IN = '15m';

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || !secret.trim()) {
    throw new Error('JWT_SECRET environment variable is not configured.');
  }
  return secret;
}

/**
 * Builds the canonical JWT access token claims payload.
 *
 * @param {Object} user
 * @returns {Object}
 */
function buildAccessTokenPayload(user) {
  const userId = String(user._id || user.userId || user.id);
  const roleObj = user.role && typeof user.role === 'object' ? user.role : null;
  const roleId = roleObj && roleObj._id ? String(roleObj._id) : user.role ? String(user.role) : null;
  const roleCode =
    user.roleCode ||
    (roleObj && (roleObj.code || roleObj.name)) ||
    (typeof user.role === 'string' && !/^[0-9a-fA-F]{24}$/.test(user.role) ? user.role : 'CITIZEN');
  const departmentId = user.departmentId || user.department_id || null;

  const payload = {
    sub: userId,
    userId,
    name: user.name,
    role: roleId,
    roleCode: String(roleCode).toUpperCase(),
    departmentId: departmentId ? String(departmentId) : null,
  };

  if (user.sessionId) {
    payload.sessionId = String(user.sessionId);
  }

  return payload;
}

/**
 * Signs a short-lived JWT access token (default: 15 minutes).
 *
 * @param {Object} user
 * @param {Object} [options]
 * @param {string} [options.secret]
 * @param {string|number} [options.expiresIn='15m']
 * @returns {string}
 */
function signAccessToken(user, options = {}) {
  const secret = options.secret || getJwtSecret();
  const expiresIn = options.expiresIn || process.env.JWT_EXPIRES_IN || DEFAULT_ACCESS_TOKEN_EXPIRES_IN;
  const payload = buildAccessTokenPayload(user);

  return jwt.sign(payload, secret, {
    algorithm: 'HS256',
    expiresIn,
    issuer: 'kottakkal-smas-api',
  });
}

/**
 * Verifies a JWT access token and returns its decoded claims.
 *
 * @param {string} token
 * @param {Object} [options]
 * @param {string} [options.secret]
 * @returns {Object}
 */
function verifyAccessToken(token, options = {}) {
  const secret = options.secret || getJwtSecret();
  return jwt.verify(token, secret, {
    algorithms: ['HS256'],
    issuer: 'kottakkal-smas-api',
  });
}

module.exports = {
  DEFAULT_ACCESS_TOKEN_EXPIRES_IN,
  buildAccessTokenPayload,
  signAccessToken,
  verifyAccessToken,
};
