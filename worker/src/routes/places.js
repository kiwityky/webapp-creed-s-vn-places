import { Hono } from 'hono';
import { HttpError, parseId, readJson, readForm, isFile } from '../lib/http.js';
import { foldText } from '../lib/text.js';
import { haversineKm, boundingBox } from '../lib/geo.js';
import {
  hydratePlaces,
  getPlace,
  getPlaceRow,
  getCategoryIds,
  validatePlaceInput,
  savePlace,
  touchPlaceStatement,
  nowIso,
  CLEANUP_ORPHAN_TAGS,
} from '../lib/places.js';
import {
  MAX_FILES,
  MAX_FILE_SIZE,
  looksAllowed,
  sniffType,
  imageSize,
  newKey,
  removeObjects,
} from '../lib/images.js';

const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 5000;
const DEFAULT_RADIUS_KM = 10;
const MAX_QUERY_TOKENS = 30;
// Whole multipart body cap (Workers accept up to 100MB on Free/Pro plans).
const MAX_UPLOAD_BODY = 100 * 1024 * 1024;

function escapeLike(s) {
  return s.replace(/[\\%_]/g, (ch) => '\\' + ch);
}

function parseNear(v) {
  const parts = String(v).split(',').map((s) => Number(s.trim()));
  if (parts.length !== 2 || !parts.every(Number.isFinite) || Math.abs(parts[0]) > 90 || Math.abs(parts[1]) > 180) {
    throw new HttpError(400, 'Tham số near phải có dạng lat,lng');
  }
  return parts;
}

function str(v) {
  return typeof v === 'string' ? v.trim() : '';
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function positiveInt(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= 100000 ? n : null;
}

async function listPlaces(db, q) {
  const where = [];
  const params = [];

  const text = foldText(str(q.q));
  if (text) {
    const tokens = [...new Set(text.split(' '))].slice(0, MAX_QUERY_TOKENS);
    for (const token of tokens) {
      where.push("p.search_text LIKE ? ESCAPE '\\'");
      params.push(`%${escapeLike(token)}%`);
    }
  }
  const cat = str(q.category_id);
  if (cat) {
    const ids = cat.split(',').map(Number).filter(Number.isInteger);
    if (ids.length === 0) throw new HttpError(400, 'category_id không hợp lệ');
    where.push('p.category_id IN (SELECT value FROM json_each(?))');
    params.push(JSON.stringify(ids));
  }
  const prov = str(q.province_code);
  if (prov) {
    where.push('p.province_code = ?');
    params.push(prov);
  }
  const tag = str(q.tag);
  if (tag) {
    where.push(
      `EXISTS (SELECT 1 FROM place_tags pt JOIN tags t ON t.id = pt.tag_id
               WHERE pt.place_id = p.id AND t.name = ? COLLATE NOCASE)`
    );
    params.push(tag.replace(/^#+/, ''));
  }

  let near = null;
  let radius = DEFAULT_RADIUS_KM;
  if (str(q.near)) {
    near = parseNear(q.near);
    if (str(q.radius_km)) {
      radius = Number(q.radius_km);
      if (!Number.isFinite(radius) || radius <= 0) throw new HttpError(400, 'radius_km không hợp lệ');
    }
    // Bounding-box prefilter in SQL; exact haversine filter in JS below.
    const box = boundingBox(near[0], near[1], radius);
    where.push('p.lat IS NOT NULL AND p.lng IS NOT NULL AND p.lat BETWEEN ? AND ?');
    params.push(box.minLat, box.maxLat);
    if (box.lngRange) {
      where.push('p.lng BETWEEN ? AND ?');
      params.push(box.lngRange[0], box.lngRange[1]);
    }
  }

  let sort = str(q.sort) || (near ? 'distance' : 'updated');
  if (sort === 'distance' && !near) sort = 'updated';
  if (!['updated', 'name', 'distance'].includes(sort)) {
    throw new HttpError(400, 'sort phải là updated, name hoặc distance');
  }

  let limit = DEFAULT_LIMIT;
  if (str(q.limit)) {
    limit = Number(q.limit);
    if (!Number.isInteger(limit) || limit < 0) throw new HttpError(400, 'limit không hợp lệ');
    limit = Math.min(limit, MAX_LIMIT);
  }
  let offset = 0;
  if (str(q.offset)) {
    offset = Number(q.offset);
    if (!Number.isInteger(offset) || offset < 0) throw new HttpError(400, 'offset không hợp lệ');
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  // Fast path: everything in SQL.
  if (!near && sort === 'updated') {
    const [countRes, rowsRes] = await db.batch([
      db.prepare(`SELECT COUNT(*) AS n FROM places p ${whereSql}`).bind(...params),
      db
        .prepare(`SELECT p.* FROM places p ${whereSql} ORDER BY p.updated_at DESC, p.id DESC LIMIT ? OFFSET ?`)
        .bind(...params, limit, offset),
    ]);
    return { items: await hydratePlaces(db, rowsRes.results), total: countRes.results[0].n };
  }

  // Two-phase: light candidate rows -> filter/sort in JS -> load the page.
  const { results: candidates } = await db
    .prepare(`SELECT p.id, p.name, p.lat, p.lng, p.updated_at FROM places p ${whereSql}`)
    .bind(...params)
    .all();
  let list = candidates;
  if (near) {
    list = [];
    for (const r of candidates) {
      const d = haversineKm(r.lat, r.lng, near[0], near[1]);
      if (d !== null && d <= radius) list.push({ ...r, distance_km: d });
    }
  }
  if (sort === 'name') {
    for (const r of list) r._key = foldText(r.name);
    list.sort((a, b) => cmp(a._key, b._key) || a.id - b.id);
  } else if (sort === 'distance') {
    list.sort((a, b) => a.distance_km - b.distance_km || a.id - b.id);
  } else {
    list.sort((a, b) => cmp(b.updated_at, a.updated_at) || b.id - a.id);
  }
  const total = list.length;
  const page = list.slice(offset, offset + limit);
  if (page.length === 0) return { items: [], total };
  const { results: full } = await db
    .prepare('SELECT * FROM places WHERE id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(page.map((r) => r.id)))
    .all();
  const byId = new Map(full.map((r) => [r.id, r]));
  const rows = [];
  for (const r of page) {
    const row = byId.get(r.id);
    if (!row) continue;
    if (near) row.distance_km = r.distance_km;
    rows.push(row);
  }
  return { items: await hydratePlaces(db, rows), total };
}

// Validate one uploaded image File; returns { bytes, type }.
async function checkImage(file) {
  if (!looksAllowed(file)) throw new HttpError(400, 'Chỉ chấp nhận ảnh JPG, PNG hoặc WebP');
  if (file.size > MAX_FILE_SIZE) throw new HttpError(413, 'File quá lớn (tối đa 15MB mỗi ảnh)');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffType(bytes);
  if (!type) throw new HttpError(400, 'Không đọc được ảnh (định dạng không hỗ trợ hoặc file hỏng)');
  return { bytes, type };
}

export function placeRoutes() {
  const r = new Hono();

  r.get('/places', async (c) => c.json(await listPlaces(c.env.DB, c.req.query())));

  r.get('/places/:id', async (c) => {
    const id = parseId(c.req.param('id'));
    const place = id && (await getPlace(c.env.DB, id));
    if (!place) throw new HttpError(404, 'Không tìm thấy địa điểm');
    return c.json(place);
  });

  r.post('/places', async (c) => {
    const db = c.env.DB;
    const body = await readJson(c);
    const data = validatePlaceInput(body, null, await getCategoryIds(db));
    if (data.tags === null) data.tags = [];
    const id = await savePlace(db, null, data);
    return c.json(await getPlace(db, id), 201);
  });

  r.put('/places/:id', async (c) => {
    const db = c.env.DB;
    const id = parseId(c.req.param('id'));
    const existing = id && (await getPlaceRow(db, id));
    if (!existing) throw new HttpError(404, 'Không tìm thấy địa điểm');
    const body = await readJson(c);
    const data = validatePlaceInput(body, existing, await getCategoryIds(db));
    await savePlace(db, id, data);
    return c.json(await getPlace(db, id));
  });

  r.delete('/places/:id', async (c) => {
    const db = c.env.DB;
    const id = parseId(c.req.param('id'));
    const existing = id && (await db.prepare('SELECT id FROM places WHERE id = ?').bind(id).first());
    if (!existing) throw new HttpError(404, 'Không tìm thấy địa điểm');
    const { results: files } = await db.prepare('SELECT file, thumb_file FROM photos WHERE place_id = ?').bind(id).all();
    await db.batch([
      db.prepare('DELETE FROM photos WHERE place_id = ?').bind(id),
      db.prepare('DELETE FROM place_tags WHERE place_id = ?').bind(id),
      db.prepare('DELETE FROM places WHERE id = ?').bind(id),
      db.prepare(CLEANUP_ORPHAN_TAGS),
    ]);
    await removeObjects(c.env.PHOTOS, files.flatMap((f) => [f.file, f.thumb_file]));
    return c.json({ ok: true });
  });

  /**
   * multipart/form-data:
   *   photos  (File, 1..6)            the image to store (JPEG/PNG/WebP, <= 15MB), stored as-is
   *   thumbs  (File, optional)         thumbnail for photos[i] (same order); missing -> thumb = photo
   *   width / height (text, optional)  dimensions of photos[i]; missing -> parsed from the file header
   */
  r.post('/places/:id/photos', async (c) => {
    const db = c.env.DB;
    const bucket = c.env.PHOTOS;
    const id = parseId(c.req.param('id'));
    if (!id || !(await db.prepare('SELECT 1 AS x FROM places WHERE id = ?').bind(id).first())) {
      throw new HttpError(404, 'Không tìm thấy địa điểm');
    }
    const form = await readForm(c, MAX_UPLOAD_BODY);
    const photos = [];
    const thumbs = [];
    if (form) {
      for (const [key, value] of form.entries()) {
        if (!isFile(value)) continue;
        if (key === 'photos') photos.push(value);
        else if (key === 'thumbs') thumbs.push(value);
        else throw new HttpError(400, 'Trường file không đúng hoặc quá nhiều file');
      }
    }
    if (photos.length > MAX_FILES || thumbs.length > MAX_FILES) {
      throw new HttpError(400, 'Quá nhiều file (tối đa 6 ảnh mỗi lần)');
    }
    if (photos.length === 0) throw new HttpError(400, 'Chưa chọn ảnh nào');
    const widths = form.getAll('width');
    const heights = form.getAll('height');

    const items = [];
    for (const [i, f] of photos.entries()) {
      const main = await checkImage(f);
      const thumb = thumbs[i] ? await checkImage(thumbs[i]) : null;
      let width = positiveInt(widths[i]);
      let height = positiveInt(heights[i]);
      if (!width || !height) {
        const size = imageSize(main.bytes, main.type);
        width = size ? size.width : null;
        height = size ? size.height : null;
      }
      items.push({ main, thumb, width, height });
    }

    const written = [];
    try {
      const processed = [];
      for (const it of items) {
        const file = newKey(it.main.type);
        await bucket.put(file, it.main.bytes, { httpMetadata: { contentType: it.main.type } });
        written.push(file);
        let thumbFile = file;
        if (it.thumb) {
          thumbFile = newKey(it.thumb.type, '_thumb');
          await bucket.put(thumbFile, it.thumb.bytes, { httpMetadata: { contentType: it.thumb.type } });
          written.push(thumbFile);
        }
        processed.push({ file, thumb_file: thumbFile, width: it.width, height: it.height });
      }
      // Place may have been deleted while uploading.
      if (!(await db.prepare('SELECT 1 AS x FROM places WHERE id = ?').bind(id).first())) {
        throw new HttpError(404, 'Không tìm thấy địa điểm');
      }
      const now = nowIso();
      await db.batch([
        ...processed.map((p) =>
          db
            .prepare(
              `INSERT INTO photos (place_id, file, thumb_file, width, height, sort_order, created_at)
               SELECT ?1, ?2, ?3, ?4, ?5, COALESCE(MAX(sort_order), -1) + 1, ?6 FROM photos WHERE place_id = ?1`
            )
            .bind(id, p.file, p.thumb_file, p.width, p.height, now)
        ),
        touchPlaceStatement(db, id),
      ]);
    } catch (err) {
      await removeObjects(bucket, written);
      throw err;
    }
    return c.json(await getPlace(db, id));
  });

  r.delete('/photos/:photoId', async (c) => {
    const db = c.env.DB;
    const pid = parseId(c.req.param('photoId'));
    const photo = pid && (await db.prepare('SELECT * FROM photos WHERE id = ?').bind(pid).first());
    if (!photo) throw new HttpError(404, 'Không tìm thấy ảnh');
    await db.batch([db.prepare('DELETE FROM photos WHERE id = ?').bind(pid), touchPlaceStatement(db, photo.place_id)]);
    await removeObjects(c.env.PHOTOS, [photo.file, photo.thumb_file]);
    return c.json(await getPlace(db, photo.place_id));
  });

  return r;
}
