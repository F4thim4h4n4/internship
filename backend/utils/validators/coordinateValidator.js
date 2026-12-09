'use strict';

/**
 * @file backend/utils/validators/coordinateValidator.js
 * @description Reusable geographic coordinate range & optional municipal boundary validators (TASK-DB-015).
 */

const { validateWithinMunicipalBoundary } = require('./municipalBoundaryValidator');

const MIN_LATITUDE = -90;
const MAX_LATITUDE = 90;
const MIN_LONGITUDE = -180;
const MAX_LONGITUDE = 180;

/**
 * Validate latitude in [-90, 90].
 */
function validateLatitude(latitude) {
  if (typeof latitude !== 'number' || !Number.isFinite(latitude)) {
    return { valid: false, message: 'Latitude must be a finite number between -90 and 90.' };
  }
  if (latitude < MIN_LATITUDE || latitude > MAX_LATITUDE) {
    return { valid: false, message: 'Latitude must be between -90 and 90 degrees.' };
  }
  return { valid: true };
}

/**
 * Validate longitude in [-180, 180].
 */
function validateLongitude(longitude) {
  if (typeof longitude !== 'number' || !Number.isFinite(longitude)) {
    return { valid: false, message: 'Longitude must be a finite number between -180 and 180.' };
  }
  if (longitude < MIN_LONGITUDE || longitude > MAX_LONGITUDE) {
    return { valid: false, message: 'Longitude must be between -180 and 180 degrees.' };
  }
  return { valid: true };
}

/**
 * Validate `[longitude, latitude]` coordinate pair AND configured municipal boundary.
 *
 * @param {number} longitude
 * @param {number} latitude
 * @param {Object} [options]
 * @param {boolean} [options.checkBoundary=true]
 * @param {Object} [options.boundaryConfig]
 * @returns {{ valid: boolean, error?: string, boundaryStatus?: Object }}
 */
function validateCoordinates(longitude, latitude, options = {}) {
  const lngCheck = validateLongitude(longitude);
  if (!lngCheck.valid) {
    return { valid: false, error: lngCheck.message };
  }

  const latCheck = validateLatitude(latitude);
  if (!latCheck.valid) {
    return { valid: false, error: latCheck.message };
  }

  if (options.checkBoundary !== false) {
    const boundaryStatus = validateWithinMunicipalBoundary(
      longitude,
      latitude,
      options.boundaryConfig
    );
    if (!boundaryStatus.valid) {
      return { valid: false, error: boundaryStatus.message, boundaryStatus };
    }
    return { valid: true, boundaryStatus };
  }

  return { valid: true };
}

module.exports = {
  MIN_LATITUDE,
  MAX_LATITUDE,
  MIN_LONGITUDE,
  MAX_LONGITUDE,
  validateLatitude,
  validateLongitude,
  validateCoordinates,
};
