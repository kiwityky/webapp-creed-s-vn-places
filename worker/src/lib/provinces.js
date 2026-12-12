import PROVINCES from '../../../shared/provinces.json';
import { normalizeProvinceName } from './text.js';
import { haversineKm } from './geo.js';

const codes = new Set(PROVINCES.map((p) => p.code));
const byNorm = new Map(PROVINCES.map((p) => [normalizeProvinceName(p.name), p]));

export function getProvinces() {
  return PROVINCES;
}

export function isProvinceCode(code) {
  return codes.has(code);
}

// Match one of several candidate names (state, city, ...) against the province list.
export function matchProvinceByName(...candidates) {
  for (const c of candidates) {
    if (!c) continue;
    const n = normalizeProvinceName(c);
    if (byNorm.has(n)) return byNorm.get(n);
  }
  return null;
}

export function nearestProvince(lat, lng, maxKm = Infinity) {
  let best = null;
  let bestD = Infinity;
  for (const p of PROVINCES) {
    const d = haversineKm(lat, lng, p.lat, p.lng);
    if (d !== null && d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return bestD <= maxKm ? best : null;
}
