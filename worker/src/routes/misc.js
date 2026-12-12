import { Hono } from 'hono';
import { getProvinces } from '../lib/provinces.js';
import { HttpError } from '../lib/http.js';

function waitUntilOf(c) {
  try {
    const ctx = c.executionCtx;
    return (p) => ctx.waitUntil(p);
  } catch {
    return null;
  }
}

// /api/provinces, /api/tags, /api/geocode/*
export function miscRoutes(geocoder) {
  const r = new Hono();

  r.get('/provinces', (c) => {
    c.header('Cache-Control', 'private, max-age=3600');
    return c.json(getProvinces());
  });

  r.get('/tags', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT t.name, COUNT(pt.place_id) AS count FROM tags t
       JOIN place_tags pt ON pt.tag_id = t.id
       GROUP BY t.id ORDER BY count DESC, t.name COLLATE NOCASE`
    ).all();
    return c.json(results);
  });

  r.get('/geocode/reverse', async (c) => {
    const qLat = c.req.query('lat');
    const qLng = c.req.query('lng');
    const lat = Number(qLat);
    const lng = Number(qLng);
    if (
      qLat === undefined || qLng === undefined ||
      !Number.isFinite(lat) || !Number.isFinite(lng) ||
      Math.abs(lat) > 90 || Math.abs(lng) > 180
    ) {
      throw new HttpError(400, 'Toạ độ không hợp lệ');
    }
    try {
      return c.json(await geocoder.reverse(lat, lng, waitUntilOf(c)));
    } catch {
      throw new HttpError(502, 'Không kết nối được dịch vụ bản đồ (Nominatim)');
    }
  });

  r.get('/geocode/search', async (c) => {
    const raw = c.req.query('q');
    const q = typeof raw === 'string' ? raw.trim() : '';
    if (!q) return c.json([]);
    if (q.length > 200) throw new HttpError(400, 'Từ khoá quá dài');
    try {
      return c.json(await geocoder.search(q, waitUntilOf(c)));
    } catch {
      throw new HttpError(502, 'Không kết nối được dịch vụ bản đồ (Nominatim)');
    }
  });

  return r;
}
