import { describe, it, expect, beforeAll } from 'vitest';
import { loggedIn } from './helpers.js';
import { removeDiacritics, foldText } from '../src/lib/text.js';

let a;
let cats;
beforeAll(async () => {
  a = await loggedIn();
  cats = Object.fromEntries((await a.get('/api/categories')).body.map((c) => [c.name, c.id]));
});

const ids = async (qs) => {
  const r = await a.get(`/api/places?${qs}`);
  expect(r.status).toBe(200);
  return r.body.items.map((p) => p.id).sort((x, y) => x - y);
};

describe('places', () => {
  it('removeDiacritics handles Vietnamese incl. đ', () => {
    expect(removeDiacritics('Phở Đường Hùng')).toBe('Pho Duong Hung');
    expect(foldText('  Cà  PHÊ đá ')).toBe('ca phe da');
  });

  it('CRUD', async () => {
    expect((await a.post('/api/places', { json: { name: '', category_id: cats['Ăn uống'] } })).status).toBe(400);
    expect((await a.post('/api/places', { json: { name: 'A' } })).status).toBe(400);
    expect((await a.post('/api/places', { json: { name: 'A', category_id: 999 } })).status).toBe(400);
    expect((await a.post('/api/places', { json: { name: 'A', category_id: cats['Khác'], province_code: 'XX' } })).status).toBe(400);
    expect((await a.post('/api/places', { json: { name: 'A', category_id: cats['Khác'], lat: 10 } })).status).toBe(400);

    const res = await a.post('/api/places', {
      json: {
        name: 'Phở Bát Đàn',
        category_id: cats['Ăn uống'],
        address: '49 Bát Đàn, Hoàn Kiếm',
        province_code: 'HN',
        lat: 21.0335,
        lng: 105.8466,
        phone: '024 3828 3008',
        website: 'https://facebook.com/phobatdan',
        opening_hours: '6:00-10:00',
        notes: 'Xếp hàng',
        tags: ['ngon', 'Sáng', 'ngon', ' '],
      },
    });
    expect(res.status).toBe(201);
    const p = res.body;
    expect(p.name).toBe('Phở Bát Đàn');
    expect(p.category).toEqual({ id: cats['Ăn uống'], name: 'Ăn uống', icon: '🍜', color: p.category.color });
    expect(p.tags).toEqual(['ngon', 'Sáng']);
    expect(p.photos).toEqual([]);
    expect(Number.isNaN(Date.parse(p.created_at))).toBe(false);
    expect(p.province_code).toBe('HN');
    expect(p.lat).toBe(21.0335);
    expect(p.search_text).toBeUndefined();
    expect(Object.keys(p).sort()).toEqual(
      ['address', 'category', 'category_id', 'created_at', 'id', 'lat', 'lng', 'name', 'notes', 'opening_hours',
        'phone', 'photos', 'province_code', 'tags', 'updated_at', 'website'].sort()
    );

    const got = await a.get(`/api/places/${p.id}`);
    expect(got.status).toBe(200);
    expect(got.body).toEqual(p);

    const upd = await a.put(`/api/places/${p.id}`, { json: { notes: 'Đông khách', tags: ['ngon'] } });
    expect(upd.status).toBe(200);
    expect(upd.body.notes).toBe('Đông khách');
    expect(upd.body.address).toBe('49 Bát Đàn, Hoàn Kiếm');
    expect(upd.body.tags).toEqual(['ngon']);

    expect((await a.get('/api/tags')).body).toEqual([{ name: 'ngon', count: 1 }]);

    // Partial update without tags keeps tags and search text
    const upd2 = await a.put(`/api/places/${p.id}`, { json: { address: '' } });
    expect(upd2.body.address).toBe(null);
    expect(upd2.body.tags).toEqual(['ngon']);
    expect(await ids('q=ngon')).toEqual([p.id]);

    const cleared = await a.put(`/api/places/${p.id}`, { json: { lat: null, lng: null } });
    expect(cleared.body.lat).toBe(null);

    expect((await a.get('/api/places/99999')).status).toBe(404);
    expect((await a.put('/api/places/99999', { json: { name: 'x' } })).status).toBe(404);
    expect(await a.delete(`/api/places/${p.id}`)).toMatchObject({ status: 200, body: { ok: true } });
    expect((await a.get(`/api/places/${p.id}`)).status).toBe(404);
    expect((await a.get('/api/tags')).body).toEqual([]);
  });

  it('unaccented search ("pho" matches "Phở"), filters, sort, paging', async () => {
    const mk = async (b) => {
      const r = await a.post('/api/places', { json: b });
      expect(r.status).toBe(201);
      return r.body;
    };
    const p1 = await mk({ name: 'Phở Thìn', category_id: cats['Ăn uống'], province_code: 'HN', tags: ['bò'], phone: '0912 345 678' });
    const p2 = await mk({ name: 'Cà phê Giảng', category_id: cats['Cà phê'], province_code: 'HN', notes: 'Cà phê trứng', tags: ['đặc sản'] });
    const p3 = await mk({ name: 'Sửa điện thoại Minh', category_id: cats['Sửa chữa'], province_code: 'HCM', address: 'Đường Lê Lợi' });

    expect(await ids('q=pho')).toEqual([p1.id]);
    expect(await ids('q=PHỞ')).toEqual([p1.id]);
    expect(await ids('q=ca%20phe%20trung')).toEqual([p2.id]);
    expect(await ids('q=dac%20san')).toEqual([p2.id]); // tag, with đ
    expect(await ids('q=duong%20le%20loi')).toEqual([p3.id]);
    expect(await ids('q=0912345678')).toEqual([p1.id]);
    expect(await ids('q=100%25')).toEqual([]);
    expect(await ids('q=_')).toEqual([]);
    expect(await ids(`category_id=${cats['Cà phê']}`)).toEqual([p2.id]);
    expect(await ids(`category_id=${cats['Cà phê']},${cats['Sửa chữa']}`)).toEqual([p2.id, p3.id]);
    expect(await ids('province_code=HN')).toEqual([p1.id, p2.id]);
    expect(await ids('tag=bò')).toEqual([p1.id]);
    expect(await ids('tag=%23bò')).toEqual([p1.id]);

    const byName = (await a.get('/api/places?sort=name')).body;
    expect(byName.total).toBe(3);
    expect(byName.items.map((p) => p.name)).toEqual(['Cà phê Giảng', 'Phở Thìn', 'Sửa điện thoại Minh']);

    const page = (await a.get('/api/places?sort=name&limit=1&offset=1')).body;
    expect(page.total).toBe(3);
    expect(page.items.map((p) => p.name)).toEqual(['Phở Thìn']);

    const updated = (await a.get('/api/places?limit=2')).body;
    expect(updated.total).toBe(3);
    expect(updated.items.map((p) => p.id)).toEqual([p3.id, p2.id]);

    expect((await a.get('/api/places?sort=bogus')).status).toBe(400);
    expect((await a.get('/api/places?near=abc')).status).toBe(400);
    expect((await a.get('/api/places?limit=-1')).status).toBe(400);
    expect((await a.get('/api/places?category_id=x')).status).toBe(400);

    for (const p of [p1, p2, p3]) await a.delete(`/api/places/${p.id}`);
  });

  it('near filter returns distance_km and sorts by distance', async () => {
    const mk = async (name, lat, lng) =>
      (await a.post('/api/places', { json: { name, category_id: cats['Du lịch'], lat, lng } })).body;
    const hoanKiem = await mk('Hồ Gươm', 21.0288, 105.8525);
    const westLake = await mk('Hồ Tây', 21.0583, 105.8194); // ~4.8 km
    await mk('Vịnh Hạ Long', 20.9101, 107.1839); // ~140 km
    await a.post('/api/places', { json: { name: 'Không toạ độ', category_id: cats['Du lịch'] } });

    const res = (await a.get('/api/places?near=21.0285,105.8542')).body;
    expect(res.items.map((p) => p.id)).toEqual([hoanKiem.id, westLake.id]);
    expect(res.total).toBe(2);
    expect(res.items[0].distance_km).toBeLessThan(0.3);
    expect(res.items[1].distance_km).toBeGreaterThan(3);
    expect(res.items[1].distance_km).toBeLessThan(7);

    const wide = (await a.get('/api/places?near=21.0285,105.8542&radius_km=200')).body;
    expect(wide.total).toBe(3);
    expect(wide.items[2].name).toBe('Vịnh Hạ Long');

    const byName = (await a.get('/api/places?near=21.0285,105.8542&radius_km=200&sort=name')).body;
    expect(byName.items.map((p) => p.name)).toEqual(['Hồ Gươm', 'Hồ Tây', 'Vịnh Hạ Long']);
    expect('distance_km' in byName.items[0]).toBe(true);

    const paged = (await a.get('/api/places?near=21.0285,105.8542&radius_km=200&limit=1&offset=1')).body;
    expect(paged.total).toBe(3);
    expect(paged.items.map((p) => p.name)).toEqual(['Hồ Tây']);

    // Radius just below / above the real distance (bbox prefilter must not cut it off)
    const d = res.items[1].distance_km;
    expect((await a.get(`/api/places?near=21.0285,105.8542&radius_km=${d - 0.01}`)).body.total).toBe(1);
    expect((await a.get(`/api/places?near=21.0285,105.8542&radius_km=${d + 0.01}`)).body.total).toBe(2);
    expect((await a.get('/api/places?near=21.0285,105.8542&radius_km=0')).status).toBe(400);

    const plain = (await a.get('/api/places')).body;
    expect('distance_km' in plain.items[0]).toBe(false);
  });

  it('provinces endpoint', async () => {
    const res = await a.get('/api/provinces');
    expect(res.status).toBe(200);
    expect(res.body.length).toBe(34);
    expect(Object.keys(res.body[0]).sort()).toEqual(['code', 'lat', 'lng', 'name', 'type']);
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=3600');
  });

  it('unknown api route returns JSON 404; bad JSON returns 400', async () => {
    const r = await a.get('/api/nope');
    expect(r.status).toBe(404);
    expect(r.body.error).toBeTruthy();
    const bad = await a.post('/api/places', { raw: '{bad', headers: { 'Content-Type': 'application/json' } });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBeTruthy();
    const big = await a.post('/api/places', {
      raw: JSON.stringify({ name: 'x'.repeat(3 * 1024 * 1024) }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect(big.status).toBe(413);
  });
});
