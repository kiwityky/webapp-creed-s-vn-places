'use strict';

const express = require('express');
const multer = require('multer');
const { HttpError, parseId } = require('../lib/http');
const { foldText } = require('../lib/text');
const { hydratePlaces, getPlace, validatePlaceInput, savePlace, touchPlace, cleanupOrphanTags } = require('../lib/places');
const { processImage, removeFiles } = require('../lib/images');

const MAX_FILES = 6;
const MAX_FILE_SIZE = 15 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);
const ALLOWED_EXT = /\.(jpe?g|png|webp|heic|heif)$/i;

const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 5000;
const DEFAULT_RADIUS_KM = 10;

function escapeLike(s) {
  return s.replace(/[\\%_]/g, (c) => '\\' + c);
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

module.exports = function placeRoutes({ db, uploadsDir }) {
  const router = express.Router();

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_FILE_SIZE, files: MAX_FILES },
    fileFilter: (req, file, cb) => {
      if (ALLOWED_MIME.has(file.mimetype) || ALLOWED_EXT.test(file.originalname || '')) return cb(null, true);
      cb(new HttpError(400, 'Chỉ chấp nhận ảnh JPG, PNG, WebP hoặc HEIC'));
    },
  });

  router.get('/places', (req, res) => {
    const q = req.query;
    const where = [];
    const params = [];
    let select = 'p.*';
    const selectParams = [];

    const text = foldText(str(q.q));
    if (text) {
      for (const token of text.split(' ')) {
        where.push("p.search_text LIKE ? ESCAPE '\\'");
        params.push(`%${escapeLike(token)}%`);
      }
    }
    const cat = str(q.category_id);
    if (cat) {
      const ids = cat.split(',').map(Number).filter(Number.isInteger);
      if (ids.length === 0) throw new HttpError(400, 'category_id không hợp lệ');
      where.push(`p.category_id IN (${ids.map(() => '?').join(',')})`);
      params.push(...ids);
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
    if (str(q.near)) {
      near = parseNear(q.near);
      let radius = DEFAULT_RADIUS_KM;
      if (str(q.radius_km)) {
        radius = Number(q.radius_km);
        if (!Number.isFinite(radius) || radius <= 0) throw new HttpError(400, 'radius_km không hợp lệ');
      }
      select += ', haversine(p.lat, p.lng, ?, ?) AS distance_km';
      selectParams.push(near[0], near[1]);
      where.push('p.lat IS NOT NULL AND p.lng IS NOT NULL AND haversine(p.lat, p.lng, ?, ?) <= ?');
      params.push(near[0], near[1], radius);
    }

    let sort = str(q.sort) || (near ? 'distance' : 'updated');
    if (sort === 'distance' && !near) sort = 'updated';
    const orderBy = {
      updated: 'p.updated_at DESC, p.id DESC',
      name: 'unaccent(p.name), p.id',
      distance: 'distance_km ASC, p.id',
    }[sort];
    if (!orderBy) throw new HttpError(400, 'sort phải là updated, name hoặc distance');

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
    const total = db.prepare(`SELECT COUNT(*) AS n FROM places p ${whereSql}`).get(...params).n;
    const rows = db
      .prepare(`SELECT ${select} FROM places p ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
      .all(...selectParams, ...params, limit, offset);
    res.json({ items: hydratePlaces(db, rows), total });
  });

  router.get('/places/:id', (req, res) => {
    const id = parseId(req.params.id);
    const place = id && getPlace(db, id);
    if (!place) throw new HttpError(404, 'Không tìm thấy địa điểm');
    res.json(place);
  });

  router.post('/places', (req, res) => {
    const data = validatePlaceInput(db, req.body, null);
    if (data.tags === null) data.tags = [];
    const id = savePlace(db, null, data);
    res.status(201).json(getPlace(db, id));
  });

  router.put('/places/:id', (req, res) => {
    const id = parseId(req.params.id);
    const existing = id && db.prepare('SELECT * FROM places WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Không tìm thấy địa điểm');
    const data = validatePlaceInput(db, req.body, existing);
    savePlace(db, id, data);
    res.json(getPlace(db, id));
  });

  router.delete('/places/:id', (req, res) => {
    const id = parseId(req.params.id);
    const existing = id && db.prepare('SELECT id FROM places WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Không tìm thấy địa điểm');
    const files = db.prepare('SELECT file, thumb_file FROM photos WHERE place_id = ?').all(id);
    db.transaction(() => {
      db.prepare('DELETE FROM places WHERE id = ?').run(id);
      cleanupOrphanTags(db);
    })();
    removeFiles(uploadsDir, files.flatMap((f) => [f.file, f.thumb_file]));
    res.json({ ok: true });
  });

  router.post('/places/:id/photos', (req, res, next) => {
    const id = parseId(req.params.id);
    if (!id || !db.prepare('SELECT 1 FROM places WHERE id = ?').get(id)) {
      return next(new HttpError(404, 'Không tìm thấy địa điểm'));
    }
    // `thumbs` (thumbnail do client tạo, dùng cho bản Cloudflare) được bỏ qua: sharp tự tạo thumb.
    upload.fields([{ name: 'photos', maxCount: MAX_FILES }, { name: 'thumbs', maxCount: MAX_FILES }])(req, res, async (err) => {
      try {
        if (err) throw err;
        const files = req.files?.photos || [];
        if (files.length === 0) throw new HttpError(400, 'Chưa chọn ảnh nào');
        const processed = [];
        try {
          for (const f of files) processed.push(await processImage(f.buffer, uploadsDir));
        } catch (e) {
          removeFiles(uploadsDir, processed.flatMap((p) => [p.file, p.thumb_file]));
          if (e instanceof HttpError) throw e;
          throw new HttpError(400, 'Không đọc được ảnh (định dạng không hỗ trợ hoặc file hỏng)');
        }
        // Place may have been deleted while images were processed.
        if (!db.prepare('SELECT 1 FROM places WHERE id = ?').get(id)) {
          removeFiles(uploadsDir, processed.flatMap((p) => [p.file, p.thumb_file]));
          throw new HttpError(404, 'Không tìm thấy địa điểm');
        }
        db.transaction(() => {
          let order = db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM photos WHERE place_id = ?').get(id).n;
          const ins = db.prepare(
            'INSERT INTO photos (place_id, file, thumb_file, width, height, sort_order, created_at) VALUES (?,?,?,?,?,?,?)'
          );
          const now = new Date().toISOString();
          for (const p of processed) ins.run(id, p.file, p.thumb_file, p.width, p.height, order++, now);
          touchPlace(db, id);
        })();
        res.json(getPlace(db, id));
      } catch (e) {
        next(e);
      }
    });
  });

  router.delete('/photos/:photoId', (req, res) => {
    const pid = parseId(req.params.photoId);
    const photo = pid && db.prepare('SELECT * FROM photos WHERE id = ?').get(pid);
    if (!photo) throw new HttpError(404, 'Không tìm thấy ảnh');
    db.transaction(() => {
      db.prepare('DELETE FROM photos WHERE id = ?').run(pid);
      touchPlace(db, photo.place_id);
    })();
    removeFiles(uploadsDir, [photo.file, photo.thumb_file]);
    res.json(getPlace(db, photo.place_id));
  });

  return router;
};
