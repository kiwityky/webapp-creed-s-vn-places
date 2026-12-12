import { foldText } from './text.js';
import { isValidLat, isValidLng } from './geo.js';
import { isProvinceCode } from './provinces.js';
import { HttpError } from './http.js';

const TEXT_FIELDS = {
  name: 200,
  address: 500,
  phone: 100,
  website: 500,
  opening_hours: 500,
  notes: 10000,
};

export const CLEANUP_ORPHAN_TAGS = 'DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM place_tags)';

export function photoUrl(file) {
  return `/uploads/${file}`;
}

export function serializePhoto(p) {
  return {
    id: p.id,
    url: photoUrl(p.file),
    thumb_url: photoUrl(p.thumb_file),
    width: p.width,
    height: p.height,
  };
}

export function nowIso() {
  return new Date().toISOString();
}

// Attach category, tags and photos to a list of place rows (one D1 round trip).
export async function hydratePlaces(db, rows) {
  if (rows.length === 0) return [];
  const ids = JSON.stringify(rows.map((r) => r.id));
  const [catRes, tagRes, photoRes] = await db.batch([
    db.prepare('SELECT id, name, icon, color FROM categories'),
    db
      .prepare(
        `SELECT pt.place_id, t.name FROM place_tags pt JOIN tags t ON t.id = pt.tag_id
         WHERE pt.place_id IN (SELECT value FROM json_each(?)) ORDER BY t.name COLLATE NOCASE`
      )
      .bind(ids),
    db.prepare('SELECT * FROM photos WHERE place_id IN (SELECT value FROM json_each(?)) ORDER BY sort_order, id').bind(ids),
  ]);
  const cats = new Map(catRes.results.map((c) => [c.id, c]));
  const tags = new Map();
  for (const t of tagRes.results) {
    if (!tags.has(t.place_id)) tags.set(t.place_id, []);
    tags.get(t.place_id).push(t.name);
  }
  const photos = new Map();
  for (const p of photoRes.results) {
    if (!photos.has(p.place_id)) photos.set(p.place_id, []);
    photos.get(p.place_id).push(serializePhoto(p));
  }

  return rows.map((r) => {
    const out = {
      id: r.id,
      name: r.name,
      category_id: r.category_id,
      category: cats.get(r.category_id) || null,
      tags: tags.get(r.id) || [],
      address: r.address,
      province_code: r.province_code,
      lat: r.lat,
      lng: r.lng,
      phone: r.phone,
      website: r.website,
      opening_hours: r.opening_hours,
      notes: r.notes,
      photos: photos.get(r.id) || [],
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
    if (r.distance_km !== undefined) {
      out.distance_km = r.distance_km === null ? null : Math.round(r.distance_km * 1000) / 1000;
    }
    return out;
  });
}

export async function getPlaceRow(db, id) {
  return db.prepare('SELECT * FROM places WHERE id = ?').bind(id).first();
}

export async function getPlace(db, id) {
  const row = await getPlaceRow(db, id);
  if (!row) return null;
  return (await hydratePlaces(db, [row]))[0];
}

export async function getCategoryIds(db) {
  const { results } = await db.prepare('SELECT id FROM categories').all();
  return new Set(results.map((r) => r.id));
}

export function normalizeTags(input) {
  let list = input;
  if (list === null || list === undefined) return [];
  if (typeof list === 'string') list = list.split(',');
  if (!Array.isArray(list)) throw new HttpError(400, 'Tag phải là mảng chuỗi');
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    if (typeof raw !== 'string' && typeof raw !== 'number') continue;
    const t = String(raw).replace(/^#+/, '').replace(/\s+/g, ' ').trim().slice(0, 50);
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  if (out.length > 30) throw new HttpError(400, 'Tối đa 30 tag cho mỗi địa điểm');
  return out;
}

function toNullableNumber(v, field) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) {
    throw new HttpError(400, `Giá trị ${field} không hợp lệ`);
  }
  return n;
}

// Validate a (possibly partial) place body. `existing` is the current row for updates.
// `categoryIds` is a Set of valid category ids (or a predicate).
export function validatePlaceInput(body, existing, categoryIds) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Dữ liệu không hợp lệ');
  }
  const hasCategory = typeof categoryIds === 'function' ? categoryIds : (id) => categoryIds.has(id);
  const data = {};
  for (const [field, max] of Object.entries(TEXT_FIELDS)) {
    if (!(field in body)) {
      data[field] = existing ? existing[field] : null;
      continue;
    }
    const v = body[field];
    if (v === null || v === undefined) {
      data[field] = null;
    } else if (typeof v === 'string' || typeof v === 'number') {
      const s = String(v).trim();
      if (s.length > max) throw new HttpError(400, `Trường ${field} quá dài (tối đa ${max} ký tự)`);
      data[field] = s || null;
    } else {
      throw new HttpError(400, `Trường ${field} không hợp lệ`);
    }
  }
  if (!data.name) throw new HttpError(400, 'Tên địa điểm là bắt buộc');

  if ('category_id' in body || !existing) {
    const cid = Number(body.category_id);
    if (!Number.isInteger(cid) || !hasCategory(cid)) {
      throw new HttpError(400, 'Danh mục không hợp lệ');
    }
    data.category_id = cid;
  } else {
    data.category_id = existing.category_id;
  }

  if ('province_code' in body) {
    const pc = body.province_code;
    if (pc === null || pc === undefined || pc === '') data.province_code = null;
    else if (typeof pc === 'string' && isProvinceCode(pc)) data.province_code = pc;
    else throw new HttpError(400, 'Mã tỉnh/thành không hợp lệ');
  } else {
    data.province_code = existing ? existing.province_code : null;
  }

  data.lat = 'lat' in body ? toNullableNumber(body.lat, 'lat') : existing ? existing.lat : null;
  data.lng = 'lng' in body ? toNullableNumber(body.lng, 'lng') : existing ? existing.lng : null;
  if ((data.lat === null) !== (data.lng === null)) {
    throw new HttpError(400, 'Cần cả vĩ độ và kinh độ (hoặc bỏ trống cả hai)');
  }
  if (data.lat !== null && (!isValidLat(data.lat) || !isValidLng(data.lng))) {
    throw new HttpError(400, 'Toạ độ không hợp lệ');
  }

  data.tags = 'tags' in body ? normalizeTags(body.tags) : null; // null = keep existing
  return data;
}

// search_text = folded name + address + notes + tags + phone (+ phone digits). Computed in JS.
export function buildSearchText(data, tagNames) {
  const phoneDigits = (data.phone || '').replace(/\D/g, '');
  return foldText(
    [data.name, data.address, data.notes, tagNames.join(' '), data.phone, phoneDigits].filter(Boolean).join(' ')
  );
}

async function currentTagNames(db, placeId) {
  const { results } = await db
    .prepare('SELECT t.name FROM place_tags pt JOIN tags t ON t.id = pt.tag_id WHERE pt.place_id = ?')
    .bind(placeId)
    .all();
  return results.map((r) => r.name);
}

// Statements that replace a place's tags. `pidSql` is '?' (bound to placeId) or an SQL expression.
export function tagStatements(db, placeId, tags, { clearFirst }) {
  const stmts = [];
  const pidSql = placeId === null ? '(SELECT MAX(id) FROM places)' : '?';
  const pidArgs = placeId === null ? [] : [placeId];
  if (clearFirst) stmts.push(db.prepare('DELETE FROM place_tags WHERE place_id = ?').bind(placeId));
  if (tags.length) {
    const json = JSON.stringify(tags);
    stmts.push(db.prepare('INSERT OR IGNORE INTO tags (name) SELECT value FROM json_each(?)').bind(json));
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO place_tags (place_id, tag_id)
           SELECT ${pidSql}, t.id FROM json_each(?) j JOIN tags t ON t.name = j.value COLLATE NOCASE`
        )
        .bind(...pidArgs, json)
    );
  }
  return stmts;
}

// Insert (id null) or update a place from validated data, atomically via db.batch().
export async function savePlace(db, id, data) {
  const now = nowIso();
  const tagNames = data.tags !== null ? data.tags : await currentTagNames(db, id);
  const searchText = buildSearchText(data, tagNames);
  const cols = [
    data.name, data.category_id, data.address, data.province_code, data.lat, data.lng,
    data.phone, data.website, data.opening_hours, data.notes, searchText,
  ];
  const stmts = [];
  if (id === null) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO places (name, category_id, address, province_code, lat, lng, phone, website,
            opening_hours, notes, search_text, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .bind(...cols, now, now)
    );
  } else {
    stmts.push(
      db
        .prepare(
          `UPDATE places SET name=?, category_id=?, address=?, province_code=?, lat=?, lng=?, phone=?,
            website=?, opening_hours=?, notes=?, search_text=?, updated_at=? WHERE id=?`
        )
        .bind(...cols, now, id)
    );
  }
  if (data.tags !== null) {
    stmts.push(...tagStatements(db, id, data.tags, { clearFirst: id !== null }));
    stmts.push(db.prepare(CLEANUP_ORPHAN_TAGS));
  }
  const results = await db.batch(stmts);
  return id === null ? results[0].meta.last_row_id : id;
}

export function touchPlaceStatement(db, id) {
  return db.prepare('UPDATE places SET updated_at = ? WHERE id = ?').bind(nowIso(), id);
}
