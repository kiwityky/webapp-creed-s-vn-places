'use strict';

const express = require('express');
const { HttpError, parseId } = require('../lib/http');

const HEX = /^#[0-9a-fA-F]{6}$/;
const DEFAULT_ICON = '📍';
const DEFAULT_COLOR = '#64748b';

const SELECT_WITH_COUNT = `
  SELECT c.id, c.name, c.icon, c.color, c.sort_order, COUNT(p.id) AS place_count
  FROM categories c LEFT JOIN places p ON p.category_id = c.id`;

function getCategory(db, id) {
  return db.prepare(`${SELECT_WITH_COUNT} WHERE c.id = ? GROUP BY c.id`).get(id) || null;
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

function nameTaken(db, name, exceptId = 0) {
  return Boolean(
    db.prepare('SELECT 1 FROM categories WHERE name = ? COLLATE NOCASE AND id != ?').get(name, exceptId)
  );
}

module.exports = function categoryRoutes({ db }) {
  const router = express.Router();

  router.get('/', (req, res) => {
    res.json(db.prepare(`${SELECT_WITH_COUNT} GROUP BY c.id ORDER BY c.sort_order, c.id`).all());
  });

  router.post('/', (req, res) => {
    const body = req.body || {};
    const name = cleanName(body.name);
    const icon = cleanIcon(body.icon);
    const color = cleanColor(body.color);
    if (nameTaken(db, name)) throw new HttpError(409, 'Tên danh mục đã tồn tại');
    const next = db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM categories').get().n;
    const id = db
      .prepare('INSERT INTO categories (name, icon, color, sort_order) VALUES (?, ?, ?, ?)')
      .run(name, icon, color, next).lastInsertRowid;
    res.status(201).json(getCategory(db, id));
  });

  // Must be registered before /:id
  router.put('/reorder', (req, res) => {
    const ids = req.body && req.body.ids;
    if (!Array.isArray(ids) || !ids.every((x) => Number.isInteger(x))) {
      throw new HttpError(400, 'ids phải là mảng số');
    }
    const upd = db.prepare('UPDATE categories SET sort_order = ? WHERE id = ?');
    db.transaction(() => {
      ids.forEach((id, i) => upd.run(i, id));
      // Categories not listed keep their relative order after the listed ones.
      const rest = db
        .prepare(
          `SELECT id FROM categories WHERE id NOT IN (${ids.map(() => '?').join(',') || 'NULL'})
           ORDER BY sort_order, id`
        )
        .all(...ids);
      rest.forEach((r, i) => upd.run(ids.length + i, r.id));
    })();
    res.json({ ok: true });
  });

  router.put('/:id', (req, res) => {
    const id = parseId(req.params.id);
    const cur = id && db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
    if (!cur) throw new HttpError(404, 'Không tìm thấy danh mục');
    const body = req.body || {};
    const name = 'name' in body ? cleanName(body.name) : cur.name;
    const icon = 'icon' in body ? cleanIcon(body.icon) : cur.icon;
    const color = 'color' in body ? cleanColor(body.color) : cur.color;
    let sortOrder = cur.sort_order;
    if ('sort_order' in body) {
      if (!Number.isInteger(body.sort_order)) throw new HttpError(400, 'sort_order phải là số nguyên');
      sortOrder = body.sort_order;
    }
    if (nameTaken(db, name, id)) throw new HttpError(409, 'Tên danh mục đã tồn tại');
    db.prepare('UPDATE categories SET name = ?, icon = ?, color = ?, sort_order = ? WHERE id = ?').run(
      name,
      icon,
      color,
      sortOrder,
      id
    );
    res.json(getCategory(db, id));
  });

  router.delete('/:id', (req, res) => {
    const id = parseId(req.params.id);
    const cur = id && getCategory(db, id);
    if (!cur) throw new HttpError(404, 'Không tìm thấy danh mục');
    const moveToRaw = req.query.moveTo;
    if (cur.place_count > 0) {
      if (moveToRaw === undefined || moveToRaw === '') {
        throw new HttpError(409, 'Danh mục vẫn còn địa điểm, hãy chọn danh mục để chuyển sang', {
          place_count: cur.place_count,
        });
      }
      const moveTo = parseId(moveToRaw);
      if (!moveTo || moveTo === id || !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(moveTo)) {
        throw new HttpError(400, 'Danh mục chuyển đến không hợp lệ');
      }
      db.transaction(() => {
        db.prepare('UPDATE places SET category_id = ?, updated_at = ? WHERE category_id = ?').run(
          moveTo,
          new Date().toISOString(),
          id
        );
        db.prepare('DELETE FROM categories WHERE id = ?').run(id);
      })();
    } else {
      db.prepare('DELETE FROM categories WHERE id = ?').run(id);
    }
    res.json({ ok: true });
  });

  return router;
};
