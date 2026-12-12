import { describe, it, expect } from 'vitest';
import { Client, loggedIn } from './helpers.js';

describe('config', () => {
  it('requires login', async () => {
    const r = await new Client().get('/api/config');
    expect(r.status).toBe(401);
  });

  it('returns null google_maps_key when the secret is not set', async () => {
    const c = await loggedIn();
    const r = await c.get('/api/config');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ google_maps_key: null });
    expect(r.headers.get('Cache-Control')).toBe('no-store');
  });

  it('CSP allows Google Maps', async () => {
    const r = await new Client().get('/api/health');
    const csp = r.headers.get('Content-Security-Policy');
    expect(csp).toMatch(/script-src [^;]*https:\/\/\*\.googleapis\.com/);
    expect(csp).toContain('frame-src *.google.com');
    expect(csp).toContain('https://tile.openstreetmap.org');
  });
});
