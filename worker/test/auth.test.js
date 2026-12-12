import { describe, it, expect } from 'vitest';
import { Client, PASSWORD } from './helpers.js';

describe('auth', () => {
  it('health and me are public', async () => {
    const c = new Client();
    expect(await c.get('/api/health')).toMatchObject({ status: 200, body: { ok: true } });
    expect(await c.get('/api/auth/me')).toMatchObject({ status: 200, body: { authenticated: false } });
  });

  it('protected routes return 401 without login', async () => {
    const c = new Client();
    const r = await c.get('/api/places');
    expect(r.status).toBe(401);
    expect(r.body.error).toBeTruthy();
    expect((await c.get('/api/categories')).status).toBe(401);
    expect((await c.get('/uploads/abc.webp')).status).toBe(401);
    expect(r.headers.get('Cache-Control')).toBe('no-store');
  });

  it('wrong password is rejected', async () => {
    const c = new Client();
    const r = await c.post('/api/auth/login', { json: { password: 'nope' } });
    expect(r.status).toBe(401);
    expect(r.body.error).toBeTruthy();
    expect((await c.post('/api/auth/login', { json: {} })).status).toBe(401);
    expect((await c.post('/api/auth/login')).status).toBe(401);
  });

  it('login sets httpOnly cookie, logout clears it', async () => {
    const c = new Client();
    const r = await c.post('/api/auth/login', { json: { password: PASSWORD } });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true });
    const cookie = r.headers.get('Set-Cookie');
    expect(cookie).toMatch(/token=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Max-Age=2592000/);
    expect(cookie).toMatch(/Secure/); // https request
    expect((await c.get('/api/auth/me')).body).toEqual({ authenticated: true });
    expect((await c.get('/api/categories')).status).toBe(200);
    expect(await c.post('/api/auth/logout')).toMatchObject({ status: 200, body: { ok: true } });
    expect((await c.get('/api/auth/me')).body).toEqual({ authenticated: false });
  });

  it('tampered token is rejected', async () => {
    const c = new Client();
    const r = await c.get('/api/categories', { headers: { Cookie: 'token=abc.def.ghi' } });
    expect(r.status).toBe(401);
  });

  it('bad JSON returns 400', async () => {
    const c = new Client();
    const r = await c.post('/api/auth/login', { raw: '{bad', headers: { 'Content-Type': 'application/json' } });
    expect(r.status).toBe(400);
  });

  it('login is rate limited after 10 failed attempts (per IP)', async () => {
    const c = new Client();
    for (let i = 0; i < 10; i++) {
      expect((await c.post('/api/auth/login', { json: { password: 'bad' } })).status).toBe(401);
    }
    const r = await c.post('/api/auth/login', { json: { password: PASSWORD } });
    expect(r.status).toBe(429);
    expect(r.body.error).toBeTruthy();
    // Another IP is not affected
    expect((await new Client().post('/api/auth/login', { json: { password: PASSWORD } })).status).toBe(200);
  });
});
