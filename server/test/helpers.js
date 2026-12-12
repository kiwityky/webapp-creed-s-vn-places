'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');
const { createApp } = require('../src/app');

const PASSWORD = 'test-pass';

function makeApp(extra = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vn-places-test-'));
  const app = createApp({ dataDir, password: PASSWORD, jwtSecret: 'test-secret', geocodeIntervalMs: 0, ...extra });
  const cleanup = () => {
    app.close();
    if (app._server) app._server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  };
  return { app, dataDir, cleanup };
}

async function loggedInAgent(app) {
  // Use a real listening server so agent cookies persist reliably across requests.
  if (!app._server) app._server = app.listen(0);
  const agent = request.agent(app._server);
  await agent.post('/api/auth/login').send({ password: PASSWORD }).expect(200);
  return agent;
}

module.exports = { makeApp, loggedInAgent, PASSWORD, request };
