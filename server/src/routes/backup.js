'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const AdmZip = require('adm-zip');
const { ZipArchive } = require('archiver');
const { HttpError } = require('../lib/http');
const { hydratePlaces, validatePlaceInput, savePlace, cleanupOrphanTags } = require('../lib/places');
const { foldText } = require('../lib/text');
const { makeThumb, removeFiles, isSafeFileName } = require('../lib/images');

const MAX_IMPORT_SIZE = 2 * 1024 * 1024 * 1024;

function buildExport(db) {
  const categories = db.prepare('SELECT id, name, icon, color, sort_order FROM categories ORDER BY sort_order, id').all();
  const rows = db.prepare('SELECT * FROM places ORDER BY id').all();
  const places = hydratePlaces(db, rows);
  // Include raw file names so a zip backup can be restored.
  const raw = new Map();
  for (const p of db.prepare('SELECT * FROM photos ORDER BY place_id, sort_order, id').all()) raw.set(p.id, p);
  for (const p of places) {
    p.photos = p.photos.map((ph) => ({ ...ph, file: raw.get(ph.id).file, thumb_file: raw.get(ph.id).thumb_file }));
  }
  return { version: 1, exported_at: new Date().toISOString(), categories, places };
}

function stamp() {
  return new Date().toISOString().slice(0, 10);
}

function basenameOf(photo, key, urlKey) {
  const v = photo[key] || (typeof photo[urlKey] === 'string' ? photo[urlKey].split('/').pop() : null);
  return isSafeFileName(v) ? v : null;
}

function placeKey(p) {
  return [foldText(p.name), p.lat ?? '', p.lng ?? '', foldText(p.address || '')].join('|');
}

module.exports = function backupRoutes({ db, uploadsDir, dataDir }) {
  const router = express.Router();
  const tmpDir = path.join(dataDir, 'tmp');
  fs.rmSync(tmpDir, { recursive: true, force: true }); // leftovers from an interrupted import
  fs.mkdirSync(tmpDir, { recursive: true });

  const upload = multer({
    storage: multer.diskStorage({
      destination: tmpDir,
      filename: (req, file, cb) => cb(null, `${crypto.randomUUID()}.upload`),
    }),
    limits: { fileSize: MAX_IMPORT_SIZE, files: 1 },
  });

  router.get('/export', (req, res, next) => {
    const data = buildExport(db);
    const withPhotos = ['1', 'true', 'yes'].includes(String(req.query.include_photos || ''));
    if (!withPhotos) {
      res.attachment(`vn-places-${stamp()}.json`);
      res.type('application/json');
      return res.send(JSON.stringify(data, null, 2));
    }
    res.attachment(`vn-places-${stamp()}.zip`);
    res.type('application/zip');
    const archive = new ZipArchive({ zlib: { level: 6 } });
    archive.on('warning', () => {});
    archive.on('error', (err) => {
      if (!res.headersSent) next(err);
      else res.destroy(err);
    });
    archive.pipe(res);
    archive.append(JSON.stringify(data, null, 2), { name: 'data.json' });
    for (const p of data.places) {
      for (const ph of p.photos) {
        for (const f of [ph.file, ph.thumb_file]) {
          const full = path.join(uploadsDir, f);
          if (fs.existsSync(full)) archive.file(full, { name: `uploads/${f}` });
        }
      }
    }
    archive.finalize();
  });

  router.post('/import', (req, res, next) => {
    upload.single('file')(req, res, async (err) => {
      const tmpPath = req.file && req.file.path;
      const written = []; // files created by this import (removed on failure)
      try {
        if (err) throw err;
        const mode = req.query.mode === undefined || req.query.mode === '' ? 'merge' : String(req.query.mode);
        if (!['merge', 'replace'].includes(mode)) throw new HttpError(400, 'mode phải là merge hoặc replace');
        if (!req.file) throw new HttpError(400, 'Chưa chọn file sao lưu');

        const buf = fs.readFileSync(tmpPath);
        let zip = null;
        let jsonText;
        if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b) {
          try {
            zip = new AdmZip(buf);
          } catch {
            throw new HttpError(400, 'File zip bị hỏng');
          }
          const entry = zip.getEntry('data.json');
          if (!entry) throw new HttpError(400, 'File zip không có data.json');
          jsonText = entry.getData().toString('utf8');
        } else {
          jsonText = buf.toString('utf8').replace(/^﻿/, '');
        }
        let data;
        try {
          data = JSON.parse(jsonText);
        } catch {
          throw new HttpError(400, 'File JSON không hợp lệ');
        }
        if (!data || data.version !== 1 || !Array.isArray(data.categories) || !Array.isArray(data.places)) {
          throw new HttpError(400, 'File sao lưu không đúng định dạng (cần version 1)');
        }

        // Resolve photo files before touching the DB.
        const referenced = new Set(
          mode === 'merge' ? db.prepare('SELECT file, thumb_file FROM photos').all().flatMap((r) => [r.file, r.thumb_file]) : []
        );
        const photoPlan = new Map(); // place index -> [{file, thumb_file, width, height}]
        for (const [i, p] of data.places.entries()) {
          const list = [];
          for (const ph of Array.isArray(p && p.photos) ? p.photos : []) {
            if (!ph || typeof ph !== 'object') continue;
            const src = basenameOf(ph, 'file', 'url');
            const srcThumb = basenameOf(ph, 'thumb_file', 'thumb_url');
            if (!src) continue;
            const meta = { width: Number(ph.width) || null, height: Number(ph.height) || null };
            if (zip) {
              const e = zip.getEntry(`uploads/${src}`);
              if (!e) continue;
              const ext = path.extname(src) || '.webp';
              const file = `${crypto.randomUUID()}${ext}`;
              const content = e.getData();
              fs.writeFileSync(path.join(uploadsDir, file), content);
              written.push(file);
              let thumb;
              const te = srcThumb && zip.getEntry(`uploads/${srcThumb}`);
              if (te) {
                thumb = `${crypto.randomUUID()}_thumb${path.extname(srcThumb) || '.webp'}`;
                fs.writeFileSync(path.join(uploadsDir, thumb), te.getData());
              } else {
                try {
                  thumb = await makeThumb(content, uploadsDir);
                } catch {
                  thumb = file;
                }
              }
              if (thumb !== file) written.push(thumb);
              list.push({ file, thumb_file: thumb, ...meta });
            } else {
              // JSON-only import: keep photos whose files are already on disk.
              const thumb = srcThumb || src;
              if (referenced.has(src) || referenced.has(thumb)) continue;
              if (!fs.existsSync(path.join(uploadsDir, src))) continue;
              list.push({
                file: src,
                thumb_file: fs.existsSync(path.join(uploadsDir, thumb)) ? thumb : src,
                ...meta,
              });
              referenced.add(src);
              referenced.add(thumb);
            }
          }
          photoPlan.set(i, list);
        }

        let oldFiles = [];
        const counts = { categories: 0, places: 0, photos: 0 };
        db.transaction(() => {
          if (mode === 'replace') {
            oldFiles = db.prepare('SELECT file, thumb_file FROM photos').all().flatMap((r) => [r.file, r.thumb_file]);
            db.prepare('DELETE FROM places').run();
            db.prepare('DELETE FROM tags').run();
            db.prepare('DELETE FROM categories').run();
          }

          // Categories: match by name (case-insensitive), otherwise create.
          const catMap = new Map();
          let nextOrder = db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM categories').get().n;
          const findCat = db.prepare('SELECT id FROM categories WHERE name = ? COLLATE NOCASE');
          const insCat = db.prepare('INSERT INTO categories (name, icon, color, sort_order) VALUES (?, ?, ?, ?)');
          const sortedCats = [...data.categories].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
          for (const c of sortedCats) {
            if (!c || typeof c.name !== 'string' || !c.name.trim()) continue;
            const name = c.name.trim().slice(0, 50);
            let row = findCat.get(name);
            if (!row) {
              const icon = typeof c.icon === 'string' && c.icon ? c.icon.slice(0, 16) : '📍';
              const color = typeof c.color === 'string' && /^#[0-9a-f]{6}$/i.test(c.color) ? c.color.toLowerCase() : '#64748b';
              row = { id: Number(insCat.run(name, icon, color, nextOrder++).lastInsertRowid) };
              counts.categories++;
            }
            if (c.id !== undefined) catMap.set(c.id, row.id);
          }
          let fallbackCat = null;
          const getFallback = () => {
            if (fallbackCat) return fallbackCat;
            const row = findCat.get('Khác');
            fallbackCat = row ? row.id : Number(insCat.run('Khác', '📍', '#64748b', nextOrder++).lastInsertRowid);
            if (!row) counts.categories++;
            return fallbackCat;
          };

          const existingKeys = new Set(
            mode === 'merge' ? db.prepare('SELECT name, lat, lng, address FROM places').all().map(placeKey) : []
          );
          const insPhoto = db.prepare(
            'INSERT INTO photos (place_id, file, thumb_file, width, height, sort_order, created_at) VALUES (?,?,?,?,?,?,?)'
          );
          for (const [i, p] of data.places.entries()) {
            if (!p || typeof p !== 'object') continue;
            let categoryId = catMap.get(p.category_id);
            if (!categoryId && p.category && typeof p.category.name === 'string') {
              const row = findCat.get(p.category.name.trim());
              if (row) categoryId = row.id;
            }
            if (!categoryId) categoryId = getFallback();
            let input;
            try {
              input = validatePlaceInput(db, { ...p, category_id: categoryId, tags: p.tags || [] }, null);
            } catch (e) {
              if (e instanceof HttpError && e.status === 400) {
                // Drop only bad province / coords instead of the whole place.
                try {
                  input = validatePlaceInput(
                    db,
                    { ...p, category_id: categoryId, tags: [], province_code: null, lat: null, lng: null },
                    null
                  );
                } catch {
                  continue;
                }
              } else throw e;
            }
            const key = placeKey(input);
            if (existingKeys.has(key)) continue;
            existingKeys.add(key);
            const iso = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : undefined);
            const id = savePlace(db, null, input, { created_at: iso(p.created_at), updated_at: iso(p.updated_at) });
            counts.places++;
            const now = new Date().toISOString();
            (photoPlan.get(i) || []).forEach((ph, order) => {
              insPhoto.run(id, ph.file, ph.thumb_file, ph.width, ph.height, order, now);
              counts.photos++;
            });
          }
          cleanupOrphanTags(db);
        })();

        // Remove unused files: replaced originals, and zip files for skipped duplicates.
        const inUse = new Set(db.prepare('SELECT file, thumb_file FROM photos').all().flatMap((r) => [r.file, r.thumb_file]));
        removeFiles(uploadsDir, [...oldFiles, ...written].filter((f) => !inUse.has(f)));

        res.json({ ok: true, ...counts });
      } catch (e) {
        removeFiles(uploadsDir, written);
        next(e);
      } finally {
        if (tmpPath) fs.rmSync(tmpPath, { force: true });
      }
    });
  });

  return router;
};
