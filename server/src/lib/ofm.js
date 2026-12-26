'use strict';

// Proxy OpenFreeMap (vector map: style, TileJSON, .pbf tiles, sprites, glyphs) — same as worker/src/routes/ofm.js.
// JSON documents (style, TileJSON) are rewritten so every https://tiles.openfreemap.org URL points back at /ofm.
const UPSTREAM = 'https://tiles.openfreemap.org';
const UA = 'vn-places-personal/1.0';
const DAY = 60 * 60 * 24;

const TYPES = {
  pbf: 'application/x-protobuf',
  mvt: 'application/vnd.mapbox-vector-tile',
  json: 'application/json',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

function cleanOfmPath(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.length > 300) return null;
  if (!/^[A-Za-z0-9._~\-/%,@+]+$/.test(raw)) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (raw.includes('..') || decoded.includes('..') || raw.includes('//')) return null;
  if (!/^[A-Za-z0-9._~\-/ ,@+]+$/.test(decoded)) return null;
  return raw;
}

function extOf(p) {
  const m = /\.([a-z0-9]+)$/i.exec(p);
  return m ? m[1].toLowerCase() : '';
}

function isJsonDoc(p, contentType) {
  const ext = extOf(p);
  if (ext === 'json') return true;
  if (ext) return false;
  return !contentType || /json/i.test(contentType);
}

function ofmHandler({ fetchImpl } = {}) {
  return async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).json({ error: 'Chỉ hỗ trợ GET' });
    const raw = req.originalUrl.split('?')[0];
    const p = cleanOfmPath(raw.startsWith('/ofm/') ? raw.slice(4) : '');
    if (!p) return res.status(400).json({ error: 'Đường dẫn bản đồ không hợp lệ' });
    let r;
    try {
      r = await (fetchImpl || fetch)(UPSTREAM + p, { headers: { 'User-Agent': UA, Accept: '*/*' } });
    } catch {
      return res.status(502).json({ error: 'Không tải được bản đồ' });
    }
    if (r.status === 404) return res.status(404).json({ error: 'Không tìm thấy' });
    if (r.status === 204) return res.set('Cache-Control', `public, max-age=${DAY}`).status(204).end();
    if (!r.ok) return res.status(502).json({ error: 'Không tải được bản đồ' });
    try {
      const upstreamType = r.headers.get('Content-Type') || '';
      const ext = extOf(p);
      if (isJsonDoc(p, upstreamType)) {
        const origin = `${req.protocol}://${req.get('host')}`;
        const text = (await r.text()).split(UPSTREAM).join(`${origin}/ofm`);
        res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${DAY}` });
        return res.send(text);
      }
      const maxAge = ext === 'pbf' && !p.startsWith('/fonts/') ? DAY * 7 : DAY;
      res.set({ 'Content-Type': TYPES[ext] || upstreamType || 'application/octet-stream', 'Cache-Control': `public, max-age=${maxAge}` });
      return res.send(Buffer.from(await r.arrayBuffer()));
    } catch {
      return res.status(502).json({ error: 'Không tải được bản đồ' });
    }
  };
}

module.exports = { ofmHandler, cleanOfmPath };
