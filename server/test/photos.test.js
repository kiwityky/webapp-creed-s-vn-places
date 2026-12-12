'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { makeApp, loggedInAgent, request } = require('./helpers');

const { app, dataDir, cleanup } = makeApp();
let agent;
let place;
let jpeg;
before(async () => {
  agent = await loggedInAgent(app);
  const cats = (await agent.get('/api/categories')).body;
  place = (await agent.post('/api/places').send({ name: 'Ảnh test', category_id: cats[0].id }).expect(201)).body;
  // 3000x2000 JPEG with EXIF orientation 6 (rotate 90°) and GPS-like metadata
  jpeg = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#ff8800' } })
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer();
});
after(cleanup);

test('upload photos: resized, rotated, webp, thumbs; served behind auth', async () => {
  const png = await sharp({ create: { width: 200, height: 100, channels: 4, background: '#00ff00ff' } }).png().toBuffer();
  const res = await agent
    .post(`/api/places/${place.id}/photos`)
    .attach('photos', jpeg, { filename: 'a.jpg', contentType: 'image/jpeg' })
    .attach('photos', png, { filename: 'b.png', contentType: 'image/png' })
    .expect(200);
  assert.equal(res.body.id, place.id);
  assert.equal(res.body.photos.length, 2);
  const [p1, p2] = res.body.photos;
  // Rotated by EXIF: 2000x3000 -> fit 1600 on long edge
  assert.equal(p1.width, 1067);
  assert.equal(p1.height, 1600);
  assert.equal(p2.width, 200); // never enlarged
  assert.match(p1.url, /^\/uploads\/[0-9a-f-]{36}\.webp$/);
  assert.match(p1.thumb_url, /^\/uploads\/[0-9a-f-]{36}_thumb\.webp$/);

  const file = path.join(dataDir, 'uploads', path.basename(p1.url));
  const meta = await sharp(file).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.exif, undefined);
  assert.equal(meta.orientation, undefined);
  const tmeta = await sharp(path.join(dataDir, 'uploads', path.basename(p1.thumb_url))).metadata();
  assert.equal(Math.max(tmeta.width, tmeta.height), 400);

  await request(app).get(p1.url).expect(401);
  const served = await agent.get(p1.url).expect(200);
  assert.match(served.headers['cache-control'], /max-age=31536000/);
  await agent.get('/uploads/does-not-exist.webp').expect(404);

  // Delete one photo -> file removed, place returned
  const del = await agent.delete(`/api/photos/${p1.id}`).expect(200);
  assert.equal(del.body.photos.length, 1);
  assert.ok(!fs.existsSync(file));
  await agent.delete(`/api/photos/${p1.id}`).expect(404);
});

test('upload validation', async () => {
  await agent.post(`/api/places/${place.id}/photos`).expect(400);
  await agent
    .post(`/api/places/${place.id}/photos`)
    .attach('photos', Buffer.from('hello'), { filename: 'a.txt', contentType: 'text/plain' })
    .expect(400);
  await agent
    .post(`/api/places/${place.id}/photos`)
    .attach('photos', Buffer.from('not an image'), { filename: 'a.jpg', contentType: 'image/jpeg' })
    .expect(400);
  await agent
    .post('/api/places/99999/photos')
    .attach('photos', jpeg, { filename: 'a.jpg', contentType: 'image/jpeg' })
    .expect(404);
  let req = agent.post(`/api/places/${place.id}/photos`);
  for (let i = 0; i < 7; i++) req = req.attach('photos', jpeg, { filename: `${i}.jpg`, contentType: 'image/jpeg' });
  const tooMany = await req.expect(400);
  assert.ok(tooMany.body.error);
  const big = Buffer.alloc(15 * 1024 * 1024 + 10, 1);
  const tooBig = await agent
    .post(`/api/places/${place.id}/photos`)
    .attach('photos', big, { filename: 'big.jpg', contentType: 'image/jpeg' })
    .expect(413);
  assert.ok(tooBig.body.error);
});

test('deleting a place removes its photo files', async () => {
  const res = await agent
    .post(`/api/places/${place.id}/photos`)
    .attach('photos', jpeg, { filename: 'a.jpg', contentType: 'image/jpeg' })
    .expect(200);
  const files = res.body.photos.flatMap((p) => [p.url, p.thumb_url]).map((u) => path.join(dataDir, 'uploads', path.basename(u)));
  assert.ok(files.every((f) => fs.existsSync(f)));
  await agent.delete(`/api/places/${place.id}`).expect(200);
  assert.ok(files.every((f) => !fs.existsSync(f)));
});
