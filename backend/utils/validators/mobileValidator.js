'use strict';

/**
 * @file backend/utils/validators/mobileValidator.js
 * @description Reusable Indian 10-digit mobile number validation utility (TASK-DB-015).
 */

const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;
const DEFAULT_MOBILE_ERROR = 'Please enter a valid 10-digit Indian mobile number.';

/**
 * Normalize raw mobile input (trimming surrounding whitespace).
 * Preserves non-strings untouched so strict validation rejects bad types cleanly.
 *
 * @param {*} value
 * @returns {*}
 */
function normalizeMobileNumber(value) {
  if (typeof value !== 'string') {
    return value;
  }
  return value.trim();
}

/**
 * Validate a 10-digit Indian mobile number (`/^[6-9]\d{9}$/`).
 *
 * @param {*} value
 * @param {Object} [options]
 * @param {boolean} [options.required=false]
 * @returns {{ valid: boolean, normalized?: string|null|undefined, message?: string }}
 */
function validateIndianMobile(value, options = {}) {
  const { required = false } = options;

  if (value === undefined || value === null) {
    return required
      ? { valid: false, message: DEFAULT_MOBILE_ERROR }
      : { valid: true, normalized: value };
  }

  if (typeof value !== 'string') {
    return { valid: false, message: DEFAULT_MOBILE_ERROR };
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return required
      ? { valid: false, message: DEFAULT_MOBILE_ERROR }
      : { valid: true, normalized: undefined };
  }

  if (!INDIAN_MOBILE_REGEX.test(trimmed)) {
    return { valid: false, message: DEFAULT_MOBILE_ERROR };
  }

  return { valid: true, normalized: trimmed };
}

/**
 * Mongoose validator predicate for optional or required Indian mobile fields.
 */
function isValidIndianMobile(value, options = {}) {
  return validateIndianMobile(value, options).valid;
}

module.exports = {
  INDIAN_MOBILE_REGEX,
  DEFAULT_MOBILE_ERROR,
  normalizeMobileNumber,
  validateIndianMobile,
  isValidIndianMobile,
};
