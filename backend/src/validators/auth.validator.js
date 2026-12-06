'use strict';

/**
 * @file backend/src/validators/auth.validator.js
 * @description Zod validation schemas for registration, login, and token endpoints.
 */

const { z } = require('zod');

const registerSchema = z.object({
  name: z
    .string({ required_error: 'Name is required.' })
    .trim()
    .min(2, 'Name must be at least 2 characters.')
    .max(100, 'Name must not exceed 100 characters.'),
  email: z
    .string({ required_error: 'Email is required.' })
    .trim()
    .toLowerCase()
    .email('Invalid email address.')
    .max(255, 'Email must not exceed 255 characters.'),
  password: z
    .string({ required_error: 'Password is required.' })
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password must not exceed 128 characters.'),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9]{10,15}$/, 'Phone must contain 10 to 15 digits.')
    .optional(),
  preferredLanguage: z.enum(['en', 'ml']).optional(),
});

const loginSchema = z.object({
  email: z
    .string({ required_error: 'Email is required.' })
    .trim()
    .toLowerCase()
    .email('Invalid email address.'),
  password: z
    .string({ required_error: 'Password is required.' })
    .min(1, 'Password is required.')
    .max(128, 'Password must not exceed 128 characters.'),
});

module.exports = {
  registerSchema,
  loginSchema,
};
