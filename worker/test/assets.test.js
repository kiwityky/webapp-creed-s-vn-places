import { describe, it, expect } from 'vitest';
import { SELF } from 'cloudflare:test';

describe('static assets / SPA', () => {
  it('serves index.html for client routes', async () => {
    const res = await SELF.fetch('https://vn-places.test/places/123', { headers: { Accept: 'text/html' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toMatch(/text\/html/);
    expect(await res.text()).toMatch(/<div id="root"/);
  });

  it('API 404 stays JSON (worker runs first for /api/*)', async () => {
    const res = await SELF.fetch('https://vn-places.test/api/does-not-exist');
    expect(res.status).toBe(401); // auth runs before the 404 handler, like Express
    expect((await res.json()).error).toBeTruthy();
  });
});
