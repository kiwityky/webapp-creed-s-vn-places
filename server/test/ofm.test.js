'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { makeApp, loggedInAgent, request } = require('./helpers');

const calls = [];
let fail = false;
async function fakeFetch(url, opts) {
  calls.push({ url, opts });
  if (fail) throw new Error('network down');
  const u = new URL(url);
  if (u.pathname.startsWith('/styles/')) {
    return Response.json({
      version: 8,
      sources: { openmaptiles: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      layers: [],
    });
  }
  return new Response(new Uint8Array([0x1a, 0x02, 0x08, 0x01]), { headers: { 'Content-Type': 'application/octet-stream' } });
}

const { app, cleanup } = makeApp({ fetchImpl: fakeFetch });
let agent;
before(async () => {
  agent = await loggedInAgent(app);
});
after(cleanup);

test('ofm proxy requires login', async () => {
  await request(app).get('/ofm/styles/liberty').expect(401);
  assert.equal(calls.length, 0);
});

test('ofm proxy rewrites JSON URLs to same origin', async () => {
  const r = await agent.get('/ofm/styles/liberty').expect(200);
  assert.match(r.headers['content-type'], /application\/json/);
  assert.equal(r.headers['cache-control'], 'public, max-age=86400');
  assert.ok(r.body.sources.openmaptiles.url.endsWith('/ofm/planet'));
  assert.ok(r.body.sources.openmaptiles.url.startsWith('http://'));
  assert.ok(!JSON.stringify(r.body).includes('tiles.openfreemap.org'));
  assert.equal(calls.at(-1).url, 'https://tiles.openfreemap.org/styles/liberty');
  assert.equal(calls.at(-1).opts.headers['User-Agent'], 'vn-places-personal/1.0');
});

test('ofm proxy passes vector tiles and glyphs', async () => {
  const r = await agent.get('/ofm/planet/20250101_001001_pt/6/51/29.pbf').buffer(true).expect(200);
  assert.equal(r.headers['content-type'], 'application/x-protobuf');
  assert.equal(r.headers['cache-control'], 'public, max-age=604800');
  const g = await agent.get('/ofm/fonts/Noto%20Sans%20Regular/0-255.pbf').expect(200);
  assert.equal(g.headers['cache-control'], 'public, max-age=86400');
  assert.equal(calls.at(-1).url, 'https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/0-255.pbf');
});

test('ofm proxy rejects bad paths, methods and upstream failures', async () => {
  await agent.get('/ofm/fonts/a%2F..%2Fb/0-255.pbf').expect(400);
  await agent.get('/ofm/a%3Cb').expect(400);
  await agent.post('/ofm/styles/liberty').expect(405);
  fail = true;
  await agent.get('/ofm/planet/x/1/1/3.pbf').expect(502);
  fail = false;
});
