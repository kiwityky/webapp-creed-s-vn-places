import { describe, it, expect, beforeAll } from 'vitest';
import { loggedIn } from './helpers.js';

let a;
beforeAll(async () => {
  a = await loggedIn();
});

describe('categories', () => {
  it('default categories are seeded in order', async () => {
    const r = await a.get('/api/categories');
    expect(r.status).toBe(200);
    expect(r.body.map((c) => c.name)).toEqual(['Điện tử', 'Sửa chữa', 'Ăn uống', 'Cà phê', 'Du lịch', 'Khác']);
    expect(r.body[2].icon).toBe('🍜');
    expect(r.body[0].place_count).toBe(0);
    expect(r.body[0].color).toMatch(/^#[0-9a-f]{6}$/);
    expect(Object.keys(r.body[0]).sort()).toEqual(['color', 'icon', 'id', 'name', 'place_count', 'sort_order']);
  });

  it('create, duplicate (case-insensitive), update, reorder', async () => {
    const created = await a.post('/api/categories', { json: { name: 'Sách', icon: '📚', color: '#AABBCC' } });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: 'Sách', color: '#aabbcc', place_count: 0, sort_order: 6 });

    expect((await a.post('/api/categories', { json: { name: 'sách' } })).status).toBe(409);
    expect((await a.post('/api/categories', { json: { name: '' } })).status).toBe(400);
    expect((await a.post('/api/categories', { json: { name: 'X', color: 'red' } })).status).toBe(400);

    const upd = await a.put(`/api/categories/${created.body.id}`, { json: { name: 'Sách cũ' } });
    expect(upd.status).toBe(200);
    expect(upd.body.name).toBe('Sách cũ');
    expect(upd.body.icon).toBe('📚');
    expect((await a.put('/api/categories/9999', { json: { name: 'z' } })).status).toBe(404);
    expect((await a.put(`/api/categories/${created.body.id}`, { json: { name: 'Khác' } })).status).toBe(409);

    const all = (await a.get('/api/categories')).body;
    const ids = all.map((c) => c.id).reverse();
    expect(await a.put('/api/categories/reorder', { json: { ids } })).toMatchObject({ status: 200, body: { ok: true } });
    const after = (await a.get('/api/categories')).body;
    expect(after.map((c) => c.id)).toEqual(ids);
    expect(after.map((c) => c.sort_order)).toEqual(ids.map((_, i) => i));
    expect((await a.put('/api/categories/reorder', { json: { ids: 'x' } })).status).toBe(400);

    // Partial list: unlisted categories keep relative order after the listed ones
    await a.put('/api/categories/reorder', { json: { ids: [ids[3]] } });
    const partial = (await a.get('/api/categories')).body.map((c) => c.id);
    expect(partial).toEqual([ids[3], ...ids.filter((x) => x !== ids[3])]);
  });

  it('delete with places requires moveTo', async () => {
    const cats = (await a.get('/api/categories')).body;
    const src = cats.find((c) => c.name === 'Ăn uống');
    const dst = cats.find((c) => c.name === 'Khác');
    const p = await a.post('/api/places', { json: { name: 'Phở Thìn', category_id: src.id } });
    expect(p.status).toBe(201);

    const conflict = await a.delete(`/api/categories/${src.id}`);
    expect(conflict.status).toBe(409);
    expect(conflict.body.place_count).toBe(1);
    expect(conflict.body.error).toBeTruthy();

    expect((await a.delete(`/api/categories/${src.id}?moveTo=${src.id}`)).status).toBe(400);
    expect((await a.delete(`/api/categories/${src.id}?moveTo=99999`)).status).toBe(400);
    expect(await a.delete(`/api/categories/${src.id}?moveTo=${dst.id}`)).toMatchObject({ status: 200, body: { ok: true } });

    const moved = await a.get(`/api/places/${p.body.id}`);
    expect(moved.body.category_id).toBe(dst.id);
    expect(moved.body.category.name).toBe('Khác');
    const list = (await a.get('/api/categories')).body;
    expect(list.some((c) => c.id === src.id)).toBe(false);
    expect(list.find((c) => c.id === dst.id).place_count).toBe(1);
  });

  it('delete empty category without moveTo', async () => {
    const c = await a.post('/api/categories', { json: { name: 'Tạm' } });
    expect(c.status).toBe(201);
    expect(c.body.icon).toBe('📍');
    expect(await a.delete(`/api/categories/${c.body.id}`)).toMatchObject({ status: 200, body: { ok: true } });
    expect((await a.delete(`/api/categories/${c.body.id}`)).status).toBe(404);
  });
});
