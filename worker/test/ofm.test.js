import { describe, it, expect, beforeAll } from 'vitest';
import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { createApp } from '../src/app.js';
import { Client, PASSWORD, BASE } from './helpers.js';

const calls = [];
let fail = false;
let status = 200;
async function fakeFetch(url, opts) {
  calls.push({ url, opts });
  if (fail) throw new Error('network down');
  if (status !== 200) return new Response('x', { status });
  const u = new URL(url);
  if (u.pathname.startsWith('/styles/')) {
    return new Response(
      JSON.stringify({
        version: 8,
        sources: { openmaptiles: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
        sprite: 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm',
        glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
        layers: [],
      }),
      { headers: { 'Content-Type': 'application/json' } }
    );
  }
  if (u.pathname.startsWith('/planet') && !u.pathname.endsWith('.pbf')) {
    return new Response(
      JSON.stringify({ tilejson: '3.0.0', tiles: ['https://tiles.openfreemap.org/planet/20250101_001001_pt/{z}/{x}/{y}.pbf'] }),
      { headers: { 'Content-Type': 'application/json' } }
    );
  }
  return new Response(new Uint8Array([0x1a, 0x02, 0x08, 0x01]), { headers: { 'Content-Type': 'application/octet-stream' } });
}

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

let app;
let a;
beforeAll(async () => {
  app = createApp({ fetchImpl: fakeFetch });
  a = makeClient(app);
  await a.post('/api/auth/login', { json: { password: PASSWORD } });
});

describe('OpenFreeMap proxy', () => {
  it('requires login', async () => {
    const before = calls.length;
    expect((await makeClient(app).get('/ofm/styles/liberty')).status).toBe(401);
    expect(calls.length).toBe(before);
  });

  it('rewrites upstream URLs in the style JSON to the same-origin proxy', async () => {
    const r = await a.get('/ofm/styles/liberty');
    expect(r.status).toBe(200);
    expect(r.headers.get('Content-Type')).toMatch(/application\/json/);
    expect(r.headers.get('Cache-Control')).toBe('public, max-age=86400');
    expect(r.body.sources.openmaptiles.url).toBe(`${BASE}/ofm/planet`);
    expect(r.body.sprite).toBe(`${BASE}/ofm/sprites/ofm_f384/ofm`);
    expect(r.body.glyphs).toBe(`${BASE}/ofm/fonts/{fontstack}/{range}.pbf`);
    expect(r.text()).not.toContain('tiles.openfreemap.org');
    const last = calls.at(-1);
    expect(last.url).toBe('https://tiles.openfreemap.org/styles/liberty');
    expect(last.opts.headers['User-Agent']).toMatch(/vn-places/);
  });

  it('rewrites TileJSON tile URLs', async () => {
    const r = await a.get('/ofm/planet');
    expect(r.status).toBe(200);
    expect(r.body.tiles[0]).toBe(`${BASE}/ofm/planet/20250101_001001_pt/{z}/{x}/{y}.pbf`);
  });

  it('proxies vector tiles with protobuf type and 7-day cache', async () => {
    const r = await a.get('/ofm/planet/20250101_001001_pt/6/51/29.pbf');
    expect(r.status).toBe(200);
    expect(r.headers.get('Content-Type')).toBe('application/x-protobuf');
    expect(r.headers.get('Cache-Control')).toBe('public, max-age=604800');
    expect(Array.from(r.body)).toEqual([0x1a, 0x02, 0x08, 0x01]);
    expect(calls.at(-1).url).toBe('https://tiles.openfreemap.org/planet/20250101_001001_pt/6/51/29.pbf');
  });

  it('proxies glyphs with encoded font stacks and sprites', async () => {
    const g = await a.get('/ofm/fonts/Noto%20Sans%20Regular/0-255.pbf');
    expect(g.status).toBe(200);
    expect(g.headers.get('Content-Type')).toBe('application/x-protobuf');
    expect(g.headers.get('Cache-Control')).toBe('public, max-age=86400');
    expect(calls.at(-1).url).toBe('https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/0-255.pbf');
    const s = await a.get('/ofm/sprites/ofm_f384/ofm@2x.png');
    expect(s.status).toBe(200);
    expect(s.headers.get('Content-Type')).toBe('image/png');
  });

  it('rejects bad paths and non-GET methods', async () => {
    for (const p of ['/ofm/fonts/a%2F..%2Fb/0-255.pbf', '/ofm/a..b/x.pbf', '/ofm/x%00y', '/ofm/a%3Cb']) {
      expect((await a.get(p)).status, p).toBe(400);
    }
    expect((await a.post('/ofm/styles/liberty', { json: {} })).status).toBe(405);
  });

  it('returns 404/502 for upstream errors', async () => {
    status = 404;
    expect((await a.get('/ofm/planet/x/1/1/1.pbf')).status).toBe(404);
    status = 500;
    expect((await a.get('/ofm/planet/x/1/1/2.pbf')).status).toBe(502);
    status = 200;
    fail = true;
    expect((await a.get('/ofm/planet/x/1/1/3.pbf')).status).toBe(502);
    fail = false;
  });
});
