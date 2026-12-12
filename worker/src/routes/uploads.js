import { Hono } from 'hono';
import { HttpError } from '../lib/http.js';
import { isSafeFileName, contentTypeForKey } from '../lib/images.js';

// GET /uploads/<key>: stream from R2 (auth is applied by the caller), with ETag / 304 support.
export function uploadRoutes() {
  const r = new Hono();

  r.get('/:key', async (c) => {
    const key = c.req.param('key');
    if (!isSafeFileName(key)) throw new HttpError(404, 'Không tìm thấy');
    const obj = await c.env.PHOTOS.get(key, { onlyIf: c.req.raw.headers });
    if (!obj) throw new HttpError(404, 'Không tìm thấy');
    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    if (!headers.get('Content-Type')) headers.set('Content-Type', contentTypeForKey(key));
    headers.set('ETag', obj.httpEtag);
    headers.set('Cache-Control', 'private, max-age=31536000, immutable');
    headers.set('Last-Modified', obj.uploaded.toUTCString());
    headers.set('X-Content-Type-Options', 'nosniff');
    if (!('body' in obj) || !obj.body) {
      // Precondition (If-None-Match / If-Modified-Since) matched.
      return new Response(null, { status: 304, headers });
    }
    headers.set('Content-Length', String(obj.size));
    return new Response(obj.body, { headers });
  });

  r.all('*', () => {
    throw new HttpError(404, 'Không tìm thấy');
  });

  return r;
}
