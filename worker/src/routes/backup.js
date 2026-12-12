import { Hono } from 'hono';
import { Zip, ZipDeflate, ZipPassThrough, unzipSync, strToU8, strFromU8 } from 'fflate';
import { HttpError, readForm, isFile } from '../lib/http.js';
import { foldText, nocase } from '../lib/text.js';
import { hydratePlaces, validatePlaceInput, buildSearchText, nowIso, CLEANUP_ORPHAN_TAGS } from '../lib/places.js';
import { isSafeFileName, sniffType, contentTypeForKey, extOf, removeObjects } from '../lib/images.js';

// Workers reject request bodies above 100MB (Free/Pro), so that is the practical import limit.
const MAX_IMPORT_SIZE = 100 * 1024 * 1024;
// Keep each JSON parameter well under D1's per-value size limit.
const JSON_CHUNK_BYTES = 512 * 1024;

async function buildExport(db) {
  const [catRes, placeRes, photoRes] = await db.batch([
    db.prepare('SELECT id, name, icon, color, sort_order FROM categories ORDER BY sort_order, id'),
    db.prepare('SELECT * FROM places ORDER BY id'),
    db.prepare('SELECT * FROM photos ORDER BY place_id, sort_order, id'),
  ]);
  const places = await hydratePlaces(db, placeRes.results);
  // Include raw file names so a zip backup can be restored.
  const raw = new Map(photoRes.results.map((p) => [p.id, p]));
  for (const p of places) {
    p.photos = p.photos.map((ph) => ({ ...ph, file: raw.get(ph.id).file, thumb_file: raw.get(ph.id).thumb_file }));
  }
  return { version: 1, exported_at: nowIso(), categories: catRes.results, places };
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

function extname(name) {
  const m = /(\.[A-Za-z0-9]+)$/.exec(name);
  return m ? m[1] : '';
}

// Stream a zip: data.json (deflated) + uploads/* (stored; images are already compressed).
function zipResponse(c, data) {
  const bucket = c.env.PHOTOS;
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  let pending = Promise.resolve();
  let failed = null;
  const zip = new Zip((err, chunk, final) => {
    if (err) {
      failed = err;
      return;
    }
    pending = pending.then(() => writer.write(chunk));
    if (final) pending = pending.then(() => writer.close());
  });

  const run = async () => {
    const json = new ZipDeflate('data.json', { level: 6 });
    zip.add(json);
    json.push(strToU8(JSON.stringify(data, null, 2)), true);
    const seen = new Set();
    for (const p of data.places) {
      for (const ph of p.photos) {
        for (const f of [ph.file, ph.thumb_file]) {
          if (seen.has(f) || !isSafeFileName(f)) continue;
          seen.add(f);
          const obj = await bucket.get(f);
          if (!obj) continue;
          const entry = new ZipPassThrough(`uploads/${f}`);
          zip.add(entry);
          const reader = obj.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            entry.push(value instanceof Uint8Array ? value : new Uint8Array(value));
            await pending; // backpressure: wait until the consumer took the bytes
            if (failed) throw failed;
          }
          entry.push(new Uint8Array(0), true);
        }
      }
    }
    zip.end();
    await pending;
  };
  const task = run().catch(async (err) => {
    console.error('zip export failed', err);
    await writer.abort(err).catch(() => {});
  });
  try {
    c.executionCtx.waitUntil(task);
  } catch {
    /* no execution context (unit call) */
  }

  return new Response(readable, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="vn-places-${stamp()}.zip"`,
      'Cache-Control': 'no-store',
    },
  });
}

async function nextIdBase(db, table) {
  const row = await db.prepare(`SELECT COALESCE(MAX(id), 0) AS mx FROM ${table}`).first();
  let base = row.mx;
  try {
    const seq = await db.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').bind(table).first();
    if (seq && seq.seq > base) base = seq.seq;
  } catch {
    /* sqlite_sequence not readable: MAX(id) is enough */
  }
  return base;
}

// Split rows into JSON arrays of bounded size.
function chunkJson(rows) {
  const chunks = [];
  let cur = [];
  let size = 2;
  for (const row of rows) {
    const s = JSON.stringify(row);
    if (cur.length && size + s.length + 1 > JSON_CHUNK_BYTES) {
      chunks.push(`[${cur.join(',')}]`);
      cur = [];
      size = 2;
    }
    cur.push(s);
    size += s.length + 1;
  }
  if (cur.length) chunks.push(`[${cur.join(',')}]`);
  return chunks;
}

function parseBackup(buf) {
  let zip = null;
  let jsonText;
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b) {
    const names = new Set();
    let files;
    try {
      files = unzipSync(buf, {
        filter: (f) => {
          names.add(f.name);
          return f.name === 'data.json';
        },
      });
    } catch {
      throw new HttpError(400, 'File zip bị hỏng');
    }
    if (!files['data.json']) throw new HttpError(400, 'File zip không có data.json');
    jsonText = strFromU8(files['data.json']);
    zip = {
      has: (name) => names.has(name),
      get: (name) => {
        if (!names.has(name)) return null;
        return unzipSync(buf, { filter: (f) => f.name === name })[name] || null;
      },
    };
  } else {
    jsonText = new TextDecoder().decode(buf).replace(/^﻿/, '');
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
  return { zip, data };
}

async function importBackup(c, mode, buf) {
  const db = c.env.DB;
  const bucket = c.env.PHOTOS;
  const { zip, data } = parseBackup(buf);
  const counts = { categories: 0, places: 0, photos: 0 };

  // ---- Plan everything in JS, then write with one atomic db.batch(). ----
  const [catRes, photoRes, placeRes] = await db.batch([
    db.prepare('SELECT id, name, sort_order FROM categories'),
    db.prepare('SELECT file, thumb_file FROM photos'),
    db.prepare('SELECT name, lat, lng, address FROM places'),
  ]);
  const existingFiles = photoRes.results.flatMap((r) => [r.file, r.thumb_file]);

  const catByName = new Map(); // nocase(name) -> id
  let nextOrder = 0;
  if (mode === 'merge') {
    for (const row of catRes.results) catByName.set(nocase(row.name), row.id);
    nextOrder = catRes.results.reduce((m, r) => Math.max(m, r.sort_order + 1), 0);
  }
  let catId = await nextIdBase(db, 'categories');
  const newCats = [];
  const addCat = (name, icon, color) => {
    const id = ++catId;
    newCats.push({ id, name, icon, color, sort_order: nextOrder++ });
    catByName.set(nocase(name), id);
    counts.categories++;
    return id;
  };

  // Categories: match by name (case-insensitive like SQLite NOCASE), otherwise create.
  const catMap = new Map();
  const sortedCats = [...data.categories].sort((a, b) => ((a && a.sort_order) ?? 0) - ((b && b.sort_order) ?? 0));
  for (const cat of sortedCats) {
    if (!cat || typeof cat.name !== 'string' || !cat.name.trim()) continue;
    const name = cat.name.trim().slice(0, 50);
    let id = catByName.get(nocase(name));
    if (!id) {
      const icon = typeof cat.icon === 'string' && cat.icon ? cat.icon.slice(0, 16) : '📍';
      const color = typeof cat.color === 'string' && /^#[0-9a-f]{6}$/i.test(cat.color) ? cat.color.toLowerCase() : '#64748b';
      id = addCat(name, icon, color);
    }
    if (cat.id !== undefined) catMap.set(cat.id, id);
  }
  let fallbackCat = null;
  const getFallback = () => {
    if (fallbackCat) return fallbackCat;
    fallbackCat = catByName.get(nocase('Khác')) || addCat('Khác', '📍', '#64748b');
    return fallbackCat;
  };

  const existingKeys = new Set(mode === 'merge' ? placeRes.results.map(placeKey) : []);
  const referenced = new Set(mode === 'merge' ? existingFiles : []);
  const anyCategory = () => true; // ids come from the plan above
  const iso = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : undefined);

  let placeId = await nextIdBase(db, 'places');
  const newPlaces = [];
  const newPlaceTags = [];
  const allTags = new Set();
  const photoJobs = []; // { place_id, order, src, srcThumb, width, height }
  for (const p of data.places) {
    if (!p || typeof p !== 'object') continue;
    let categoryId = catMap.get(p.category_id);
    if (!categoryId && p.category && typeof p.category.name === 'string') {
      categoryId = catByName.get(nocase(p.category.name.trim()));
    }
    if (!categoryId) categoryId = getFallback();
    let input;
    try {
      input = validatePlaceInput({ ...p, category_id: categoryId, tags: p.tags || [] }, null, anyCategory);
    } catch (e) {
      if (!(e instanceof HttpError && e.status === 400)) throw e;
      // Drop only bad province / coords instead of the whole place.
      try {
        input = validatePlaceInput(
          { ...p, category_id: categoryId, tags: [], province_code: null, lat: null, lng: null },
          null,
          anyCategory
        );
      } catch {
        continue;
      }
    }
    const key = placeKey(input);
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    const id = ++placeId;
    const now = nowIso();
    newPlaces.push({
      id,
      name: input.name,
      category_id: input.category_id,
      address: input.address,
      province_code: input.province_code,
      lat: input.lat,
      lng: input.lng,
      phone: input.phone,
      website: input.website,
      opening_hours: input.opening_hours,
      notes: input.notes,
      search_text: buildSearchText(input, input.tags),
      created_at: iso(p.created_at) || now,
      updated_at: iso(p.updated_at) || now,
    });
    counts.places++;
    for (const t of input.tags) {
      allTags.add(t);
      newPlaceTags.push([id, t]);
    }
    let order = 0;
    for (const ph of Array.isArray(p.photos) ? p.photos : []) {
      if (!ph || typeof ph !== 'object') continue;
      const src = basenameOf(ph, 'file', 'url');
      if (!src) continue;
      photoJobs.push({
        place_id: id,
        order: order++,
        src,
        srcThumb: basenameOf(ph, 'thumb_file', 'thumb_url'),
        width: Number(ph.width) || null,
        height: Number(ph.height) || null,
      });
    }
  }

  // ---- Photo files: copy from zip into R2, or (JSON-only) reuse objects already in R2. ----
  const written = [];
  const newPhotos = [];
  try {
    const orders = new Map();
    for (const job of photoJobs) {
      let file;
      let thumb;
      if (zip) {
        const content = zip.get(`uploads/${job.src}`);
        if (!content) continue;
        const type = sniffType(content) || contentTypeForKey(job.src);
        file = `${crypto.randomUUID()}${extname(job.src) || '.' + extOf(type)}`;
        await bucket.put(file, content, { httpMetadata: { contentType: type } });
        written.push(file);
        const tcontent = job.srcThumb && job.srcThumb !== job.src ? zip.get(`uploads/${job.srcThumb}`) : null;
        if (tcontent) {
          const ttype = sniffType(tcontent) || contentTypeForKey(job.srcThumb);
          thumb = `${crypto.randomUUID()}_thumb${extname(job.srcThumb) || '.' + extOf(ttype)}`;
          await bucket.put(thumb, tcontent, { httpMetadata: { contentType: ttype } });
          written.push(thumb);
        } else {
          thumb = file; // no thumbnail in the backup: use the full image
        }
      } else {
        const t = job.srcThumb || job.src;
        if (referenced.has(job.src) || referenced.has(t)) continue;
        if (!(await bucket.head(job.src))) continue;
        file = job.src;
        thumb = t !== job.src && (await bucket.head(t)) ? t : job.src;
        referenced.add(job.src);
        referenced.add(t);
      }
      const order = orders.get(job.place_id) || 0;
      orders.set(job.place_id, order + 1);
      newPhotos.push({ place_id: job.place_id, file, thumb_file: thumb, width: job.width, height: job.height, sort_order: order });
      counts.photos++;
    }

    const stmts = [];
    if (mode === 'replace') {
      stmts.push(
        db.prepare('DELETE FROM photos'),
        db.prepare('DELETE FROM place_tags'),
        db.prepare('DELETE FROM places'),
        db.prepare('DELETE FROM tags'),
        db.prepare('DELETE FROM categories')
      );
    }
    for (const chunk of chunkJson(newCats)) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO categories (id, name, icon, color, sort_order)
             SELECT json_extract(value, '$.id'), json_extract(value, '$.name'), json_extract(value, '$.icon'),
                    json_extract(value, '$.color'), json_extract(value, '$.sort_order') FROM json_each(?)`
          )
          .bind(chunk)
      );
    }
    for (const chunk of chunkJson(newPlaces)) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO places (id, name, category_id, address, province_code, lat, lng, phone, website,
               opening_hours, notes, search_text, created_at, updated_at)
             SELECT json_extract(value, '$.id'), json_extract(value, '$.name'), json_extract(value, '$.category_id'),
                    json_extract(value, '$.address'), json_extract(value, '$.province_code'),
                    json_extract(value, '$.lat'), json_extract(value, '$.lng'), json_extract(value, '$.phone'),
                    json_extract(value, '$.website'), json_extract(value, '$.opening_hours'),
                    json_extract(value, '$.notes'), json_extract(value, '$.search_text'),
                    json_extract(value, '$.created_at'), json_extract(value, '$.updated_at')
             FROM json_each(?)`
          )
          .bind(chunk)
      );
    }
    for (const chunk of chunkJson([...allTags])) {
      stmts.push(db.prepare('INSERT OR IGNORE INTO tags (name) SELECT value FROM json_each(?)').bind(chunk));
    }
    for (const chunk of chunkJson(newPlaceTags)) {
      stmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO place_tags (place_id, tag_id)
             SELECT json_extract(j.value, '$[0]'), t.id FROM json_each(?) j
             JOIN tags t ON t.name = json_extract(j.value, '$[1]') COLLATE NOCASE`
          )
          .bind(chunk)
      );
    }
    const now = nowIso();
    for (const chunk of chunkJson(newPhotos)) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO photos (place_id, file, thumb_file, width, height, sort_order, created_at)
             SELECT json_extract(value, '$.place_id'), json_extract(value, '$.file'), json_extract(value, '$.thumb_file'),
                    json_extract(value, '$.width'), json_extract(value, '$.height'), json_extract(value, '$.sort_order'), ?
             FROM json_each(?)`
          )
          .bind(now, chunk)
      );
    }
    stmts.push(db.prepare(CLEANUP_ORPHAN_TAGS));
    await db.batch(stmts);
  } catch (e) {
    await removeObjects(bucket, written);
    throw e;
  }

  // Remove objects no longer referenced (replaced originals).
  if (mode === 'replace' && existingFiles.length) {
    const { results } = await db.prepare('SELECT file, thumb_file FROM photos').all();
    const inUse = new Set(results.flatMap((r) => [r.file, r.thumb_file]));
    await removeObjects(bucket, existingFiles.filter((f) => !inUse.has(f)));
  }
  return counts;
}

export function backupRoutes() {
  const r = new Hono();

  r.get('/export', async (c) => {
    const data = await buildExport(c.env.DB);
    const withPhotos = ['1', 'true', 'yes'].includes(String(c.req.query('include_photos') || ''));
    if (withPhotos) return zipResponse(c, data);
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="vn-places-${stamp()}.json"`,
      },
    });
  });

  r.post('/import', async (c) => {
    const form = await readForm(c, MAX_IMPORT_SIZE);
    const rawMode = c.req.query('mode');
    const mode = rawMode === undefined || rawMode === '' ? 'merge' : String(rawMode);
    if (!['merge', 'replace'].includes(mode)) throw new HttpError(400, 'mode phải là merge hoặc replace');
    let file = null;
    if (form) {
      for (const [key, value] of form.entries()) {
        if (!isFile(value)) continue;
        if (key !== 'file' || file) throw new HttpError(400, 'Trường file không đúng hoặc quá nhiều file');
        file = value;
      }
    }
    if (!file) throw new HttpError(400, 'Chưa chọn file sao lưu');
    if (file.size > MAX_IMPORT_SIZE) throw new HttpError(413, 'File sao lưu quá lớn (tối đa 100MB)');
    const buf = new Uint8Array(await file.arrayBuffer());
    const counts = await importBackup(c, mode, buf);
    return c.json({ ok: true, ...counts });
  });

  return r;
}
