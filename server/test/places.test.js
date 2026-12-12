'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { makeApp, loggedInAgent } = require('./helpers');
const { removeDiacritics, foldText } = require('../src/lib/text');

const { app, cleanup } = makeApp();
let agent;
let cats;
before(async () => {
  agent = await loggedInAgent(app);
  cats = Object.fromEntries((await agent.get('/api/categories')).body.map((c) => [c.name, c.id]));
});
after(cleanup);

test('removeDiacritics handles Vietnamese incl. đ', () => {
  assert.equal(removeDiacritics('Phở Đường Hùng'), 'Pho Duong Hung');
  assert.equal(foldText('  Cà  PHÊ đá '), 'ca phe da');
});

test('places CRUD', async () => {
  await agent.post('/api/places').send({ name: '' , category_id: cats['Ăn uống'] }).expect(400);
  await agent.post('/api/places').send({ name: 'A' }).expect(400);
  await agent.post('/api/places').send({ name: 'A', category_id: 999 }).expect(400);
  await agent.post('/api/places').send({ name: 'A', category_id: cats['Khác'], province_code: 'XX' }).expect(400);
  await agent.post('/api/places').send({ name: 'A', category_id: cats['Khác'], lat: 10 }).expect(400);

  const res = await agent
    .post('/api/places')
    .send({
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
    })
    .expect(201);
  const p = res.body;
  assert.equal(p.name, 'Phở Bát Đàn');
  assert.deepEqual(p.category, { id: cats['Ăn uống'], name: 'Ăn uống', icon: '🍜', color: p.category.color });
  assert.deepEqual(p.tags, ['ngon', 'Sáng']);
  assert.deepEqual(p.photos, []);
  assert.ok(!Number.isNaN(Date.parse(p.created_at)));
  assert.equal(p.province_code, 'HN');
  assert.equal(p.search_text, undefined);

  const got = await agent.get(`/api/places/${p.id}`).expect(200);
  assert.deepEqual(got.body, p);

  const upd = await agent.put(`/api/places/${p.id}`).send({ notes: 'Đông khách', tags: ['ngon'] }).expect(200);
  assert.equal(upd.body.notes, 'Đông khách');
  assert.equal(upd.body.address, '49 Bát Đàn, Hoàn Kiếm');
  assert.deepEqual(upd.body.tags, ['ngon']);

  const tags = (await agent.get('/api/tags').expect(200)).body;
  assert.deepEqual(tags, [{ name: 'ngon', count: 1 }]);

  const cleared = await agent.put(`/api/places/${p.id}`).send({ lat: null, lng: null }).expect(200);
  assert.equal(cleared.body.lat, null);

  await agent.get('/api/places/99999').expect(404);
  await agent.put('/api/places/99999').send({ name: 'x' }).expect(404);
  await agent.delete(`/api/places/${p.id}`).expect(200, { ok: true });
  await agent.get(`/api/places/${p.id}`).expect(404);
  assert.deepEqual((await agent.get('/api/tags')).body, []);
});

test('unaccented search, filters, sort, paging', async () => {
  const mk = (b) => agent.post('/api/places').send(b).expect(201).then((r) => r.body);
  const a = await mk({ name: 'Phở Thìn', category_id: cats['Ăn uống'], province_code: 'HN', tags: ['bò'], phone: '0912 345 678' });
  const b = await mk({ name: 'Cà phê Giảng', category_id: cats['Cà phê'], province_code: 'HN', notes: 'Cà phê trứng', tags: ['đặc sản'] });
  const c = await mk({ name: 'Sửa điện thoại Minh', category_id: cats['Sửa chữa'], province_code: 'HCM', address: 'Đường Lê Lợi' });

  const ids = async (qs) => (await agent.get(`/api/places?${qs}`).expect(200)).body.items.map((p) => p.id).sort();

  assert.deepEqual(await ids('q=pho'), [a.id]);
  assert.deepEqual(await ids('q=PHỞ'), [a.id]);
  assert.deepEqual(await ids('q=ca%20phe%20trung'), [b.id]);
  assert.deepEqual(await ids('q=dac%20san'), [b.id]); // tag, with đ
  assert.deepEqual(await ids('q=duong%20le%20loi'), [c.id]);
  assert.deepEqual(await ids('q=0912345678'), [a.id]);
  assert.deepEqual(await ids('q=100%25'), []);
  assert.deepEqual(await ids(`category_id=${cats['Cà phê']}`), [b.id]);
  assert.deepEqual(await ids('province_code=HN'), [a.id, b.id].sort());
  assert.deepEqual(await ids('tag=bò'), [a.id]);

  const byName = (await agent.get('/api/places?sort=name')).body;
  assert.equal(byName.total, 3);
  assert.deepEqual(byName.items.map((p) => p.name), ['Cà phê Giảng', 'Phở Thìn', 'Sửa điện thoại Minh']);

  const page = (await agent.get('/api/places?sort=name&limit=1&offset=1')).body;
  assert.equal(page.total, 3);
  assert.deepEqual(page.items.map((p) => p.name), ['Phở Thìn']);

  await agent.get('/api/places?sort=bogus').expect(400);
  await agent.get('/api/places?near=abc').expect(400);
});

test('near filter returns distance_km and sorts by distance', async () => {
  const mk = (name, lat, lng) =>
    agent.post('/api/places').send({ name, category_id: cats['Du lịch'], lat, lng }).expect(201).then((r) => r.body);
  const hoanKiem = await mk('Hồ Gươm', 21.0288, 105.8525);
  const westLake = await mk('Hồ Tây', 21.0583, 105.8194); // ~4.8 km
  await mk('Vịnh Hạ Long', 20.9101, 107.1839); // ~140 km

  const res = (await agent.get('/api/places?near=21.0285,105.8542').expect(200)).body;
  assert.deepEqual(res.items.map((p) => p.id), [hoanKiem.id, westLake.id]);
  assert.equal(res.total, 2);
  assert.ok(res.items[0].distance_km < 0.3);
  assert.ok(res.items[1].distance_km > 3 && res.items[1].distance_km < 7);

  const wide = (await agent.get('/api/places?near=21.0285,105.8542&radius_km=200')).body;
  assert.equal(wide.total, 3);
  assert.equal(wide.items[2].name, 'Vịnh Hạ Long');

  const byName = (await agent.get('/api/places?near=21.0285,105.8542&radius_km=200&sort=name')).body;
  assert.deepEqual(byName.items.map((p) => p.name), ['Hồ Gươm', 'Hồ Tây', 'Vịnh Hạ Long']);
  assert.ok('distance_km' in byName.items[0]);

  const plain = (await agent.get('/api/places')).body;
  assert.ok(!('distance_km' in plain.items[0]));
});

test('provinces endpoint', async () => {
  const res = await agent.get('/api/provinces').expect(200);
  assert.equal(res.body.length, 34);
  assert.deepEqual(Object.keys(res.body[0]).sort(), ['code', 'lat', 'lng', 'name', 'type']);
});

test('unknown api route returns JSON 404; bad JSON returns 400', async () => {
  const r = await agent.get('/api/nope').expect(404);
  assert.ok(r.body.error);
  const bad = await agent.post('/api/places').set('Content-Type', 'application/json').send('{bad').expect(400);
  assert.ok(bad.body.error);
});
