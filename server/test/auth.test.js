'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { makeApp, PASSWORD, request } = require('./helpers');

const { app, cleanup } = makeApp();
after(cleanup);

test('health and me are public', async () => {
  await request(app).get('/api/health').expect(200, { ok: true });
  await request(app).get('/api/auth/me').expect(200, { authenticated: false });
});

test('protected routes return 401 without login', async () => {
  const res = await request(app).get('/api/places').expect(401);
  assert.ok(res.body.error);
  await request(app).get('/api/categories').expect(401);
  await request(app).get('/uploads/abc.webp').expect(401);
});

test('wrong password is rejected', async () => {
  const res = await request(app).post('/api/auth/login').send({ password: 'nope' }).expect(401);
  assert.ok(res.body.error);
  await request(app).post('/api/auth/login').send({}).expect(401);
});

test('login sets httpOnly cookie, logout clears it', async () => {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ password: PASSWORD }).expect(200, { ok: true });
  const cookie = res.headers['set-cookie'].join(';');
  assert.match(cookie, /token=/);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);
  await agent.get('/api/auth/me').expect(200, { authenticated: true });
  await agent.get('/api/categories').expect(200);
  await agent.post('/api/auth/logout').expect(200, { ok: true });
  await agent.get('/api/auth/me').expect(200, { authenticated: false });
});

test('tampered token is rejected', async () => {
  await request(app).get('/api/categories').set('Cookie', 'token=abc.def.ghi').expect(401);
});

test('login is rate limited after 10 failed attempts', async () => {
  const fresh = makeApp();
  try {
    for (let i = 0; i < 10; i++) {
      await request(fresh.app).post('/api/auth/login').send({ password: 'bad' }).expect(401);
    }
    const res = await request(fresh.app).post('/api/auth/login').send({ password: PASSWORD }).expect(429);
    assert.ok(res.body.error);
  } finally {
    fresh.cleanup();
  }
});
