const EARTH_RADIUS_KM = 6371.0088;

export function haversineKm(lat1, lng1, lat2, lng2) {
  if ([lat1, lng1, lat2, lng2].some((v) => v === null || v === undefined || Number.isNaN(Number(v)))) {
    return null;
  }
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function isValidLat(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= -90 && v <= 90;
}

export function isValidLng(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= -180 && v <= 180;
}

// Generous bounding box around (lat, lng) for an SQL prefilter; exact check is done with haversine.
// Returns null for the longitude part when the box would wrap the antimeridian or reach a pole.
export function boundingBox(lat, lng, radiusKm) {
  const r = radiusKm * 1.01 + 0.01;
  const dLat = r / 110.574;
  const minLat = lat - dLat;
  const maxLat = lat + dLat;
  let lngRange = null;
  if (maxLat < 89.9 && minLat > -89.9) {
    const dLng = r / (111.32 * Math.cos((lat * Math.PI) / 180));
    if (Number.isFinite(dLng) && dLng < 180 && lng - dLng >= -180 && lng + dLng <= 180) {
      lngRange = [lng - dLng, lng + dLng];
    }
  }
  return { minLat, maxLat, lngRange };
}
