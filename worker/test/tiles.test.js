import { describe, it, expect, beforeAll } from 'vitest';
import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { createApp } from '../src/app.js';
import { Client, PASSWORD } from './helpers.js';

const calls = [];
let fail = false;
async function fakeFetch(url, opts) {
  calls.push({ url, opts });
  if (fail) throw new Error('network down');
  return new Response(new Uint8Array([137, 80, 78, 71]), { headers: { 'Content-Type': 'image/png' } });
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

describe('map tile proxy', () => {
  it('requires login', async () => {
    expect((await makeClient(app).get('/tiles/6/50/28.png')).status).toBe(401);
  });

  it('proxies OSM tiles with User-Agent and cache headers', async () => {
    const r = await a.get('/tiles/6/51/29.png');
    expect(r.status).toBe(200);
    expect(r.headers.get('Content-Type')).toBe('image/png');
    expect(r.headers.get('Cache-Control')).toMatch(/max-age=\d+/);
    const last = calls.at(-1);
    expect(last.url).toBe('https://tile.openstreetmap.org/6/51/29.png');
    expect(last.opts.headers['User-Agent']).toMatch(/vn-places/);
  });

  it('rejects invalid coordinates', async () => {
    for (const p of ['/tiles/6/64/1.png', '/tiles/20/1/1.png', '/tiles/a/1/1.png', '/tiles/6/1/1.jpg']) {
      expect((await a.get(p)).status).toBe(400);
    }
  });

  it('returns 502 when OSM is unreachable', async () => {
    fail = true;
    expect((await a.get('/tiles/7/10/10.png')).status).toBe(502);
    fail = false;
  });
});
