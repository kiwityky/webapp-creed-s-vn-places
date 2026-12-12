import { matchProvinceByName, nearestProvince } from './provinces.js';

const BASE_URL = 'https://nominatim.openstreetmap.org';
export const USER_AGENT = 'vn-places-personal/1.0';
const MIN_INTERVAL_MS = 1100;
const MEMORY_MAX = 200;
const CACHE_TTL_SEC = 7 * 24 * 60 * 60;
// Synthetic URL namespace for caches.default keys (never fetched).
const CACHE_ORIGIN = 'https://geocode-cache.vn-places.internal';

class LruCache {
  constructor(max) {
    this.max = max;
    this.map = new Map();
  }
  get(key) {
    if (!this.map.has(key)) return undefined;
    const v = this.map.get(key);
    this.map.delete(key);
    this.map.set(key, v);
    return v;
  }
  set(key, value) {
    this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
  }
}

function defaultCache() {
  try {
    return globalThis.caches ? globalThis.caches.default : null;
  } catch {
    return null;
  }
}

/**
 * Geocoder with a per-isolate LRU + the Cache API (caches.default) and a per-isolate
 * throttle (~1 req/s). Options are for tests.
 */
export function createGeocoder({
  fetchImpl = (...args) => fetch(...args),
  baseUrl = BASE_URL,
  minIntervalMs = MIN_INTERVAL_MS,
  cache = defaultCache,
} = {}) {
  const memory = new LruCache(MEMORY_MAX);
  let queue = Promise.resolve();
  let lastRequest = 0;

  function throttled(fn) {
    const run = queue.then(async () => {
      const wait = lastRequest + minIntervalMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastRequest = Date.now();
      return fn();
    });
    queue = run.catch(() => {});
    return run;
  }

  async function getJson(pathAndQuery) {
    return throttled(async () => {
      const res = await fetchImpl(baseUrl + pathAndQuery, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', 'Accept-Language': 'vi' },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
      return res.json();
    });
  }

  async function cached(key, waitUntil, compute) {
    const hit = memory.get(key);
    if (hit) return hit;
    const store = typeof cache === 'function' ? cache() : cache;
    const url = `${CACHE_ORIGIN}/${encodeURIComponent(key)}`;
    if (store) {
      try {
        const res = await store.match(url);
        if (res) {
          const value = await res.json();
          memory.set(key, value);
          return value;
        }
      } catch {
        /* cache unavailable */
      }
    }
    const value = await compute();
    memory.set(key, value);
    if (store) {
      const put = store
        .put(
          url,
          new Response(JSON.stringify(value), {
            headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${CACHE_TTL_SEC}` },
          })
        )
        .catch(() => {});
      if (waitUntil) waitUntil(put);
      else await put;
    }
    return value;
  }

  function reverse(lat, lng, waitUntil) {
    return cached(`r:${lat.toFixed(5)},${lng.toFixed(5)}`, waitUntil, async () => {
      const qs = new URLSearchParams({
        format: 'jsonv2',
        'accept-language': 'vi',
        lat: String(lat),
        lon: String(lng),
        addressdetails: '1',
      });
      return mapReverse(await getJson(`/reverse?${qs}`), lat, lng);
    });
  }

  function search(q, waitUntil) {
    return cached(`s:${q.toLowerCase()}`, waitUntil, async () => {
      const qs = new URLSearchParams({ format: 'jsonv2', 'accept-language': 'vi', countrycodes: 'vn', limit: '5', q });
      const data = await getJson(`/search?${qs}`);
      return (Array.isArray(data) ? data : []).slice(0, 5).map((d) => ({
        display_name: d.display_name,
        lat: Number(d.lat),
        lng: Number(d.lon),
      }));
    });
  }

  return { reverse, search };
}

export function shortAddress(displayName) {
  if (!displayName) return '';
  return displayName
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && !/^\d{5,6}$/.test(s) && !/^vi[eệ]t nam$/i.test(s))
    .join(', ');
}

export function mapReverse(data, lat, lng) {
  const a = (data && data.address) || {};
  const match = matchProvinceByName(a.state, a.province, a.city, a.region, a.county);
  const province = match || nearestProvince(lat, lng, 150);
  return {
    address: data && !data.error ? shortAddress(data.display_name) : '',
    province_code: province ? province.code : null,
  };
}
