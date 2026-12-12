'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { makeApp, loggedInAgent } = require('./helpers');
const { mapReverse } = require('../src/lib/nominatim');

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
  return Response.json([
    { display_name: 'Hồ Gươm, Hà Nội, Việt Nam', lat: '21.0287', lon: '105.8524' },
  ]);
}

const { app, cleanup } = makeApp({ fetchImpl: fakeFetch });
let agent;
before(async () => {
  agent = await loggedInAgent(app);
});
after(cleanup);

test('reverse geocode maps province and caches', async () => {
  const r = await agent.get('/api/geocode/reverse?lat=10.7731&lng=106.7030').expect(200);
  assert.deepEqual(r.body, { address: '1 Lê Lợi, Phường Sài Gòn, Thành phố Hồ Chí Minh', province_code: 'HCM' });
  const u = new URL(calls[0].url);
  assert.equal(u.searchParams.get('format'), 'jsonv2');
  assert.equal(u.searchParams.get('accept-language'), 'vi');
  assert.equal(calls[0].opts.headers['User-Agent'], 'vn-places-personal/1.0');
  await agent.get('/api/geocode/reverse?lat=10.7731&lng=106.7030').expect(200);
  assert.equal(calls.length, 1);
  await agent.get('/api/geocode/reverse?lat=abc&lng=1').expect(400);
});

test('search geocode', async () => {
  const r = await agent.get('/api/geocode/search?q=ho%20guom').expect(200);
  assert.deepEqual(r.body, [{ display_name: 'Hồ Gươm, Hà Nội, Việt Nam', lat: 21.0287, lng: 105.8524 }]);
  const u = new URL(calls.at(-1).url);
  assert.equal(u.searchParams.get('countrycodes'), 'vn');
  assert.equal(u.searchParams.get('limit'), '5');
  assert.deepEqual((await agent.get('/api/geocode/search?q=')).body, []);
});

test('network failure returns 502 JSON', async () => {
  fail = true;
  const r = await agent.get('/api/geocode/reverse?lat=16.1&lng=108.2').expect(502);
  assert.ok(r.body.error);
  await agent.get('/api/geocode/search?q=khong%20co').expect(502);
  fail = false;
});

test('province matching by name with prefixes, fallback to nearest', () => {
  assert.equal(mapReverse({ display_name: 'x', address: { state: 'Tỉnh Quảng Ninh' } }, 0, 0).province_code, 'QNI');
  assert.equal(mapReverse({ display_name: 'x', address: { city: 'Thành phố Đà Nẵng' } }, 0, 0).province_code, 'DN');
  assert.equal(mapReverse({ display_name: 'x', address: { city: 'TP. Hồ Chí Minh' } }, 0, 0).province_code, 'HCM');
  assert.equal(mapReverse({ display_name: 'x', address: { state: 'Hà Nội' } }, 0, 0).province_code, 'HN');
  // Unknown name -> nearest province center (Hanoi)
  assert.equal(mapReverse({ display_name: 'x', address: { state: 'Nowhere' } }, 21.03, 105.85).province_code, 'HN');
  // Far away -> null
  assert.equal(mapReverse({ error: 'Unable to geocode' }, 48.85, 2.35).province_code, null);
});
