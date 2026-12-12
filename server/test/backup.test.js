'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const AdmZip = require('adm-zip');
const { makeApp, loggedInAgent } = require('./helpers');

const src = makeApp();
const dst = makeApp();
let a; // agent on source app
let b; // agent on destination app
after(() => {
  src.cleanup();
  dst.cleanup();
});

function binaryParser(res, cb) {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}

before(async () => {
  a = await loggedInAgent(src.app);
  b = await loggedInAgent(dst.app);
  const cat = (await a.post('/api/categories').send({ name: 'Bánh mì', icon: '🥖', color: '#123456' }).expect(201)).body;
  const p1 = (await a
    .post('/api/places')
    .send({ name: 'Bánh mì Phượng', category_id: cat.id, province_code: 'DN', lat: 15.877, lng: 108.326, tags: ['hội an'] })
    .expect(201)).body;
  await a.post('/api/places').send({ name: 'Tiệm sửa xe', category_id: (await a.get('/api/categories')).body[1].id }).expect(201);
  const img = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#3366ff' } }).jpeg().toBuffer();
  await a.post(`/api/places/${p1.id}/photos`).attach('photos', img, { filename: 'x.jpg', contentType: 'image/jpeg' }).expect(200);
});

test('export JSON', async () => {
  const res = await a.get('/api/export').expect(200);
  assert.match(res.headers['content-disposition'], /attachment; filename="?vn-places-\d{4}-\d{2}-\d{2}\.json"?/);
  const data = JSON.parse(res.text);
  assert.equal(data.version, 1);
  assert.ok(data.exported_at);
  assert.equal(data.categories.length, 7);
  assert.equal(data.places.length, 2);
  const bm = data.places.find((p) => p.name === 'Bánh mì Phượng');
  assert.deepEqual(bm.tags, ['hội an']);
  assert.equal(bm.photos.length, 1);
});

test('import JSON (merge) into fresh instance, re-import skips duplicates', async () => {
  const json = (await a.get('/api/export')).text;
  const r1 = await b
    .post('/api/import?mode=merge')
    .attach('file', Buffer.from(json), { filename: 'backup.json', contentType: 'application/json' })
    .expect(200);
  assert.deepEqual(r1.body, { ok: true, categories: 1, places: 2, photos: 0 }); // no binaries in JSON
  const places = (await b.get('/api/places?sort=name')).body;
  assert.equal(places.total, 2);
  const bm = places.items.find((p) => p.name === 'Bánh mì Phượng');
  assert.equal(bm.category.name, 'Bánh mì');
  assert.equal(bm.category.icon, '🥖');
  assert.deepEqual(bm.tags, ['hội an']);
  assert.equal((await b.get('/api/places?q=hoi%20an')).body.total, 1);

  const r2 = await b
    .post('/api/import')
    .attach('file', Buffer.from(json), { filename: 'backup.json', contentType: 'application/json' })
    .expect(200);
  assert.deepEqual(r2.body, { ok: true, categories: 0, places: 0, photos: 0 });
});

test('export zip and import (replace) restores photos', async () => {
  const res = await a.get('/api/export?include_photos=1').buffer(true).parse(binaryParser).expect(200);
  assert.match(res.headers['content-type'], /zip/);
  const zip = new AdmZip(res.body);
  const names = zip.getEntries().map((e) => e.entryName);
  assert.ok(names.includes('data.json'));
  assert.equal(names.filter((n) => n.startsWith('uploads/')).length, 2);

  // Extra place in destination that should disappear on replace
  const cat = (await b.get('/api/categories')).body[0];
  await b.post('/api/places').send({ name: 'Sẽ bị xoá', category_id: cat.id }).expect(201);

  const r = await b
    .post('/api/import?mode=replace')
    .attach('file', res.body, { filename: 'backup.zip', contentType: 'application/zip' })
    .expect(200);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.places, 2);
  assert.equal(r.body.photos, 1);

  const list = (await b.get('/api/places')).body;
  assert.equal(list.total, 2);
  assert.ok(!list.items.some((p) => p.name === 'Sẽ bị xoá'));
  const cats = (await b.get('/api/categories')).body;
  assert.equal(cats.length, 7);
  const bm = list.items.find((p) => p.name === 'Bánh mì Phượng');
  assert.equal(bm.photos.length, 1);
  const photoRes = await b.get(bm.photos[0].url).buffer(true).parse(binaryParser).expect(200);
  assert.equal((await sharp(photoRes.body).metadata()).width, 800);
  await b.get(bm.photos[0].thumb_url).expect(200);

  const files = fs.readdirSync(path.join(dst.dataDir, 'uploads'));
  assert.equal(files.length, 2);
});

test('import validation', async () => {
  await b.post('/api/import').expect(400);
  await b
    .post('/api/import')
    .attach('file', Buffer.from('not json'), { filename: 'x.json', contentType: 'application/json' })
    .expect(400);
  await b
    .post('/api/import')
    .attach('file', Buffer.from(JSON.stringify({ version: 2, categories: [], places: [] })), { filename: 'x.json' })
    .expect(400);
  await b
    .post('/api/import?mode=wipe')
    .attach('file', Buffer.from('{}'), { filename: 'x.json' })
    .expect(400);
  const zip = new AdmZip();
  zip.addFile('other.txt', Buffer.from('x'));
  await b.post('/api/import').attach('file', zip.toBuffer(), { filename: 'x.zip' }).expect(400);
  assert.deepEqual(fs.readdirSync(path.join(dst.dataDir, 'tmp')), []);
});
