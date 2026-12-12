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
const { ofmHandler } = require('./lib/ofm');

const MULTER_MESSAGES = {
  LIMIT_FILE_SIZE: [413, 'File quá lớn (tối đa 15MB mỗi ảnh)'],
  LIMIT_FILE_COUNT: [400, 'Quá nhiều file (tối đa 6 ảnh mỗi lần)'],
  LIMIT_UNEXPECTED_FILE: [400, 'Trường file không đúng hoặc quá nhiều file'],
};

/**
 * Build the Express app. Options:
 *  dataDir, password, jwtSecret (required); production, clientDist, fetchImpl, geocodeIntervalMs,
 *  googleMapsKey (optional; defaults to process.env.GOOGLE_MAPS_API_KEY)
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
          // Google Maps JS API (https://developers.google.com/maps/documentation/javascript/content-security-policy)
          'img-src': [
            "'self'", 'data:', 'blob:', 'https://tile.openstreetmap.org', 'https://*.tile.openstreetmap.org', 'https://unpkg.com',
            'https://*.googleapis.com', 'https://*.gstatic.com', '*.google.com', '*.googleusercontent.com',
          ],
          'style-src': ["'self'", "'unsafe-inline'", 'https://unpkg.com', 'https://fonts.googleapis.com'],
          'script-src': [
            "'self'", 'https://*.googleapis.com', 'https://*.gstatic.com', '*.google.com', 'https://*.ggpht.com',
            '*.googleusercontent.com', "'unsafe-eval'", 'blob:',
          ],
          'connect-src': [
            "'self'", 'https://tile.openstreetmap.org', 'https://*.tile.openstreetmap.org',
            'https://*.googleapis.com', '*.google.com', 'https://*.gstatic.com', 'data:', 'blob:',
          ],
          'font-src': ["'self'", 'data:', 'https://fonts.gstatic.com'],
          'frame-src': ['*.google.com'],
          'worker-src': ["'self'", 'blob:'],
          'child-src': ["'self'", 'blob:'], // MapLibre GL web worker (older Safari)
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
  app.get('/api/config', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ google_maps_key: (opts.googleMapsKey !== undefined ? opts.googleMapsKey : process.env.GOOGLE_MAPS_API_KEY) || null });
  });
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

  // Proxy OSM tiles (some Vietnamese networks cannot reach tile.openstreetmap.org directly).
  app.get('/tiles/:z/:x/:file', auth, async (req, res) => {
    const m = /^(\d+)\.png$/.exec(req.params.file);
    const z = Number(req.params.z), x = Number(req.params.x), y = m ? Number(m[1]) : NaN;
    const n = 2 ** z;
    if (!/^\d+$/.test(req.params.z) || !/^\d+$/.test(req.params.x) || !m || z > 19 || x >= n || y >= n) {
      return res.status(400).json({ error: 'Tile không hợp lệ' });
    }
    try {
      const r = await (opts.fetchImpl || fetch)(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`, {
        headers: { 'User-Agent': 'vn-places-personal/1.0', Referer: `${req.protocol}://${req.get('host')}/` },
      });
      if (!r.ok) throw new Error(String(r.status));
      res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=604800' });
      res.send(Buffer.from(await r.arrayBuffer()));
    } catch {
      res.status(502).json({ error: 'Không tải được bản đồ' });
    }
  });

  // Proxy OpenFreeMap vector map (MapLibre) — same-origin for the same reason.
  app.use('/ofm', auth, ofmHandler({ fetchImpl: opts.fetchImpl }));

  if (production && clientDist && fs.existsSync(path.join(clientDist, 'index.html'))) {
    app.use(express.static(clientDist, { index: false, maxAge: '1h', setHeaders: assetHeaders }));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/uploads') || req.path.startsWith('/tiles') || req.path.startsWith('/ofm')) return next();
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
