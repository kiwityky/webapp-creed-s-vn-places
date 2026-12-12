export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export function parseId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

const MAX_JSON_BYTES = 2 * 1024 * 1024;

// Mirrors express.json({ limit: '2mb' }): only parses JSON content types, objects/arrays only.
export async function readJson(c) {
  const type = c.req.header('content-type') || '';
  if (!/^application\/([\w.+-]*\+)?json\b/i.test(type)) return undefined;
  const len = Number(c.req.header('content-length'));
  if (Number.isFinite(len) && len > MAX_JSON_BYTES) throw new HttpError(413, 'Dữ liệu quá lớn');
  const text = await c.req.text();
  if (new TextEncoder().encode(text).length > MAX_JSON_BYTES) throw new HttpError(413, 'Dữ liệu quá lớn');
  if (!text.trim()) return {};
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'JSON không hợp lệ');
  }
  if (data === null || typeof data !== 'object') throw new HttpError(400, 'JSON không hợp lệ');
  return data;
}

// Parse multipart/form-data; missing or invalid body -> null.
export async function readForm(c, maxBytes) {
  const len = Number(c.req.header('content-length'));
  if (Number.isFinite(len) && len > maxBytes) throw new HttpError(413, 'Dữ liệu quá lớn');
  const type = c.req.header('content-type') || '';
  if (!/^multipart\/form-data/i.test(type)) return null;
  try {
    return await c.req.raw.formData();
  } catch {
    return null;
  }
}

export function isFile(v) {
  return v !== null && typeof v === 'object' && typeof v.arrayBuffer === 'function' && 'size' in v;
}
