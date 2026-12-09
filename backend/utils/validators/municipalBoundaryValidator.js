'use strict';

/**
 * @file backend/utils/validators/municipalBoundaryValidator.js
 * @description Configurable municipal jurisdiction boundary validation (TASK-DB-015).
 *
 * IMPORTANT:
 * Official municipal boundary coordinates are NOT invented here.
 * Unless configured via environment variables (`MUNICIPAL_BOUNDARY_MIN_LAT`, etc.,
 * or `MUNICIPAL_BOUNDARY_POLYGON_JSON`) or explicit options passed by the caller,
 * validation operates in `COORDINATE_RANGE_ONLY` mode (standard WGS84 range check only)
 * and transparently indicates `configured: false`.
 */

const BOUNDARY_ERROR_MESSAGE =
  'Location coordinates fall outside the configured municipal boundary.';

/**
 * Parse boundary configuration from environment or explicit override object.
 * Supports either GeoJSON Polygon/MultiPolygon OR rectangular bounding box.
 *
 * @param {Object} [overrideConfig]
 * @returns {{ type: 'polygon', rings: Array } | { type: 'bbox', minLat: number, maxLat: number, minLng: number, maxLng: number } | null}
 */
function resolveMunicipalBoundaryConfig(overrideConfig) {
  if (overrideConfig && typeof overrideConfig === 'object') {
    if (overrideConfig.polygon && Array.isArray(overrideConfig.polygon.coordinates)) {
      return { type: 'polygon', rings: overrideConfig.polygon.coordinates };
    }
    if (
      typeof overrideConfig.minLat === 'number' &&
      typeof overrideConfig.maxLat === 'number' &&
      typeof overrideConfig.minLng === 'number' &&
      typeof overrideConfig.maxLng === 'number' &&
      Number.isFinite(overrideConfig.minLat) &&
      Number.isFinite(overrideConfig.maxLat) &&
      Number.isFinite(overrideConfig.minLng) &&
      Number.isFinite(overrideConfig.maxLng)
    ) {
      return {
        type: 'bbox',
        minLat: overrideConfig.minLat,
        maxLat: overrideConfig.maxLat,
        minLng: overrideConfig.minLng,
        maxLng: overrideConfig.maxLng,
      };
    }
    return null;
  }

  const polygonJson = process.env.MUNICIPAL_BOUNDARY_POLYGON_JSON;
  if (polygonJson && polygonJson.trim()) {
    try {
      const parsed = JSON.parse(polygonJson);
      if (parsed && Array.isArray(parsed.coordinates)) {
        return { type: 'polygon', rings: parsed.coordinates };
      }
    } catch {
      return null;
    }
  }

  const rawMinLat = process.env.MUNICIPAL_BOUNDARY_MIN_LAT;
  const rawMaxLat = process.env.MUNICIPAL_BOUNDARY_MAX_LAT;
  const rawMinLng = process.env.MUNICIPAL_BOUNDARY_MIN_LNG;
  const rawMaxLng = process.env.MUNICIPAL_BOUNDARY_MAX_LNG;

  if (
    rawMinLat !== undefined &&
    rawMaxLat !== undefined &&
    rawMinLng !== undefined &&
    rawMaxLng !== undefined &&
    String(rawMinLat).trim() !== '' &&
    String(rawMaxLat).trim() !== '' &&
    String(rawMinLng).trim() !== '' &&
    String(rawMaxLng).trim() !== ''
  ) {
    const minLat = Number(rawMinLat);
    const maxLat = Number(rawMaxLat);
    const minLng = Number(rawMinLng);
    const maxLng = Number(rawMaxLng);
    if (
      Number.isFinite(minLat) &&
      Number.isFinite(maxLat) &&
      Number.isFinite(minLng) &&
      Number.isFinite(maxLng) &&
      minLat <= maxLat &&
      minLng <= maxLng
    ) {
      return { type: 'bbox', minLat, maxLat, minLng, maxLng };
    }
  }

  return null;
}

/**
 * Determine whether a point lies on segment AB within floating-point tolerance.
 */
function isPointOnSegment(px, py, ax, ay, bx, by) {
  const cross = (py - ay) * (bx - ax) - (px - ax) * (by - ay);
  if (Math.abs(cross) > 1e-12) {
    return false;
  }
  const minX = Math.min(ax, bx) - 1e-12;
  const maxX = Math.max(ax, bx) + 1e-12;
  const minY = Math.min(ay, by) - 1e-12;
  const maxY = Math.max(ay, by) + 1e-12;
  return px >= minX && px <= maxX && py >= minY && py <= maxY;
}

/**
 * Ray-casting point-in-polygon check (inclusive of boundary edges/vertices).
 * Coordinates use GeoJSON [longitude, latitude] order.
 *
 * @param {number} longitude
 * @param {number} latitude
 * @param {Array<Array<[number, number]>>} rings
 * @returns {boolean}
 */
function isPointInPolygonRings(longitude, latitude, rings) {
  if (!Array.isArray(rings) || rings.length === 0) {
    return false;
  }

  const checkRing = (ring) => {
    if (!Array.isArray(ring) || ring.length < 3) {
      return false;
    }
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (isPointOnSegment(longitude, latitude, xi, yi, xj, yj)) {
        return true;
      }
      const intersect =
        yi > latitude !== yj > latitude &&
        longitude < ((xj - xi) * (latitude - yi)) / (yj - yi) + xi;
      if (intersect) {
        inside = !inside;
      }
    }
    return inside;
  };

  // Outer ring inclusion, excluding interior holes
  if (!checkRing(rings[0])) {
    return false;
  }
  for (let h = 1; h < rings.length; h += 1) {
    if (checkRing(rings[h])) {
      return false;
    }
  }
  return true;
}

/**
 * Validate whether `[longitude, latitude]` falls inside configured municipal bounds.
 *
 * @param {number} longitude
 * @param {number} latitude
 * @param {Object} [overrideConfig]
 * @returns {{ valid: boolean, configured: boolean, mode: string, message?: string }}
 */
function validateWithinMunicipalBoundary(longitude, latitude, overrideConfig) {
  if (
    typeof longitude !== 'number' ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180 ||
    typeof latitude !== 'number' ||
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90
  ) {
    return {
      valid: false,
      configured: Boolean(resolveMunicipalBoundaryConfig(overrideConfig)),
      mode: 'INVALID_COORDINATES',
      message: 'Valid geographic latitude (-90..90) and longitude (-180..180) are required before checking municipal boundary.',
    };
  }

  const boundary = resolveMunicipalBoundaryConfig(overrideConfig);
  if (!boundary) {
    return {
      valid: true,
      configured: false,
      mode: 'COORDINATE_RANGE_ONLY',
    };
  }

  if (boundary.type === 'bbox') {
    const inside =
      latitude >= boundary.minLat &&
      latitude <= boundary.maxLat &&
      longitude >= boundary.minLng &&
      longitude <= boundary.maxLng;

    return inside
      ? { valid: true, configured: true, mode: 'BOUNDING_BOX' }
      : { valid: false, configured: true, mode: 'BOUNDING_BOX', message: BOUNDARY_ERROR_MESSAGE };
  }

  const insidePoly = isPointInPolygonRings(longitude, latitude, boundary.rings);
  return insidePoly
    ? { valid: true, configured: true, mode: 'POLYGON' }
    : { valid: false, configured: true, mode: 'POLYGON', message: BOUNDARY_ERROR_MESSAGE };
}

module.exports = {
  BOUNDARY_ERROR_MESSAGE,
  resolveMunicipalBoundaryConfig,
  isPointInPolygonRings,
  validateWithinMunicipalBoundary,
};
