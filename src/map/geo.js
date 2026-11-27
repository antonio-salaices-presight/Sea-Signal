// Geometry helpers, ported from 3d-map/src/app/tracking/tracking.utils.ts. Coordinates are [lng, lat].

const EARTH_RADIUS_M = 6371000;
const rad = (d) => (d * Math.PI) / 180;

/** Great-circle distance in meters. */
export function haversine(a, b) {
  const dLat = rad(b[1] - a[1]);
  const dLng = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Linear interpolation from a to b, n + 1 points with both ends. */
export function interpolate(a, b, n) {
  const steps = Math.max(1, Math.floor(n));
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return pts;
}

/** [[minLng, minLat], [maxLng, maxLat]] around all points. */
export function getBounds(points) {
  const lngs = points.map((p) => p[0]);
  const lats = points.map((p) => p[1]);
  return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
}

/** Polygon ring approximating a circle of radius meters. */
export function circleRing(center, radiusM, steps = 48) {
  const [lng, lat] = center;
  const dLat = (radiusM / EARTH_RADIUS_M) * (180 / Math.PI);
  const dLng = dLat / Math.cos(rad(lat));
  const ring = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    ring.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return ring;
}

export const line = (coords, props = {}) => ({ type: "Feature", properties: props, geometry: { type: "LineString", coordinates: coords } });
export const point = (coords, props = {}) => ({ type: "Feature", properties: props, geometry: { type: "Point", coordinates: coords } });
export const polygon = (ring, props = {}) => ({ type: "Feature", properties: props, geometry: { type: "Polygon", coordinates: [ring[0] === ring[ring.length - 1] ? ring : [...ring, ring[0]]] } });
export const collection = (features = []) => ({ type: "FeatureCollection", features });
