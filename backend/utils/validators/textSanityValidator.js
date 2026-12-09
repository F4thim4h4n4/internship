'use strict';

/**
 * @file backend/utils/validators/textSanityValidator.js
 * @description General input sanity validators preserving legitimate English & Malayalam Unicode text (TASK-DB-015).
 */

/**
 * Validate trimmed non-empty text with optional min/max length bounds.
 * Preserves legitimate Malayalam Unicode (including ZWJ/ZWNJ), English letters, digits, and punctuation.
 *
 * @param {*} value
 * @param {Object} [options]
 * @param {string} [options.fieldName='Field']
 * @param {boolean} [options.required=true]
 * @param {number} [options.minLength=1]
 * @param {number} [options.maxLength=2000]
 * @returns {{ valid: boolean, trimmed?: string, message?: string }}
 */
function validateSanitizedText(value, options = {}) {
  const {
    fieldName = 'Field',
    required = true,
    minLength = 1,
    maxLength = 2000,
  } = options;

  if (value === undefined || value === null) {
    return required
      ? { valid: false, message: `${fieldName} is required.` }
      : { valid: true, trimmed: value };
  }

  if (typeof value !== 'string') {
    return { valid: false, message: `${fieldName} must be a valid string.` };
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return required
      ? { valid: false, message: `${fieldName} cannot be empty or whitespace-only.` }
      : { valid: true, trimmed: '' };
  }

  if (trimmed.length < minLength) {
    return {
      valid: false,
      message: `${fieldName} must be at least ${minLength} characters.`,
    };
  }

  if (trimmed.length > maxLength) {
    return {
      valid: false,
      message: `${fieldName} must not exceed ${maxLength} characters.`,
    };
  }

  return { valid: true, trimmed };
}

module.exports = {
  validateSanitizedText,
};
