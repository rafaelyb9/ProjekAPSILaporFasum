'use strict';

const EARTH_RADIUS_METERS = 6371000;

function toRadians(degrees) {
  return (degrees * Math.PI) / 180;
}

/**
 * Rumus Haversine: jarak lingkaran besar antara dua titik di permukaan bumi (meter).
 */
function haversineDistance(lat1, lon1, lat2, lon2) {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_METERS * c;
}

function isValidCoordinate(lat, lng) {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function checkGeofence(lat, lng, geofence) {
  const distanceMeters = haversineDistance(lat, lng, geofence.centerLat, geofence.centerLng);
  return {
    distanceMeters,
    radiusMeters: geofence.radiusMeters,
    inside: distanceMeters <= geofence.radiusMeters,
  };
}

module.exports = { EARTH_RADIUS_METERS, haversineDistance, isValidCoordinate, checkGeofence };
