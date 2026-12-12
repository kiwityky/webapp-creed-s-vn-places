'use strict';

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const { openDb } = require('./db');
const { requireAuth } = require('./lib/auth');
const { HttpError } = require('./lib/http');
const { createGeocoder } = require('./lib/nominatim');

const MULTER_MESSAGES = {
  LIMIT_FILE_SIZE: [413, 'File quá lớn (tối đa 15MB mỗi ảnh)'],
  LIMIT_FILE_COUNT: [400, 'Quá nhiều file (tối đa 6 ảnh mỗi lần)'],
  LIMIT_UNEXPECTED_FILE: [400, 'Trường file không đúng hoặc quá nhiều file'],
};

/**
 * Build the Express app. Options:
 *  dataDir, password, jwtSecret (required); production, clientDist, fetchImpl, geocodeIntervalMs (optional)
 */
function createApp(opts) {
  const { dataDir, password, jwtSecret, production = false, clientDist } = opts;
  const uploadsDir = path.join(dataDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });

  const db = openDb(dataDir);
  const geocoder = createGeocoder({ fetchImpl: opts.fetchImpl, minIntervalMs: opts.geocodeIntervalMs });
  const ctx = { db, uploadsDir, dataDir, password, jwtSecret, production, geocoder };

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.locals.db = db;

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'default-src': ["'self'"],
          'img-src': ["'self'", 'data:', 'blob:', 'https://tile.openstreetmap.org', 'https://*.tile.openstreetmap.org', 'https://unpkg.com'],
          'style-src': ["'self'", "'unsafe-inline'", 'https://unpkg.com'],
          'script-src': ["'self'"],
          'connect-src': ["'self'", 'https://tile.openstreetmap.org', 'https://*.tile.openstreetmap.org'],
          'font-src': ["'self'", 'data:'],
          'worker-src': ["'self'", 'blob:'],
          'upgrade-insecure-requests': null, // app may run over plain http on a LAN
        },
      },
      crossOriginEmbedderPolicy: false,
      // OSM tile servers reject requests without a Referer.
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    })
  );
  app.use(cookieParser());
  app.use('/api', express.json({ limit: '2mb' }));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const auth = requireAuth(jwtSecret);

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.use('/api/auth', require('./routes/auth')(ctx));
  app.use('/api', auth);
  app.use('/api/categories', require('./routes/categories')(ctx));
  app.use('/api', require('./routes/places')(ctx));
  app.use('/api', require('./routes/backup')(ctx));
  app.use('/api', require('./routes/misc')(ctx));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Không tìm thấy API' }));

  app.use(
    '/uploads',
    auth,
    express.static(uploadsDir, { maxAge: '365d', immutable: true, index: false, dotfiles: 'deny', fallthrough: false })
  );

  if (production && clientDist && fs.existsSync(path.join(clientDist, 'index.html'))) {
    app.use(express.static(clientDist, { index: false, maxAge: '1h', setHeaders: assetHeaders }));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return next();
      res.set('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    let status = 500;
    let message = 'Lỗi máy chủ';
    let extra;
    if (err instanceof HttpError) {
      status = err.status;
      message = err.message;
      extra = err.extra;
    } else if (err instanceof multer.MulterError) {
      [status, message] = MULTER_MESSAGES[err.code] || [400, 'Upload không hợp lệ'];
    } else if (err.type === 'entity.too.large') {
      status = 413;
      message = 'Dữ liệu quá lớn';
    } else if (err.type === 'entity.parse.failed') {
      status = 400;
      message = 'JSON không hợp lệ';
    } else if (err.status === 404 || err.statusCode === 404) {
      status = 404;
      message = 'Không tìm thấy';
    } else {
      console.error(err);
    }
    if (res.headersSent) return res.end();
    res.status(status).json({ error: message, ...extra });
  });

  app.close = () => db.close();
  return app;
}

function assetHeaders(res, filePath) {
  // Vite emits hashed file names under /assets
  if (filePath.includes(`${path.sep}assets${path.sep}`)) {
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
  }
}

module.exports = { createApp };
