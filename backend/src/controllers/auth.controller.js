'use strict';

/**
 * @file backend/src/controllers/auth.controller.js
 * @description Authentication APIs for citizen signup and user login (TASK-BE-004),
 * extensible with JWT/refresh/logout handlers in subsequent tasks.
 */

const crypto = require('crypto');
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');
const User = require('../../models/User');
const AuthSession = require('../models/AuthSession');
const AppError = require('../utils/AppError');
const { securityLogger } = require('../config/logger');
const { signAccessToken, DEFAULT_ACCESS_TOKEN_EXPIRES_IN } = require('../utils/jwt');

const MIN_BCRYPT_ROUNDS = 10;
const REFRESH_COOKIE_NAME = 'refreshToken';
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function generateRefreshToken() {
  return crypto.randomBytes(48).toString('hex');
}

function buildRefreshCookieOptions(req) {
  const isProd = process.env.NODE_ENV === 'production';
  const isHttps = isProd || Boolean(req && (req.secure || req.headers['x-forwarded-proto'] === 'https'));
  return {
    httpOnly: true,
    secure: isProd || isHttps,
    sameSite: isProd || isHttps ? 'none' : 'lax',
    path: '/api/v1/auth',
    maxAge: REFRESH_TOKEN_TTL_MS,
  };
}

function getSaltRounds() {
  const configured = Number(process.env.BCRYPT_SALT_ROUNDS || 12);
  return Number.isFinite(configured) && configured >= MIN_BCRYPT_ROUNDS
    ? configured
    : MIN_BCRYPT_ROUNDS;
}

/**
 * Resolves the default Citizen role ID safely without duplicating TASK-DB-002 Role schema.
 * @param {Object} [deps]
 */
async function resolveCitizenRoleId(deps = {}) {
  if (deps.RoleModel) {
    const roleDoc = await deps.RoleModel.findOne({
      $or: [{ code: 'CITIZEN' }, { name: 'Citizen' }],
    }).lean();
    return roleDoc ? roleDoc._id : null;
  }

  if (mongoose.models.Role) {
    const roleDoc = await mongoose.models.Role.findOne({
      $or: [{ code: 'CITIZEN' }, { name: 'Citizen' }],
    }).lean();
    return roleDoc ? roleDoc._id : null;
  }

  if (mongoose.connection && mongoose.connection.db) {
    const roleDoc = await mongoose.connection.db.collection('roles').findOne({
      $or: [{ code: 'CITIZEN' }, { name: 'Citizen' }],
    });
    return roleDoc ? roleDoc._id : null;
  }

  return null;
}

function createAuthController(deps = {}) {
  const UserModel = deps.UserModel || User;
  const SessionModel = deps.AuthSessionModel || AuthSession;
  const hasExplicitSessionModel = Boolean(deps.AuthSessionModel);
  const bcryptLib = deps.bcrypt || bcrypt;
  const resolveRoleFn = deps.resolveCitizenRoleId || (() => resolveCitizenRoleId(deps));

  async function register(req, res, next) {
    try {
      const { name, email, password } = req.body;
      const normalizedEmail = email.toLowerCase().trim();

      const existing = await UserModel.findOne({ email: normalizedEmail }).lean();
      if (existing) {
        return next(
          new AppError('An account with this email already exists.', 409, 'EMAIL_ALREADY_EXISTS')
        );
      }

      const citizenRoleId = await resolveRoleFn();
      if (!citizenRoleId) {
        return next(
          new AppError(
            'Default Citizen role is not configured in database.',
            500,
            'ROLE_CONFIGURATION_MISSING'
          )
        );
      }

      const saltRounds = getSaltRounds();
      const passwordHash = await bcryptLib.hash(password, saltRounds);

      const createdUser = await UserModel.create({
        name,
        email: normalizedEmail,
        passwordHash,
        role: citizenRoleId,
        isActive: true,
      });

      securityLogger.info('User registered successfully', {
        eventCode: 'SEC-AUTH-REGISTER',
        userId: String(createdUser._id),
        ip: req.ip,
        requestId: req.id,
        correlationId: req.correlationId,
      });

      const safeUser =
        typeof createdUser.toJSON === 'function'
          ? createdUser.toJSON()
          : {
              _id: createdUser._id,
              name: createdUser.name,
              email: createdUser.email,
              role: createdUser.role,
              isActive: createdUser.isActive,
            };

      return res.status(201).json({
        success: true,
        message: 'User registered successfully.',
        data: { user: safeUser },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  async function login(req, res, next) {
    try {
      const { email, password } = req.body;
      const normalizedEmail = email.toLowerCase().trim();

      const query = UserModel.findOne({ email: normalizedEmail });
      const user = typeof query.populate === 'function' ? await query.populate('role') : await query;

      if (!user) {
        securityLogger.warn('Failed login attempt: unknown email', {
          eventCode: 'SEC-AUTH-002',
          ip: req.ip,
          reason: 'USER_NOT_FOUND',
          requestId: req.id,
          correlationId: req.correlationId,
        });
        return next(new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS'));
      }

      if (user.isActive === false) {
        securityLogger.warn('Failed login attempt: inactive account', {
          eventCode: 'SEC-AUTH-002',
          userId: String(user._id),
          ip: req.ip,
          reason: 'ACCOUNT_INACTIVE',
          requestId: req.id,
          correlationId: req.correlationId,
        });
        return next(
          new AppError('User account is inactive or suspended.', 403, 'ACCOUNT_INACTIVE')
        );
      }

      const passwordMatches = await bcryptLib.compare(password, user.passwordHash);
      if (!passwordMatches) {
        securityLogger.warn('Failed login attempt: invalid password', {
          eventCode: 'SEC-AUTH-002',
          userId: String(user._id),
          ip: req.ip,
          reason: 'BAD_PASSWORD',
          requestId: req.id,
          correlationId: req.correlationId,
        });
        return next(new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS'));
      }

      securityLogger.info('User login verified', {
        eventCode: 'SEC-AUTH-001',
        userId: String(user._id),
        ip: req.ip,
        requestId: req.id,
        correlationId: req.correlationId,
      });

      const safeUser =
        typeof user.toJSON === 'function'
          ? user.toJSON()
          : {
              _id: user._id,
              name: user.name,
              email: user.email,
              role: user.role,
              isActive: user.isActive,
            };

      let sessionId = null;
      const shouldPersistSession =
        hasExplicitSessionModel ||
        (mongoose.connection && mongoose.connection.readyState === 1);

      if (shouldPersistSession) {
        const rawRefreshToken = generateRefreshToken();
        const tokenFamilyId = crypto.randomUUID();
        const session = await SessionModel.create({
          user_id: user._id,
          refresh_token_hash: hashToken(rawRefreshToken),
          token_family_id: tokenFamilyId,
          device_info: { userAgent: (req.headers && req.headers['user-agent']) || '' },
          ip_address: req.ip || '',
          issued_at: new Date(),
          expires_at: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
        });
        sessionId = String(session._id);
        res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, buildRefreshCookieOptions(req));
      }

      const accessToken = signAccessToken({
        _id: user._id,
        name: user.name,
        role: user.role,
        departmentId: user.departmentId || user.department_id || null,
        sessionId,
      });

      return res.status(200).json({
        success: true,
        message: 'Login successful.',
        data: {
          accessToken,
          expiresIn: process.env.JWT_EXPIRES_IN || DEFAULT_ACCESS_TOKEN_EXPIRES_IN,
          user: safeUser,
        },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  async function refreshToken(req, res, next) {
    try {
      const incomingToken =
        (req.cookies && req.cookies[REFRESH_COOKIE_NAME]) ||
        (req.body && req.body.refreshToken);

      if (!incomingToken || typeof incomingToken !== 'string') {
        return next(new AppError('Refresh token is missing.', 401, 'REFRESH_TOKEN_MISSING'));
      }

      const tokenHash = hashToken(incomingToken);
      const existingSession = await SessionModel.findOne({ refresh_token_hash: tokenHash });

      if (!existingSession) {
        return next(new AppError('Invalid refresh token.', 401, 'INVALID_REFRESH_TOKEN'));
      }

      // Reuse detection: if a rotated/revoked token is replayed, revoke the entire token family
      if (existingSession.revoked_at) {
        await SessionModel.updateMany(
          { token_family_id: existingSession.token_family_id, revoked_at: null },
          { $set: { revoked_at: new Date(), revoke_reason: 'REFRESH_TOKEN_REUSE_DETECTED' } }
        );
        securityLogger.warn('Refresh token reuse detected: revoking token family', {
          eventCode: 'SEC-AUTH-REUSE',
          userId: String(existingSession.user_id),
          tokenFamilyId: existingSession.token_family_id,
          ip: req.ip,
          requestId: req.id,
          correlationId: req.correlationId,
        });
        res.clearCookie(REFRESH_COOKIE_NAME, buildRefreshCookieOptions(req));
        return next(
          new AppError('Refresh token has already been used or revoked.', 401, 'REFRESH_TOKEN_REUSED')
        );
      }

      if (new Date(existingSession.expires_at).getTime() <= Date.now()) {
        return next(new AppError('Refresh token has expired.', 401, 'REFRESH_TOKEN_EXPIRED'));
      }

      const userQuery = UserModel.findById(existingSession.user_id);
      const user =
        typeof userQuery.populate === 'function' ? await userQuery.populate('role') : await userQuery;

      if (!user || user.isActive === false) {
        return next(new AppError('User account unavailable.', 401, 'USER_UNAVAILABLE'));
      }

      // Rotate session: mark current session rotated and issue replacement in same family
      existingSession.revoked_at = new Date();
      existingSession.revoke_reason = 'ROTATED';
      await existingSession.save();

      const nextRawRefreshToken = generateRefreshToken();
      const nextSession = await SessionModel.create({
        user_id: user._id,
        refresh_token_hash: hashToken(nextRawRefreshToken),
        token_family_id: existingSession.token_family_id,
        device_info: { userAgent: (req.headers && req.headers['user-agent']) || '' },
        ip_address: req.ip || '',
        issued_at: new Date(),
        expires_at: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      });

      const accessToken = signAccessToken({
        _id: user._id,
        name: user.name,
        role: user.role,
        departmentId: user.departmentId || user.department_id || null,
        sessionId: String(nextSession._id),
      });

      res.cookie(REFRESH_COOKIE_NAME, nextRawRefreshToken, buildRefreshCookieOptions(req));

      securityLogger.info('Refresh token rotated', {
        eventCode: 'SEC-AUTH-REFRESH',
        userId: String(user._id),
        sessionId: String(nextSession._id),
        ip: req.ip,
        requestId: req.id,
        correlationId: req.correlationId,
      });

      return res.status(200).json({
        success: true,
        message: 'Access token refreshed.',
        data: {
          accessToken,
          expiresIn: process.env.JWT_EXPIRES_IN || DEFAULT_ACCESS_TOKEN_EXPIRES_IN,
        },
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  async function logout(req, res, next) {
    try {
      const rawToken =
        (req.cookies && req.cookies[REFRESH_COOKIE_NAME]) ||
        (req.body && req.body.refreshToken);

      let revokedCount = 0;
      const shouldTouchDb =
        hasExplicitSessionModel ||
        (mongoose.connection && mongoose.connection.readyState === 1);

      if (shouldTouchDb) {
        if (rawToken && typeof rawToken === 'string') {
          const tokenHash = hashToken(rawToken);
          const session = await SessionModel.findOne({ refresh_token_hash: tokenHash });
          if (session && !session.revoked_at) {
            await SessionModel.updateMany(
              { token_family_id: session.token_family_id, revoked_at: null },
              { $set: { revoked_at: new Date(), revoke_reason: 'USER_LOGOUT' } }
            );
            revokedCount += 1;
          }
        } else if (req.user && req.user.sessionId) {
          await SessionModel.updateMany(
            { _id: req.user.sessionId, revoked_at: null },
            { $set: { revoked_at: new Date(), revoke_reason: 'USER_LOGOUT' } }
          );
          revokedCount += 1;
        }
      }

      const clearOpts = buildRefreshCookieOptions(req);
      delete clearOpts.maxAge;
      res.clearCookie(REFRESH_COOKIE_NAME, clearOpts);

      securityLogger.info('User logged out and session revoked', {
        eventCode: 'SEC-AUTH-LOGOUT',
        userId: req.user ? String(req.user.userId) : 'anonymous',
        revokedCount,
        ip: req.ip,
        requestId: req.id,
        correlationId: req.correlationId,
      });

      return res.status(200).json({
        success: true,
        message: 'Logged out successfully. Active refresh session revoked.',
        requestId: req.id,
        correlationId: req.correlationId,
      });
    } catch (err) {
      return next(err);
    }
  }

  function getProfile(req, res) {
    return res.status(200).json({
      success: true,
      data: { user: req.user },
      requestId: req.id,
      correlationId: req.correlationId,
    });
  }

  return {
    register,
    login,
    refreshToken,
    logout,
    getProfile,
  };
}

module.exports = {
  MIN_BCRYPT_ROUNDS,
  REFRESH_COOKIE_NAME,
  hashToken,
  generateRefreshToken,
  buildRefreshCookieOptions,
  getSaltRounds,
  resolveCitizenRoleId,
  createAuthController,
  ...createAuthController(),
};
