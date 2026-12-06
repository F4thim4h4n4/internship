'use strict';

/**
 * @file backend/src/config/logger.js
 * @description Centralized Winston logging engine with recursive PII masking
 * and environment-aware transports (aligned with Logging_Infrastructure_Architecture_v1.0.md).
 */

const fs = require('fs');
const path = require('path');
const winston = require('winston');
require('winston-daily-rotate-file');

const ENV = process.env.NODE_ENV || 'development';
const LOG_DIR = process.env.LOG_DIR || path.resolve(__dirname, '../../logs');
const LOG_LEVEL = process.env.LOG_LEVEL || (ENV === 'production' ? 'info' : 'debug');

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordhash',
  'password_hash',
  'newpassword',
  'new_password',
  'token',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'otp',
  'secret',
  'authorization',
  'cookie',
  'jwt',
  'cvv',
  'card_number',
  'aadhaar',
  'pan',
  'biometric_embedding',
  'face_match_score',
  'template_version',
]);

const REGEX_AADHAAR = /\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/g;
const REGEX_PAN = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g;
const REGEX_EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const REGEX_PHONE = /\b(?:\+?91)?[6-9]\d{9}\b/g;
const REGEX_CREDIT_CARD = /\b(?:\d[ -]*?){13,16}\b/g;

function sanitizeValue(value, seen = new WeakSet()) {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === 'string') {
    return value
      .replace(/[\r\n]+/g, ' ')
      .replace(REGEX_AADHAAR, 'XXXX-XXXX-XXXX')
      .replace(REGEX_PAN, 'XXXXX0000X')
      .replace(REGEX_EMAIL, (match) => {
        const parts = match.split('@');
        return `${parts[0][0]}***@${parts[1]}`;
      })
      .replace(REGEX_PHONE, 'XXXXXX0000')
      .replace(REGEX_CREDIT_CARD, 'XXXX-XXXX-XXXX-XXXX');
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, seen));
  }

  if (typeof value === 'object') {
    if (seen.has(value)) {
      return '[Circular]';
    }
    seen.add(value);

    const clone = {};
    for (const key of Object.keys(value)) {
      if (SENSITIVE_KEYS.has(key.toLowerCase())) {
        clone[key] = '[REDACTED]';
      } else {
        clone[key] = sanitizeValue(value[key], seen);
      }
    }
    return clone;
  }

  return value;
}

const maskingFormat = winston.format((info) => {
  const sanitized = sanitizeValue(info);
  if (info instanceof Error) {
    sanitized.message = sanitizeValue(info.message);
    sanitized.stack = info.stack;
  }
  return sanitized;
});

const baseFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DDTHH:mm:ss.SSSZZ' }),
  maskingFormat(),
  winston.format.json()
);

function ensureLogDirectory(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function createDailyRotateTransport(filename, level) {
  ensureLogDirectory(LOG_DIR);
  return new winston.transports.DailyRotateFile({
    filename: path.join(LOG_DIR, `${filename}-%DATE%.log`),
    datePattern: 'YYYY-MM-DD',
    zippedArchive: true,
    maxSize: '20m',
    maxFiles: '180d',
    level,
    auditFile: path.join(LOG_DIR, '.audit', `audit-${filename}.json`),
    format: baseFormat,
  });
}

function buildTransports(moduleFile) {
  if (ENV === 'test') {
    return [
      new winston.transports.Console({
        silent: true,
        format: baseFormat,
      }),
    ];
  }

  const list = [
    createDailyRotateTransport(moduleFile || 'combined', LOG_LEVEL),
  ];

  if (!moduleFile) {
    list.push(createDailyRotateTransport('error', 'error'));
  }

  if (ENV === 'development') {
    list.push(
      new winston.transports.Console({
        level: 'debug',
        format: winston.format.combine(
          winston.format.colorize(),
          winston.format.timestamp({ format: 'HH:mm:ss' }),
          winston.format.printf((info) => {
            const { timestamp, level, message, ...meta } = info;
            const metaStr = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
            return `[${timestamp}] ${level}: ${message}${metaStr}`;
          })
        ),
      })
    );
  } else {
    // Cloud platforms (Render) capture stdout JSON logs across container restarts
    list.push(
      new winston.transports.Console({
        level: LOG_LEVEL,
        format: baseFormat,
      })
    );
  }

  return list;
}

const logger = winston.createLogger({
  level: LOG_LEVEL,
  format: baseFormat,
  defaultMeta: { service: 'kottakkal-backend' },
  transports: buildTransports(),
  exitOnError: false,
});

const securityLogger = winston.createLogger({
  level: 'info',
  format: baseFormat,
  defaultMeta: { service: 'kottakkal-backend', module: 'security' },
  transports: buildTransports('security'),
  exitOnError: false,
});

const auditLogger = winston.createLogger({
  level: 'info',
  format: baseFormat,
  defaultMeta: { service: 'kottakkal-backend', module: 'audit' },
  transports: buildTransports('audit'),
  exitOnError: false,
});

module.exports = {
  logger,
  securityLogger,
  auditLogger,
  sanitizeValue,
};
