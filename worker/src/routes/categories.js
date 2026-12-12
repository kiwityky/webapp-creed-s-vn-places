import { Hono } from 'hono';
import { HttpError, parseId, readJson } from '../lib/http.js';
import { nowIso } from '../lib/places.js';

const HEX = /^#[0-9a-fA-F]{6}$/;
const DEFAULT_ICON = '📍';
const DEFAULT_COLOR = '#64748b';

const SELECT_WITH_COUNT = `
  SELECT c.id, c.name, c.icon, c.color, c.sort_order, COUNT(p.id) AS place_count
  FROM categories c LEFT JOIN places p ON p.category_id = c.id`;

async function getCategory(db, id) {
  return (await db.prepare(`${SELECT_WITH_COUNT} WHERE c.id = ? GROUP BY c.id`).bind(id).first()) || null;
}

function cleanName(v) {
  if (typeof v !== 'string' || !v.trim()) throw new HttpError(400, 'Tên danh mục là bắt buộc');
  const s = v.replace(/\s+/g, ' ').trim();
  if (s.length > 50) throw new HttpError(400, 'Tên danh mục quá dài (tối đa 50 ký tự)');
  return s;
}

function cleanIcon(v) {
  if (v === undefined || v === null || v === '') return DEFAULT_ICON;
  if (typeof v !== 'string' || v.trim().length > 16) throw new HttpError(400, 'Biểu tượng không hợp lệ');
  return v.trim();
}

function cleanColor(v) {
  if (v === undefined || v === null || v === '') return DEFAULT_COLOR;
  if (typeof v !== 'string' || !HEX.test(v)) throw new HttpError(400, 'Màu phải có dạng #rrggbb');
  return v.toLowerCase();
}

async function nameTaken(db, name, exceptId = 0) {
  return Boolean(
    await db.prepare('SELECT 1 AS x FROM categories WHERE name = ? COLLATE NOCASE AND id != ?').bind(name, exceptId).first()
  );
}

function isUniqueError(err) {
  return /UNIQUE constraint failed/i.test(String(err && err.message));
}

export function categoryRoutes() {
  const r = new Hono();

  r.get('/', async (c) => {
    const { results } = await c.env.DB.prepare(`${SELECT_WITH_COUNT} GROUP BY c.id ORDER BY c.sort_order, c.id`).all();
    return c.json(results);
  });

  r.post('/', async (c) => {
    const db = c.env.DB;
    const body = (await readJson(c)) || {};
    const name = cleanName(body.name);
    const icon = cleanIcon(body.icon);
    const color = cleanColor(body.color);
    if (await nameTaken(db, name)) throw new HttpError(409, 'Tên danh mục đã tồn tại');
    let id;
    try {
      const res = await db
        .prepare(
          `INSERT INTO categories (name, icon, color, sort_order)
           SELECT ?, ?, ?, COALESCE(MAX(sort_order), -1) + 1 FROM categories`
        )
        .bind(name, icon, color)
        .run();
      id = res.meta.last_row_id;
    } catch (err) {
      if (isUniqueError(err)) throw new HttpError(409, 'Tên danh mục đã tồn tại');
      throw err;
    }
    return c.json(await getCategory(db, id), 201);
  });

  // Must be registered before /:id
  r.put('/reorder', async (c) => {
    const db = c.env.DB;
    const body = await readJson(c);
    const ids = body && body.ids;
    if (!Array.isArray(ids) || !ids.every((x) => Number.isInteger(x))) {
      throw new HttpError(400, 'ids phải là mảng số');
    }
    const order = new Map();
    ids.forEach((id, i) => order.set(id, i)); // last occurrence wins, like sequential UPDATEs
    const { results } = await db.prepare('SELECT id FROM categories ORDER BY sort_order, id').all();
    const pairs = [];
    let next = ids.length;
    for (const row of results) {
      // Categories not listed keep their relative order after the listed ones.
      pairs.push([row.id, order.has(row.id) ? order.get(row.id) : next++]);
    }
    if (pairs.length) {
      await db
        .prepare(
          `UPDATE categories SET sort_order = (
             SELECT json_extract(j.value, '$[1]') FROM json_each(?1) j WHERE json_extract(j.value, '$[0]') = categories.id)
           WHERE id IN (SELECT json_extract(value, '$[0]') FROM json_each(?1))`
        )
        .bind(JSON.stringify(pairs))
        .run();
    }
    return c.json({ ok: true });
  });

  r.put('/:id', async (c) => {
    const db = c.env.DB;
    const id = parseId(c.req.param('id'));
    const cur = id && (await db.prepare('SELECT * FROM categories WHERE id = ?').bind(id).first());
    if (!cur) throw new HttpError(404, 'Không tìm thấy danh mục');
    const body = (await readJson(c)) || {};
    const name = 'name' in body ? cleanName(body.name) : cur.name;
    const icon = 'icon' in body ? cleanIcon(body.icon) : cur.icon;
    const color = 'color' in body ? cleanColor(body.color) : cur.color;
    let sortOrder = cur.sort_order;
    if ('sort_order' in body) {
      if (!Number.isInteger(body.sort_order)) throw new HttpError(400, 'sort_order phải là số nguyên');
      sortOrder = body.sort_order;
    }
    if (await nameTaken(db, name, id)) throw new HttpError(409, 'Tên danh mục đã tồn tại');
    try {
      await db
        .prepare('UPDATE categories SET name = ?, icon = ?, color = ?, sort_order = ? WHERE id = ?')
        .bind(name, icon, color, sortOrder, id)
        .run();
    } catch (err) {
      if (isUniqueError(err)) throw new HttpError(409, 'Tên danh mục đã tồn tại');
      throw err;
    }
    return c.json(await getCategory(db, id));
  });

  r.delete('/:id', async (c) => {
    const db = c.env.DB;
    const id = parseId(c.req.param('id'));
    const cur = id && (await getCategory(db, id));
    if (!cur) throw new HttpError(404, 'Không tìm thấy danh mục');
    const moveToRaw = c.req.query('moveTo');
    if (cur.place_count > 0) {
      if (moveToRaw === undefined || moveToRaw === '') {
        throw new HttpError(409, 'Danh mục vẫn còn địa điểm, hãy chọn danh mục để chuyển sang', {
          place_count: cur.place_count,
        });
      }
      const moveTo = parseId(moveToRaw);
      if (!moveTo || moveTo === id || !(await db.prepare('SELECT 1 AS x FROM categories WHERE id = ?').bind(moveTo).first())) {
        throw new HttpError(400, 'Danh mục chuyển đến không hợp lệ');
      }
      await db.batch([
        db.prepare('UPDATE places SET category_id = ?, updated_at = ? WHERE category_id = ?').bind(moveTo, nowIso(), id),
        db.prepare('DELETE FROM categories WHERE id = ?').bind(id),
      ]);
    } else {
      await db.prepare('DELETE FROM categories WHERE id = ?').bind(id).run();
    }
    return c.json({ ok: true });
  });

  return r;
}
