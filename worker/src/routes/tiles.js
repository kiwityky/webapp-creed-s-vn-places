import { Hono } from 'hono';

// GET /tiles/:z/:x/:y.png — proxy OpenStreetMap tiles through the Worker.
// Some Vietnamese networks cannot reach tile.openstreetmap.org directly, so the
// browser loads tiles same-origin and Cloudflare fetches them from OSM.
const UA = 'vn-places-personal/1.0 (+https://github.com/kiwityky/webapp-creed-s-vn-places)';
const MAX_AGE = 60 * 60 * 24 * 7;

export function tileRoutes({ fetchImpl } = {}) {
  const r = new Hono();

  r.get('/:z/:x/:file', async (c) => {
    const { z, x, file } = c.req.param();
    const m = /^(\d+)\.png$/.exec(file);
    const zi = Number(z), xi = Number(x), yi = m ? Number(m[1]) : NaN;
    const n = 2 ** zi;
    if (!/^\d+$/.test(z) || !/^\d+$/.test(x) || !m || zi > 19 || xi >= n || yi >= n) {
      return c.json({ error: 'Tile không hợp lệ' }, 400);
    }
    const upstream = `https://tile.openstreetmap.org/${zi}/${xi}/${yi}.png`;
    const cache = typeof caches !== 'undefined' ? caches.default : null;
    const key = new Request(upstream);
    if (cache) {
      const hit = await cache.match(key);
      if (hit) return hit;
    }
    let res;
    try {
      res = await (fetchImpl || fetch)(upstream, { headers: { 'User-Agent': UA, Referer: new URL(c.req.url).origin + '/' } });
    } catch {
      return c.json({ error: 'Không tải được bản đồ' }, 502);
    }
    if (!res.ok) return c.json({ error: 'Không tải được bản đồ' }, 502);
    const out = new Response(res.body, {
      headers: { 'Content-Type': 'image/png', 'Cache-Control': `public, max-age=${MAX_AGE}` },
    });
    if (cache) {
      const put = cache.put(key, out.clone()).catch(() => {});
      try {
        c.executionCtx.waitUntil(put);
      } catch {
        await put; // no ExecutionContext (tests)
      }
    }
    return out;
  });

  return r;
}
