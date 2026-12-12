'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { makeApp, loggedInAgent } = require('./helpers');

const { app, cleanup } = makeApp();
let agent;
before(async () => {
  agent = await loggedInAgent(app);
});
after(cleanup);

test('default categories are seeded in order', async () => {
  const res = await agent.get('/api/categories').expect(200);
  assert.deepEqual(
    res.body.map((c) => c.name),
    ['Điện tử', 'Sửa chữa', 'Ăn uống', 'Cà phê', 'Du lịch', 'Khác']
  );
  assert.equal(res.body[2].icon, '🍜');
  assert.equal(res.body[0].place_count, 0);
  assert.match(res.body[0].color, /^#[0-9a-f]{6}$/);
});

test('create, duplicate (case-insensitive), update, reorder', async () => {
  const created = await agent.post('/api/categories').send({ name: 'Sách', icon: '📚', color: '#AABBCC' }).expect(201);
  assert.equal(created.body.name, 'Sách');
  assert.equal(created.body.color, '#aabbcc');
  assert.equal(created.body.place_count, 0);

  await agent.post('/api/categories').send({ name: 'sách' }).expect(409);
  await agent.post('/api/categories').send({ name: '' }).expect(400);
  await agent.post('/api/categories').send({ name: 'X', color: 'red' }).expect(400);

  const upd = await agent.put(`/api/categories/${created.body.id}`).send({ name: 'Sách cũ' }).expect(200);
  assert.equal(upd.body.name, 'Sách cũ');
  assert.equal(upd.body.icon, '📚');
  await agent.put('/api/categories/9999').send({ name: 'z' }).expect(404);
  await agent.put(`/api/categories/${created.body.id}`).send({ name: 'Khác' }).expect(409);

  const all = (await agent.get('/api/categories')).body;
  const ids = all.map((c) => c.id).reverse();
  await agent.put('/api/categories/reorder').send({ ids }).expect(200, { ok: true });
  const after = (await agent.get('/api/categories')).body;
  assert.deepEqual(after.map((c) => c.id), ids);
  await agent.put('/api/categories/reorder').send({ ids: 'x' }).expect(400);
});

test('delete with places requires moveTo', async () => {
  const cats = (await agent.get('/api/categories')).body;
  const src = cats.find((c) => c.name === 'Ăn uống');
  const dst = cats.find((c) => c.name === 'Khác');
  const p = await agent.post('/api/places').send({ name: 'Phở Thìn', category_id: src.id }).expect(201);

  const conflict = await agent.delete(`/api/categories/${src.id}`).expect(409);
  assert.equal(conflict.body.place_count, 1);
  assert.ok(conflict.body.error);

  await agent.delete(`/api/categories/${src.id}?moveTo=${src.id}`).expect(400);
  await agent.delete(`/api/categories/${src.id}?moveTo=99999`).expect(400);
  await agent.delete(`/api/categories/${src.id}?moveTo=${dst.id}`).expect(200, { ok: true });

  const moved = await agent.get(`/api/places/${p.body.id}`).expect(200);
  assert.equal(moved.body.category_id, dst.id);
  assert.equal(moved.body.category.name, 'Khác');
  const list = (await agent.get('/api/categories')).body;
  assert.ok(!list.some((c) => c.id === src.id));
  assert.equal(list.find((c) => c.id === dst.id).place_count, 1);
});

test('delete empty category without moveTo', async () => {
  const c = await agent.post('/api/categories').send({ name: 'Tạm' }).expect(201);
  assert.equal(c.body.icon, '📍');
  await agent.delete(`/api/categories/${c.body.id}`).expect(200, { ok: true });
  await agent.delete(`/api/categories/${c.body.id}`).expect(404);
});
