'use strict';

/**
 * @file backend/utils/validators/emailValidator.js
 * @description Reusable email syntax and structural domain validator (TASK-DB-015).
 *
 * Does NOT hardcode an allowlist of providers (accepts gmail.com, example.org, college.ac.in, etc.),
 * does NOT perform DNS lookups, and rejects malformed local parts, whitespace, missing TLDs,
 * underscores in domains, consecutive dots, and invalid labels.
 */

const LOCAL_PART_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL_REGEX = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;
const TLD_REGEX = /^[a-zA-Z]{2,63}$/;

const INVALID_EMAIL_MESSAGE = 'Please enter a valid email address format.';
const INVALID_DOMAIN_MESSAGE = 'Email domain format is invalid; please enter a valid email address format.';

/**
 * Normalize an email string (trimmed + lowercased).
 * @param {*} value
 * @returns {*}
 */
function normalizeEmail(value) {
  if (typeof value !== 'string') {
    return value;
  }
  return value.trim().toLowerCase();
}

/**
 * Validate structural domain formatting without restricting providers.
 * @param {string} domain
 * @returns {{ valid: boolean, message?: string }}
 */
function validateEmailDomain(domain) {
  if (typeof domain !== 'string' || !domain || domain.length > 253) {
    return { valid: false, message: INVALID_DOMAIN_MESSAGE };
  }

  if (domain.includes('..') || domain.includes('_')) {
    return { valid: false, message: INVALID_DOMAIN_MESSAGE };
  }

  const labels = domain.split('.');
  if (labels.length < 2) {
    return { valid: false, message: INVALID_DOMAIN_MESSAGE };
  }

  for (const label of labels) {
    if (!DOMAIN_LABEL_REGEX.test(label)) {
      return { valid: false, message: INVALID_DOMAIN_MESSAGE };
    }
  }

  const tld = labels[labels.length - 1];
  if (!TLD_REGEX.test(tld)) {
    return { valid: false, message: INVALID_DOMAIN_MESSAGE };
  }

  return { valid: true };
}

/**
 * Validate standard email structure and domain rules.
 *
 * @param {*} value
 * @param {Object} [options]
 * @param {boolean} [options.required=true]
 * @returns {{ valid: boolean, normalized?: string|null|undefined, message?: string }}
 */
function validateEmail(value, options = {}) {
  const { required = true } = options;

  if (value === undefined || value === null) {
    return required
      ? { valid: false, message: INVALID_EMAIL_MESSAGE }
      : { valid: true, normalized: value };
  }

  if (typeof value !== 'string') {
    return { valid: false, message: INVALID_EMAIL_MESSAGE };
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return required
      ? { valid: false, message: INVALID_EMAIL_MESSAGE }
      : { valid: true, normalized: undefined };
  }

  if (trimmed.length > 254 || /\s/.test(trimmed)) {
    return { valid: false, message: INVALID_EMAIL_MESSAGE };
  }

  const atParts = trimmed.split('@');
  if (atParts.length !== 2) {
    return { valid: false, message: INVALID_EMAIL_MESSAGE };
  }

  const [localPart, domainPart] = atParts;
  if (
    !localPart ||
    localPart.length > 64 ||
    localPart.startsWith('.') ||
    localPart.endsWith('.') ||
    localPart.includes('..') ||
    !LOCAL_PART_REGEX.test(localPart)
  ) {
    return { valid: false, message: INVALID_EMAIL_MESSAGE };
  }

  const domainCheck = validateEmailDomain(domainPart.toLowerCase());
  if (!domainCheck.valid) {
    return { valid: false, message: domainCheck.message };
  }

  return { valid: true, normalized: `${localPart}@${domainPart}`.toLowerCase() };
}

module.exports = {
  INVALID_EMAIL_MESSAGE,
  INVALID_DOMAIN_MESSAGE,
  normalizeEmail,
  validateEmailDomain,
  validateEmail,
};
