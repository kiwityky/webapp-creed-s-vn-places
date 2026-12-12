import { describe, it, expect, beforeAll } from 'vitest';
import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { createApp } from '../src/app.js';
import { mapReverse } from '../src/lib/nominatim.js';
import { Client, PASSWORD } from './helpers.js';

const calls = [];
let fail = false;
async function fakeFetch(url, opts) {
  calls.push({ url, opts });
  if (fail) throw new Error('network down');
  const u = new URL(url);
  if (u.pathname === '/reverse') {
    return Response.json({
      display_name: '1 Lê Lợi, Phường Sài Gòn, Thành phố Hồ Chí Minh, 70000, Việt Nam',
      address: { road: 'Lê Lợi', city: 'Thành phố Hồ Chí Minh', postcode: '70000', country: 'Việt Nam' },
    });
  }
  return Response.json([{ display_name: 'Hồ Gươm, Hà Nội, Việt Nam', lat: '21.0287', lon: '105.8524' }]);
}

// Cache API stand-in so the test can observe caches.default usage.
const store = new Map();
const fakeCache = {
  match: async (url) => (store.has(url) ? new Response(store.get(url)) : undefined),
  put: async (url, res) => store.set(url, await res.text()),
};

function makeClient(app) {
  return new Client({
    fetcher: async (req) => {
      const ctx = createExecutionContext();
      const res = await app.fetch(req, env, ctx);
      await waitOnExecutionContext(ctx);
      return res;
    },
  });
}

let a;
let app;
beforeAll(async () => {
  app = createApp({ fetchImpl: fakeFetch, geocodeIntervalMs: 0, geocodeCache: fakeCache });
  a = makeClient(app);
  await a.post('/api/auth/login', { json: { password: PASSWORD } });
});

describe('geocode', () => {
  it('requires login', async () => {
    expect((await makeClient(app).get('/api/geocode/search?q=x')).status).toBe(401);
  });

  it('reverse geocode maps province and caches (memory + Cache API)', async () => {
    const r = await a.get('/api/geocode/reverse?lat=10.7731&lng=106.7030');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ address: '1 Lê Lợi, Phường Sài Gòn, Thành phố Hồ Chí Minh', province_code: 'HCM' });
    const u = new URL(calls[0].url);
    expect(u.origin).toBe('https://nominatim.openstreetmap.org');
    expect(u.searchParams.get('format')).toBe('jsonv2');
    expect(u.searchParams.get('accept-language')).toBe('vi');
    expect(calls[0].opts.headers['User-Agent']).toBe('vn-places-personal/1.0');
    await a.get('/api/geocode/reverse?lat=10.7731&lng=106.7030');
    expect(calls.length).toBe(1);
    expect(store.size).toBe(1);

    // A new isolate (fresh memory cache) is served from the Cache API
    const app2 = createApp({ fetchImpl: fakeFetch, geocodeIntervalMs: 0, geocodeCache: fakeCache });
    const b = makeClient(app2);
    b.cookie = a.cookie;
    expect((await b.get('/api/geocode/reverse?lat=10.7731&lng=106.7030')).body.province_code).toBe('HCM');
    expect(calls.length).toBe(1);

    expect((await a.get('/api/geocode/reverse?lat=abc&lng=1')).status).toBe(400);
    expect((await a.get('/api/geocode/reverse?lat=1')).status).toBe(400);
  });

  it('search geocode', async () => {
    const r = await a.get('/api/geocode/search?q=ho%20guom');
    expect(r.status).toBe(200);
    expect(r.body).toEqual([{ display_name: 'Hồ Gươm, Hà Nội, Việt Nam', lat: 21.0287, lng: 105.8524 }]);
    const u = new URL(calls.at(-1).url);
    expect(u.searchParams.get('countrycodes')).toBe('vn');
    expect(u.searchParams.get('limit')).toBe('5');
    expect((await a.get('/api/geocode/search?q=')).body).toEqual([]);
    expect((await a.get(`/api/geocode/search?q=${'x'.repeat(201)}`)).status).toBe(400);
  });

  it('network failure returns 502 JSON', async () => {
    fail = true;
    const r = await a.get('/api/geocode/reverse?lat=16.1&lng=108.2');
    expect(r.status).toBe(502);
    expect(r.body.error).toBeTruthy();
    expect((await a.get('/api/geocode/search?q=khong%20co')).status).toBe(502);
    fail = false;
  });

  it('works with the real caches.default in the runtime', async () => {
    const app3 = createApp({ fetchImpl: fakeFetch, geocodeIntervalMs: 0 });
    const c = makeClient(app3);
    c.cookie = a.cookie;
    const r = await c.get('/api/geocode/reverse?lat=21.0285&lng=105.8542');
    expect(r.status).toBe(200);
  });

  it('province matching by name with prefixes, fallback to nearest', () => {
    expect(mapReverse({ display_name: 'x', address: { state: 'Tỉnh Quảng Ninh' } }, 0, 0).province_code).toBe('QNI');
    expect(mapReverse({ display_name: 'x', address: { city: 'Thành phố Đà Nẵng' } }, 0, 0).province_code).toBe('DN');
    expect(mapReverse({ display_name: 'x', address: { city: 'TP. Hồ Chí Minh' } }, 0, 0).province_code).toBe('HCM');
    expect(mapReverse({ display_name: 'x', address: { state: 'Hà Nội' } }, 0, 0).province_code).toBe('HN');
    expect(mapReverse({ display_name: 'x', address: { state: 'Nowhere' } }, 21.03, 105.85).province_code).toBe('HN');
    expect(mapReverse({ error: 'Unable to geocode' }, 48.85, 2.35).province_code).toBe(null);
  });
});
