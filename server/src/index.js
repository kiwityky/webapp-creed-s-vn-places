'use strict';

const { loadEnvFiles, loadConfig } = require('./config');

loadEnvFiles();

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(`[vn-places] ${err.message}`);
  process.exit(1);
}

const { createApp } = require('./app');
const app = createApp(config);

const server = app.listen(config.port, () => {
  console.log(`[vn-places] listening on http://localhost:${config.port} (data: ${config.dataDir})`);
});

function shutdown() {
  server.close(() => {
    app.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
