'use strict';

const { matchProvinceByName, nearestProvince } = require('./provinces');

const BASE_URL = 'https://nominatim.openstreetmap.org';
const USER_AGENT = 'vn-places-personal/1.0';
const MIN_INTERVAL_MS = 1100;
const CACHE_MAX = 500;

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

function createGeocoder({ fetchImpl = globalThis.fetch, baseUrl = BASE_URL, minIntervalMs = MIN_INTERVAL_MS } = {}) {
  const cache = new LruCache(CACHE_MAX);
  let queue = Promise.resolve();
  let lastRequest = 0;

  // Serialize upstream calls so we never exceed ~1 request/second.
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

  async function reverse(lat, lng) {
    const key = `r:${lat.toFixed(5)},${lng.toFixed(5)}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const qs = new URLSearchParams({
      format: 'jsonv2',
      'accept-language': 'vi',
      lat: String(lat),
      lon: String(lng),
      addressdetails: '1',
    });
    const data = await getJson(`/reverse?${qs}`);
    const result = mapReverse(data, lat, lng);
    cache.set(key, result);
    return result;
  }

  async function search(q) {
    const key = `s:${q.toLowerCase()}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const qs = new URLSearchParams({
      format: 'jsonv2',
      'accept-language': 'vi',
      countrycodes: 'vn',
      limit: '5',
      q,
    });
    const data = await getJson(`/search?${qs}`);
    const result = (Array.isArray(data) ? data : []).slice(0, 5).map((d) => ({
      display_name: d.display_name,
      lat: Number(d.lat),
      lng: Number(d.lon),
    }));
    cache.set(key, result);
    return result;
  }

  return { reverse, search };
}

function shortAddress(displayName) {
  if (!displayName) return '';
  return displayName
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && !/^\d{5,6}$/.test(s) && !/^vi[eệ]t nam$/i.test(s))
    .join(', ');
}

function mapReverse(data, lat, lng) {
  const a = (data && data.address) || {};
  const match = matchProvinceByName(a.state, a.province, a.city, a.region, a.county);
  const province = match || nearestProvince(lat, lng, 150);
  return {
    address: data && !data.error ? shortAddress(data.display_name) : '',
    province_code: province ? province.code : null,
  };
}

module.exports = { createGeocoder, mapReverse, shortAddress, USER_AGENT };
