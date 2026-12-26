import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { HttpError } from './lib/http.js';
import { requireAuth } from './lib/auth.js';
import { createGeocoder } from './lib/nominatim.js';
import { authRoutes } from './routes/auth.js';
import { categoryRoutes } from './routes/categories.js';
import { placeRoutes } from './routes/places.js';
import { backupRoutes } from './routes/backup.js';
import { miscRoutes } from './routes/misc.js';
import { uploadRoutes } from './routes/uploads.js';
import { tileRoutes } from './routes/tiles.js';
import { ofmRoutes } from './routes/ofm.js';

/**
 * Build the Hono app. Options (tests): fetchImpl, geocodeIntervalMs, geocodeCache.
 * Bindings (env): DB (D1), PHOTOS (R2), ASSETS (static assets), APP_PASSWORD, JWT_SECRET, GOOGLE_MAPS_API_KEY (optional) (secrets).
 */
export function createApp(opts = {}) {
  const geocoder = createGeocoder({
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    ...(opts.geocodeIntervalMs !== undefined ? { minIntervalMs: opts.geocodeIntervalMs } : {}),
    ...(opts.geocodeCache !== undefined ? { cache: opts.geocodeCache } : {}),
  });
  const app = new Hono();

  app.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        // Google Maps JS API (https://developers.google.com/maps/documentation/javascript/content-security-policy)
        imgSrc: [
          "'self'", 'data:', 'blob:', 'https://tile.openstreetmap.org', 'https://*.tile.openstreetmap.org', 'https://unpkg.com',
          'https://*.googleapis.com', 'https://*.gstatic.com', '*.google.com', '*.googleusercontent.com',
        ],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://unpkg.com', 'https://fonts.googleapis.com'],
        scriptSrc: [
          "'self'", 'https://*.googleapis.com', 'https://*.gstatic.com', '*.google.com', 'https://*.ggpht.com',
          '*.googleusercontent.com', "'unsafe-eval'", 'blob:',
        ],
        connectSrc: [
          "'self'", 'https://tile.openstreetmap.org', 'https://*.tile.openstreetmap.org',
          'https://*.googleapis.com', '*.google.com', 'https://*.gstatic.com', 'data:', 'blob:',
        ],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
        frameSrc: ['*.google.com'],
        workerSrc: ["'self'", 'blob:'],
        childSrc: ["'self'", 'blob:'], // MapLibre GL web worker (older Safari)
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
        objectSrc: ["'none'"],
      },
      crossOriginEmbedderPolicy: false,
      // OSM tile servers reject requests without a Referer.
      referrerPolicy: 'strict-origin-when-cross-origin',
    })
  );
  app.use('/api/*', async (c, next) => {
    await next();
    if (!c.res.headers.has('Cache-Control')) c.res.headers.set('Cache-Control', 'no-store');
  });

  app.get('/api/health', (c) => c.json({ ok: true }));
  app.route('/api/auth', authRoutes());
  app.use('/api/*', requireAuth);
  app.get('/api/config', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json({ google_maps_key: (c.env && c.env.GOOGLE_MAPS_API_KEY) || null });
  });
  app.route('/api/categories', categoryRoutes());
  app.route('/api', placeRoutes());
  app.route('/api', backupRoutes());
  app.route('/api', miscRoutes(geocoder));
  app.all('/api/*', (c) => c.json({ error: 'Không tìm thấy API' }, 404));

  app.use('/uploads/*', requireAuth);
  app.route('/uploads', uploadRoutes());

  app.use('/tiles/*', requireAuth);
  app.route('/tiles', tileRoutes({ fetchImpl: opts.fetchImpl }));

  app.use('/ofm/*', requireAuth);
  app.route('/ofm', ofmRoutes({ fetchImpl: opts.fetchImpl }));

  // Everything else is the SPA (normally served by Static Assets before the Worker runs).
  app.all('*', async (c) => {
    if (c.env && c.env.ASSETS) {
      const res = await c.env.ASSETS.fetch(c.req.raw);
      return new Response(res.body, res); // mutable copy so middleware can add headers
    }
    return c.json({ error: 'Không tìm thấy' }, 404);
  });

  app.onError((err, c) => {
    if (err instanceof HttpError) {
      return c.json({ error: err.message, ...err.extra }, err.status);
    }
    console.error(err);
    return c.json({ error: 'Lỗi máy chủ' }, 500);
  });

  return app;
}
