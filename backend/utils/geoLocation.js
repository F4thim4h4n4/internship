'use strict';

/**
 * @file backend/utils/geoLocation.js
 * @description Shared GeoJSON Point schema and coordinate normalization/query helpers
 * for MongoDB `2dsphere` geospatial indexing (TASK-DB-013).
 *
 * GeoJSON coordinate order strictly follows RFC 7946 / MongoDB convention:
 *   `coordinates: [longitude, latitude]`
 * where longitude is in [-180, 180] and latitude is in [-90, 90].
 */

const mongoose = require('mongoose');

const { Schema } = mongoose;

const EARTH_RADIUS_METERS = 6378100;

/**
 * Validate [longitude, latitude] coordinate array bounds.
 * @param {*} coords
 * @returns {{ valid: boolean, error?: string }}
 */
function validateGeoCoordinates(coords) {
  if (!Array.isArray(coords) || coords.length !== 2) {
    return {
      valid: false,
      error: 'GeoJSON coordinates must be a 2-element array [longitude, latitude].',
    };
  }

  const [longitude, latitude] = coords;

  if (typeof longitude !== 'number' || !Number.isFinite(longitude)) {
    return { valid: false, error: 'Longitude must be a finite number between -180 and 180.' };
  }
  if (longitude < -180 || longitude > 180) {
    return { valid: false, error: 'Longitude must be between -180 and 180 degrees.' };
  }
  if (typeof latitude !== 'number' || !Number.isFinite(latitude)) {
    return { valid: false, error: 'Latitude must be a finite number between -90 and 90.' };
  }
  if (latitude < -90 || latitude > 90) {
    return { valid: false, error: 'Latitude must be between -90 and 90 degrees.' };
  }

  return { valid: true };
}

/**
 * Normalize either canonical GeoJSON `{ type: 'Point', coordinates: [lng, lat] }`
 * or legacy `{ latitude, longitude }` objects into canonical GeoJSON Point format.
 * Returns `{ value, error }`.
 *
 * @param {*} input
 * @returns {{ value: object|undefined, error: string|null }}
 */
function normalizeGeoLocationInput(input) {
  if (input === undefined || input === null) {
    return { value: undefined, error: null };
  }

  if (typeof input !== 'object' || Array.isArray(input)) {
    return {
      value: undefined,
      error: 'location must be a GeoJSON Point object { type: "Point", coordinates: [longitude, latitude] }.',
    };
  }

  // Canonical GeoJSON format
  if ('coordinates' in input || 'type' in input) {
    const geoType = 'type' in input ? input.type : 'Point';
    if (geoType !== 'Point') {
      return {
        value: { type: geoType, coordinates: input.coordinates },
        error: 'GeoJSON location type must be "Point".',
      };
    }

    const check = validateGeoCoordinates(input.coordinates);
    if (!check.valid) {
      return {
        value: undefined,
        error: check.error,
      };
    }

    return {
      value: {
        type: 'Point',
        coordinates: [input.coordinates[0], input.coordinates[1]],
      },
      error: null,
    };
  }

  // Legacy { latitude, longitude } compatibility conversion -> [longitude, latitude]
  if ('latitude' in input || 'longitude' in input) {
    const check = validateGeoCoordinates([input.longitude, input.latitude]);
    if (!check.valid) {
      return {
        value: undefined,
        error: check.error,
      };
    }

    return {
      value: {
        type: 'Point',
        coordinates: [input.longitude, input.latitude],
      },
      error: null,
    };
  }

  return {
    value: undefined,
    error: 'location requires GeoJSON { type: "Point", coordinates: [longitude, latitude] }.',
  };
}

/**
 * Shared Mongoose GeoJSON Point subdocument schema with `latitude`/`longitude` virtuals.
 */
const geoJsonPointSchema = new Schema(
  {
    type: {
      type: String,
      required: [true, 'GeoJSON location type is required.'],
      enum: {
        values: ['Point'],
        message: 'GeoJSON location type must be "Point".',
      },
      default: 'Point',
    },
    coordinates: {
      type: [Number],
      required: [true, 'GeoJSON coordinates [longitude, latitude] are required.'],
      validate: {
        validator(coords) {
          return validateGeoCoordinates(coords).valid;
        },
        message:
          'GeoJSON coordinates must be [longitude, latitude] with longitude (-180..180) and latitude (-90..90).',
      },
    },
  },
  {
    _id: false,
    strict: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

geoJsonPointSchema.virtual('longitude').get(function getLongitude() {
  return Array.isArray(this.coordinates) ? this.coordinates[0] : undefined;
});

geoJsonPointSchema.virtual('latitude').get(function getLatitude() {
  return Array.isArray(this.coordinates) ? this.coordinates[1] : undefined;
});

/**
 * Build a `$nearSphere` query filter on `location`.
 */
function buildNearSphereFilter(longitude, latitude, maxDistanceMeters = 5000, extraFilter = {}) {
  const check = validateGeoCoordinates([longitude, latitude]);
  if (!check.valid) {
    throw new Error(check.error);
  }
  if (typeof maxDistanceMeters !== 'number' || !Number.isFinite(maxDistanceMeters) || maxDistanceMeters < 0) {
    throw new Error('maxDistanceMeters must be a non-negative finite number.');
  }

  return {
    ...extraFilter,
    location: {
      $nearSphere: {
        $geometry: {
          type: 'Point',
          coordinates: [longitude, latitude],
        },
        $maxDistance: maxDistanceMeters,
      },
    },
  };
}

/**
 * Build a `$geoWithin` circular radius filter on `location` using `$centerSphere`.
 */
function buildWithinRadiusFilter(longitude, latitude, radiusMeters, extraFilter = {}) {
  const check = validateGeoCoordinates([longitude, latitude]);
  if (!check.valid) {
    throw new Error(check.error);
  }
  if (typeof radiusMeters !== 'number' || !Number.isFinite(radiusMeters) || radiusMeters <= 0) {
    throw new Error('radiusMeters must be a positive finite number.');
  }

  return {
    ...extraFilter,
    location: {
      $geoWithin: {
        $centerSphere: [[longitude, latitude], radiusMeters / EARTH_RADIUS_METERS],
      },
    },
  };
}

/**
 * Build a `$geoWithin` `$geometry` polygon/multipolygon filter on `location`.
 */
function buildWithinGeometryFilter(geometry, extraFilter = {}) {
  if (!geometry || typeof geometry !== 'object' || !geometry.type || !Array.isArray(geometry.coordinates)) {
    throw new Error('Valid GeoJSON geometry with type and coordinates is required.');
  }

  return {
    ...extraFilter,
    location: {
      $geoWithin: {
        $geometry: geometry,
      },
    },
  };
}

module.exports = {
  EARTH_RADIUS_METERS,
  geoJsonPointSchema,
  validateGeoCoordinates,
  normalizeGeoLocationInput,
  buildNearSphereFilter,
  buildWithinRadiusFilter,
  buildWithinGeometryFilter,
};
