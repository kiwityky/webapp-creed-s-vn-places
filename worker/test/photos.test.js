import { describe, it, expect, beforeAll } from 'vitest';
import { env } from 'cloudflare:test';
import { loggedIn, Client, jpegBytes, pngBytes, file } from './helpers.js';

let a;
let place;
beforeAll(async () => {
  a = await loggedIn();
  const cats = (await a.get('/api/categories')).body;
  place = (await a.post('/api/places', { json: { name: 'Ảnh test', category_id: cats[0].id } })).body;
});

const keyOf = (url) => url.split('/').pop();
const upload = (placeId, entries) => {
  const form = new FormData();
  for (const [k, v] of entries) form.append(k, v);
  return a.post(`/api/places/${placeId}/photos`, { form });
};

describe('photos', () => {
  it('upload stores originals + optional thumbs in R2; served behind auth with ETag', async () => {
    const jpeg = jpegBytes(3000, 2000, 6); // EXIF orientation 6 -> displayed 2000x3000
    const png = pngBytes(200, 100);
    const thumb = pngBytes(40, 20);
    const res = await upload(place.id, [
      ['photos', file(jpeg, 'a.jpg', 'image/jpeg')],
      ['photos', file(png, 'b.png', 'image/png')],
      ['thumbs', file(thumb, 'a_thumb.png', 'image/png')],
    ]);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(place.id);
    expect(res.body.photos.length).toBe(2);
    const [p1, p2] = res.body.photos;
    expect([p1.width, p1.height]).toEqual([2000, 3000]);
    expect([p2.width, p2.height]).toEqual([200, 100]);
    expect(p1.url).toMatch(/^\/uploads\/[0-9a-f-]{36}\.jpg$/);
    expect(p1.thumb_url).toMatch(/^\/uploads\/[0-9a-f-]{36}_thumb\.png$/);
    expect(p2.url).toMatch(/^\/uploads\/[0-9a-f-]{36}\.png$/);
    expect(p2.thumb_url).toBe(p2.url); // no thumb sent -> same file

    const stored = await env.PHOTOS.get(keyOf(p1.url));
    expect(stored.httpMetadata.contentType).toBe('image/jpeg');
    expect(new Uint8Array(await stored.arrayBuffer())).toEqual(jpeg); // stored as-is
    expect(await env.PHOTOS.head(keyOf(p1.thumb_url))).not.toBe(null);

    expect((await new Client().get(p1.url)).status).toBe(401);
    const served = await a.get(p1.url);
    expect(served.status).toBe(200);
    expect(served.headers.get('Content-Type')).toBe('image/jpeg');
    expect(served.headers.get('Cache-Control')).toMatch(/max-age=31536000/);
    const etag = served.headers.get('ETag');
    expect(etag).toBeTruthy();
    expect(served.body).toEqual(jpeg);
    expect((await a.get(p1.url, { headers: { 'If-None-Match': etag } })).status).toBe(304);
    expect((await a.get('/uploads/does-not-exist.webp')).status).toBe(404);
    expect((await a.get('/uploads/..%2Fsecret')).status).toBe(404);

    // Delete one photo -> objects removed, place returned
    const del = await a.delete(`/api/photos/${p1.id}`);
    expect(del.status).toBe(200);
    expect(del.body.photos.length).toBe(1);
    expect(await env.PHOTOS.head(keyOf(p1.url))).toBe(null);
    expect(await env.PHOTOS.head(keyOf(p1.thumb_url))).toBe(null);
    expect((await a.delete(`/api/photos/${p1.id}`)).status).toBe(404);
  });

  it('client-provided width/height win; sort order continues', async () => {
    const res = await upload(place.id, [
      ['photos', file(jpegBytes(100, 50), 'c.jpg', 'image/jpeg')],
      ['width', '1600'],
      ['height', '800'],
    ]);
    expect(res.status).toBe(200);
    const last = res.body.photos.at(-1);
    expect([last.width, last.height]).toEqual([1600, 800]);
    expect(res.body.photos.length).toBe(2);
  });

  it('upload validation', async () => {
    const jpeg = jpegBytes(10, 10);
    expect((await a.post(`/api/places/${place.id}/photos`)).status).toBe(400);
    expect((await upload(place.id, [['photos', file(new TextEncoder().encode('hello'), 'a.txt', 'text/plain')]])).status).toBe(400);
    expect((await upload(place.id, [['photos', file(new TextEncoder().encode('not an image'), 'a.jpg', 'image/jpeg')]])).status).toBe(400);
    expect((await upload(place.id, [['photos', file(jpeg, 'a.heic', 'image/heic')]])).status).toBe(400);
    expect((await upload(place.id, [['other', file(jpeg, 'a.jpg', 'image/jpeg')]])).status).toBe(400);
    expect((await upload(99999, [['photos', file(jpeg, 'a.jpg', 'image/jpeg')]])).status).toBe(404);
    const seven = Array.from({ length: 7 }, (_, i) => ['photos', file(jpeg, `${i}.jpg`, 'image/jpeg')]);
    const tooMany = await upload(place.id, seven);
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.error).toBeTruthy();
    const big = new Uint8Array(15 * 1024 * 1024 + 10);
    big.set(jpeg.subarray(0, 20));
    const tooBig = await upload(place.id, [['photos', file(big, 'big.jpg', 'image/jpeg')]]);
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.error).toBeTruthy();
    // Nothing from failed uploads was left in R2 / DB
    expect((await a.get(`/api/places/${place.id}`)).body.photos.length).toBe(2);
  });

  it('deleting a place removes its photo objects', async () => {
    const res = await upload(place.id, [
      ['photos', file(jpegBytes(10, 10), 'a.jpg', 'image/jpeg')],
      ['thumbs', file(jpegBytes(5, 5), 'a.jpg', 'image/jpeg')],
    ]);
    const keys = res.body.photos.flatMap((p) => [p.url, p.thumb_url]).map(keyOf);
    for (const k of keys) expect(await env.PHOTOS.head(k)).not.toBe(null);
    expect((await a.delete(`/api/places/${place.id}`)).status).toBe(200);
    for (const k of keys) expect(await env.PHOTOS.head(k)).toBe(null);
    expect((await env.PHOTOS.list()).objects.length).toBe(0);
  });
});
