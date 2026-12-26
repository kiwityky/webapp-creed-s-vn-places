'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { makeApp, loggedInAgent, request } = require('./helpers');

const noKey = makeApp({ googleMapsKey: '' });
const withKey = makeApp({ googleMapsKey: 'AIza-test' });
after(() => {
  noKey.cleanup();
  withKey.cleanup();
});

test('GET /api/config requires login', async () => {
  await request(noKey.app).get('/api/config').expect(401);
});

test('GET /api/config returns null when no key', async () => {
  const agent = await loggedInAgent(noKey.app);
  const res = await agent.get('/api/config').expect(200, { google_maps_key: null });
  assert.equal(res.headers['cache-control'], 'no-store');
});

test('GET /api/config returns the key', async () => {
  const agent = await loggedInAgent(withKey.app);
  await agent.get('/api/config').expect(200, { google_maps_key: 'AIza-test' });
});

test('CSP allows Google Maps', async () => {
  const res = await request(noKey.app).get('/api/health').expect(200);
  const csp = res.headers['content-security-policy'];
  assert.match(csp, /script-src [^;]*https:\/\/\*\.googleapis\.com/);
  assert.match(csp, /frame-src \*\.google\.com/);
});
