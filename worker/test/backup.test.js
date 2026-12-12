import { describe, it, expect, beforeAll } from 'vitest';
import { env } from 'cloudflare:test';
import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';
import { loggedIn, jpegBytes, file } from './helpers.js';

// One D1/R2 per test file, so "source" and "destination" instances are simulated by
// exporting, then wiping/merging into the same database.
let a;
let img;
beforeAll(async () => {
  a = await loggedIn();
  const cat = (await a.post('/api/categories', { json: { name: 'Bánh mì', icon: '🥖', color: '#123456' } })).body;
  const p1 = (await a.post('/api/places', {
    json: { name: 'Bánh mì Phượng', category_id: cat.id, province_code: 'DN', lat: 15.877, lng: 108.326, tags: ['hội an'] },
  })).body;
  await a.post('/api/places', { json: { name: 'Tiệm sửa xe', category_id: (await a.get('/api/categories')).body[1].id } });
  img = jpegBytes(800, 600, 1, 1000);
  const form = new FormData();
  form.append('photos', file(img, 'x.jpg', 'image/jpeg'));
  expect((await a.post(`/api/places/${p1.id}/photos`, { form })).status).toBe(200);
});

const importFile = (bytes, name, qs = '') => {
  const form = new FormData();
  form.append('file', file(bytes, name, name.endsWith('.zip') ? 'application/zip' : 'application/json'));
  return a.post(`/api/import${qs}`, { form });
};

describe('backup', () => {
  let jsonText;
  let zipBytes;

  it('export JSON', async () => {
    const res = await a.get('/api/export');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Disposition')).toMatch(/attachment; filename="?vn-places-\d{4}-\d{2}-\d{2}\.json"?/);
    jsonText = res.text();
    const data = JSON.parse(jsonText);
    expect(data.version).toBe(1);
    expect(data.exported_at).toBeTruthy();
    expect(data.categories.length).toBe(7);
    expect(data.places.length).toBe(2);
    const bm = data.places.find((p) => p.name === 'Bánh mì Phượng');
    expect(bm.tags).toEqual(['hội an']);
    expect(bm.photos.length).toBe(1);
    expect(bm.photos[0].file).toMatch(/\.jpg$/);
  });

  it('export zip contains data.json + uploads/', async () => {
    const res = await a.get('/api/export?include_photos=1');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toMatch(/zip/);
    expect(res.headers.get('Content-Disposition')).toMatch(/vn-places-\d{4}-\d{2}-\d{2}\.zip/);
    zipBytes = res.body;
    const entries = unzipSync(zipBytes);
    expect(Object.keys(entries)).toContain('data.json');
    const uploads = Object.keys(entries).filter((n) => n.startsWith('uploads/'));
    expect(uploads.length).toBe(1); // thumb_file === file -> stored once
    expect(entries[uploads[0]]).toEqual(img);
    expect(JSON.parse(strFromU8(entries['data.json'])).places.length).toBe(2);
  });

  it('import JSON merge into same instance skips duplicates', async () => {
    const r = await importFile(strToU8(jsonText), 'backup.json');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, categories: 0, places: 0, photos: 0 });
  });

  it('import JSON (replace) keeps photos already in R2, tags and categories', async () => {
    const r = await importFile(strToU8(jsonText), 'backup.json', '?mode=replace');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, categories: 7, places: 2, photos: 1 });
    const places = (await a.get('/api/places?sort=name')).body;
    expect(places.total).toBe(2);
    const bm = places.items.find((p) => p.name === 'Bánh mì Phượng');
    expect(bm.category.name).toBe('Bánh mì');
    expect(bm.category.icon).toBe('🥖');
    expect(bm.tags).toEqual(['hội an']);
    expect(bm.photos.length).toBe(1);
    expect((await a.get(bm.photos[0].url)).status).toBe(200);
    expect((await a.get('/api/places?q=hoi%20an')).body.total).toBe(1);
    const cats = (await a.get('/api/categories')).body;
    expect(cats.map((c) => c.name)).toEqual(['Điện tử', 'Sửa chữa', 'Ăn uống', 'Cà phê', 'Du lịch', 'Khác', 'Bánh mì']);
    expect((await env.PHOTOS.list()).objects.length).toBe(1);
  });

  it('import JSON (merge) into an empty instance', async () => {
    // Wipe: replace with an empty backup
    const empty = JSON.stringify({ version: 1, categories: [], places: [] });
    expect((await importFile(strToU8(empty), 'e.json', '?mode=replace')).body).toEqual({ ok: true, categories: 0, places: 0, photos: 0 });
    expect((await a.get('/api/places')).body.total).toBe(0);
    expect((await a.get('/api/categories')).body).toEqual([]);
    expect((await env.PHOTOS.list()).objects.length).toBe(0); // unreferenced objects removed

    const r = await importFile(strToU8('﻿' + jsonText), 'backup.json', '?mode=merge');
    expect(r.body).toEqual({ ok: true, categories: 7, places: 2, photos: 0 }); // no binaries in JSON
  });

  it('import zip (replace) restores photos', async () => {
    const cat = (await a.get('/api/categories')).body[0];
    await a.post('/api/places', { json: { name: 'Sẽ bị xoá', category_id: cat.id } });

    const r = await importFile(zipBytes, 'backup.zip', '?mode=replace');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, places: 2, photos: 1 });

    const list = (await a.get('/api/places')).body;
    expect(list.total).toBe(2);
    expect(list.items.some((p) => p.name === 'Sẽ bị xoá')).toBe(false);
    expect((await a.get('/api/categories')).body.length).toBe(7);
    const bm = list.items.find((p) => p.name === 'Bánh mì Phượng');
    expect(bm.photos.length).toBe(1);
    expect(bm.photos[0].width).toBe(800);
    const photo = await a.get(bm.photos[0].url);
    expect(photo.status).toBe(200);
    expect(photo.body).toEqual(img);
    expect((await a.get(bm.photos[0].thumb_url)).status).toBe(200);
    expect((await env.PHOTOS.list()).objects.length).toBe(1);

    // Merge the same zip again: everything is a duplicate, nothing new in R2
    const again = await importFile(zipBytes, 'backup.zip');
    expect(again.body).toEqual({ ok: true, categories: 0, places: 0, photos: 0 });
    expect((await env.PHOTOS.list()).objects.length).toBe(1);
  });

  it('import validation', async () => {
    expect((await a.post('/api/import')).status).toBe(400);
    expect((await importFile(strToU8('not json'), 'x.json')).status).toBe(400);
    expect((await importFile(strToU8(JSON.stringify({ version: 2, categories: [], places: [] })), 'x.json')).status).toBe(400);
    expect((await importFile(strToU8('{}'), 'x.json', '?mode=wipe')).status).toBe(400);
    expect((await importFile(zipSync({ 'other.txt': strToU8('x') }), 'x.zip')).status).toBe(400);
    expect((await importFile(Uint8Array.from([0x50, 0x4b, 1, 2, 3]), 'x.zip')).status).toBe(400);
  });

  it('import drops bad coords instead of the whole place, falls back to "Khác"', async () => {
    const data = {
      version: 1,
      categories: [],
      places: [
        { name: 'Toạ độ hỏng', category_id: 12345, lat: 999, lng: 1, province_code: 'ZZ', tags: ['x'] },
        { name: '' },
      ],
    };
    const r = await importFile(strToU8(JSON.stringify(data)), 'x.json');
    expect(r.body).toEqual({ ok: true, categories: 0, places: 1, photos: 0 });
    const p = (await a.get('/api/places?q=toa%20do%20hong')).body.items[0];
    expect(p.lat).toBe(null);
    expect(p.province_code).toBe(null);
    expect(p.category.name).toBe('Khác');
  });
});
