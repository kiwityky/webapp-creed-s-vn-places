import { Hono } from 'hono';

// GET /ofm/* — proxy OpenFreeMap (vector map: style, TileJSON, .pbf tiles, sprites, glyphs) through the Worker.
// Some Vietnamese networks cannot reach third-party map hosts, so the browser loads everything same-origin.
// JSON documents (style, TileJSON) are rewritten so every https://tiles.openfreemap.org URL points back at /ofm.
const UPSTREAM = 'https://tiles.openfreemap.org';
const UA = 'vn-places-personal/1.0 (+https://github.com/kiwityky/webapp-creed-s-vn-places)';
const DAY = 60 * 60 * 24;
const TILE_MAX_AGE = DAY * 7;
const MAX_AGE = DAY;

const TYPES = {
  pbf: 'application/x-protobuf',
  mvt: 'application/vnd.mapbox-vector-tile',
  json: 'application/json',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

/** Validate the raw (still percent-encoded) path after /ofm. Returns the path or null. */
export function cleanOfmPath(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.length > 300) return null;
  if (!/^[A-Za-z0-9._~\-/%,@+]+$/.test(raw)) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (raw.includes('..') || decoded.includes('..') || decoded.includes('\\') || raw.includes('//')) return null;
  if (!/^[A-Za-z0-9._~\-/ ,@+]+$/.test(decoded)) return null; // fonts use spaces ("Noto Sans Regular")
  return raw;
}

function extOf(p) {
  const m = /\.([a-z0-9]+)$/i.exec(p);
  return m ? m[1].toLowerCase() : '';
}

/** Style + TileJSON have no extension (/styles/liberty, /planet); sprite index is .json. */
function isJsonDoc(p, contentType) {
  const ext = extOf(p);
  if (ext === 'json') return true;
  if (ext) return false;
  return !contentType || /json/i.test(contentType);
}

export function rewriteOfmJson(text, origin) {
  return text.split(UPSTREAM).join(`${origin}/ofm`);
}

export function ofmRoutes({ fetchImpl } = {}) {
  const r = new Hono();

  r.get('/*', async (c) => {
    const url = new URL(c.req.url);
    const idx = url.pathname.indexOf('/ofm/');
    const p = cleanOfmPath(idx >= 0 ? url.pathname.slice(idx + 4) : '');
    if (!p) return c.json({ error: 'Đường dẫn bản đồ không hợp lệ' }, 400);

    const origin = url.origin;
    const upstream = UPSTREAM + p;
    const cache = typeof caches !== 'undefined' ? caches.default : null;
    // Key includes our origin because JSON bodies embed it.
    const key = new Request(`${origin}/ofm${p}`);
    if (cache) {
      const hit = await cache.match(key);
      if (hit) return hit;
    }

    let res;
    try {
      res = await (fetchImpl || fetch)(upstream, { headers: { 'User-Agent': UA, Accept: '*/*' } });
    } catch {
      return c.json({ error: 'Không tải được bản đồ' }, 502);
    }
    if (res.status === 404) return c.json({ error: 'Không tìm thấy' }, 404);
    if (res.status === 204) {
      return new Response(null, { status: 204, headers: { 'Cache-Control': `public, max-age=${MAX_AGE}` } });
    }
    if (!res.ok) return c.json({ error: 'Không tải được bản đồ' }, 502);

    const upstreamType = res.headers.get('Content-Type') || '';
    const ext = extOf(p);
    let body;
    let type;
    let maxAge = MAX_AGE;
    if (isJsonDoc(p, upstreamType)) {
      body = rewriteOfmJson(await res.text(), origin);
      type = 'application/json; charset=utf-8';
    } else {
      body = res.body;
      type = TYPES[ext] || upstreamType || 'application/octet-stream';
      if (ext === 'pbf' && !p.startsWith('/fonts/')) maxAge = TILE_MAX_AGE;
    }
    const out = new Response(body, {
      headers: { 'Content-Type': type, 'Cache-Control': `public, max-age=${maxAge}` },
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

  r.all('/*', (c) => c.json({ error: 'Chỉ hỗ trợ GET' }, 405));

  return r;
}
