'use strict';

/**
 * @file backend/src/controllers/auth.controller.js
 * @description Authentication APIs for citizen signup and user login (TASK-BE-004),
 * extensible with JWT/refresh/logout handlers in subsequent tasks.
 */

const bcrypt = require('bcrypt');
const mongoose = require('mongoose');
const User = require('../../models/User');
const AppError = require('../utils/AppError');
const { securityLogger } = require('../config/logger');
const { signAccessToken, DEFAULT_ACCESS_TOKEN_EXPIRES_IN } = require('../utils/jwt');

const MIN_BCRYPT_ROUNDS = 10;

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

      const accessToken = signAccessToken({
        _id: user._id,
        name: user.name,
        role: user.role,
        departmentId: user.departmentId || user.department_id || null,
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
    getProfile,
  };
}

module.exports = {
  MIN_BCRYPT_ROUNDS,
  getSaltRounds,
  resolveCitizenRoleId,
  createAuthController,
  ...createAuthController(),
};
