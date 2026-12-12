'use strict';

const { foldText } = require('./text');
const { isValidLat, isValidLng } = require('./geo');
const { isProvinceCode } = require('./provinces');
const { HttpError } = require('./http');

const TEXT_FIELDS = {
  name: 200,
  address: 500,
  phone: 100,
  website: 500,
  opening_hours: 500,
  notes: 10000,
};

function photoUrl(file) {
  return `/uploads/${file}`;
}

function serializePhoto(p) {
  return {
    id: p.id,
    url: photoUrl(p.file),
    thumb_url: photoUrl(p.thumb_file),
    width: p.width,
    height: p.height,
  };
}

// Attach category, tags and photos to a list of place rows (3 queries total).
function hydratePlaces(db, rows) {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const marks = ids.map(() => '?').join(',');

  const cats = new Map(
    db.prepare('SELECT id, name, icon, color FROM categories').all().map((c) => [c.id, c])
  );
  const tags = new Map();
  for (const t of db
    .prepare(
      `SELECT pt.place_id, t.name FROM place_tags pt JOIN tags t ON t.id = pt.tag_id
       WHERE pt.place_id IN (${marks}) ORDER BY t.name COLLATE NOCASE`
    )
    .all(...ids)) {
    if (!tags.has(t.place_id)) tags.set(t.place_id, []);
    tags.get(t.place_id).push(t.name);
  }
  const photos = new Map();
  for (const p of db
    .prepare(`SELECT * FROM photos WHERE place_id IN (${marks}) ORDER BY sort_order, id`)
    .all(...ids)) {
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

function getPlace(db, id) {
  const row = db.prepare('SELECT * FROM places WHERE id = ?').get(id);
  if (!row) return null;
  return hydratePlaces(db, [row])[0];
}

function normalizeTags(input) {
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
function validatePlaceInput(db, body, existing) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Dữ liệu không hợp lệ');
  }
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
    if (!Number.isInteger(cid) || !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(cid)) {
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

function getOrCreateTagId(db, name) {
  const row = db.prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE').get(name);
  if (row) return row.id;
  return db.prepare('INSERT INTO tags (name) VALUES (?)').run(name).lastInsertRowid;
}

function setPlaceTags(db, placeId, tags) {
  db.prepare('DELETE FROM place_tags WHERE place_id = ?').run(placeId);
  const ins = db.prepare('INSERT OR IGNORE INTO place_tags (place_id, tag_id) VALUES (?, ?)');
  for (const t of tags) ins.run(placeId, getOrCreateTagId(db, t));
}

function cleanupOrphanTags(db) {
  db.prepare('DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM place_tags)').run();
}

function refreshSearchText(db, placeId) {
  const p = db.prepare('SELECT name, address, notes, phone FROM places WHERE id = ?').get(placeId);
  if (!p) return;
  const tags = db
    .prepare('SELECT t.name FROM place_tags pt JOIN tags t ON t.id = pt.tag_id WHERE pt.place_id = ?')
    .all(placeId)
    .map((t) => t.name);
  const phoneDigits = (p.phone || '').replace(/\D/g, '');
  const text = foldText([p.name, p.address, p.notes, tags.join(' '), p.phone, phoneDigits].filter(Boolean).join(' '));
  db.prepare('UPDATE places SET search_text = ? WHERE id = ?').run(text, placeId);
}

// Insert (id null) or update a place from validated data; runs in caller's transaction or its own.
function savePlace(db, id, data, timestamps = {}) {
  const now = new Date().toISOString();
  const run = db.transaction(() => {
    let placeId = id;
    const cols = [
      data.name, data.category_id, data.address, data.province_code, data.lat, data.lng,
      data.phone, data.website, data.opening_hours, data.notes,
    ];
    if (placeId === null) {
      placeId = Number(
        db
          .prepare(
            `INSERT INTO places (name, category_id, address, province_code, lat, lng, phone, website,
              opening_hours, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
          )
          .run(...cols, timestamps.created_at || now, timestamps.updated_at || now).lastInsertRowid
      );
    } else {
      db.prepare(
        `UPDATE places SET name=?, category_id=?, address=?, province_code=?, lat=?, lng=?, phone=?,
          website=?, opening_hours=?, notes=?, updated_at=? WHERE id=?`
      ).run(...cols, now, placeId);
    }
    if (data.tags !== null) {
      setPlaceTags(db, placeId, data.tags);
      cleanupOrphanTags(db);
    }
    refreshSearchText(db, placeId);
    return placeId;
  });
  return run();
}

function touchPlace(db, id) {
  db.prepare('UPDATE places SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), id);
}

module.exports = {
  hydratePlaces,
  getPlace,
  validatePlaceInput,
  normalizeTags,
  savePlace,
  touchPlace,
  setPlaceTags,
  cleanupOrphanTags,
  refreshSearchText,
};
