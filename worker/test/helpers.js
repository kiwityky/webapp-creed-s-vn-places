import { SELF } from 'cloudflare:test';

export const PASSWORD = 'test-pass';
export const BASE = 'https://vn-places.test';

let ipCounter = 0;
export function freshIp() {
  ipCounter += 1;
  return `10.0.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`;
}

/** Minimal supertest-like client over SELF.fetch with a cookie jar. */
export class Client {
  constructor({ ip = freshIp(), fetcher = (req) => SELF.fetch(req) } = {}) {
    this.ip = ip;
    this.cookie = '';
    this.fetcher = fetcher;
  }

  async req(method, path, { json, form, headers = {}, raw } = {}) {
    const h = new Headers(headers);
    h.set('CF-Connecting-IP', this.ip);
    if (this.cookie && !h.has('Cookie')) h.set('Cookie', this.cookie);
    let body;
    if (json !== undefined) {
      h.set('Content-Type', 'application/json');
      body = JSON.stringify(json);
    } else if (form) {
      body = form;
    } else if (raw !== undefined) {
      body = raw;
    }
    const res = await this.fetcher(new Request(BASE + path, { method, headers: h, body, redirect: 'manual' }));
    const setCookie = res.headers.get('Set-Cookie');
    if (setCookie) {
      const m = /token=([^;]*)/.exec(setCookie);
      if (m) this.cookie = m[1] && !/Max-Age=0/i.test(setCookie) ? `token=${m[1]}` : '';
    }
    const type = res.headers.get('Content-Type') || '';
    const buf = new Uint8Array(await res.arrayBuffer());
    let body2 = buf;
    if (type.includes('json')) body2 = JSON.parse(new TextDecoder().decode(buf) || 'null');
    return { status: res.status, headers: res.headers, body: body2, text: () => new TextDecoder().decode(buf) };
  }

  get(p, o) { return this.req('GET', p, o); }
  post(p, o) { return this.req('POST', p, o); }
  put(p, o) { return this.req('PUT', p, o); }
  delete(p, o) { return this.req('DELETE', p, o); }

  async login() {
    const r = await this.post('/api/auth/login', { json: { password: PASSWORD } });
    if (r.status !== 200) throw new Error(`login failed: ${r.status}`);
    return this;
  }
}

export async function loggedIn(opts) {
  return new Client(opts).login();
}

// --- tiny image fixtures (valid headers; contents need not decode) ---
export function pngBytes(width, height) {
  const b = new Uint8Array(64);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, width);
  dv.setUint32(20, height);
  return b;
}

// JPEG with optional EXIF orientation and a SOF0 segment.
export function jpegBytes(width, height, orientation = 1, padding = 0) {
  const parts = [[0xff, 0xd8]];
  if (orientation !== 1) {
    // APP1 Exif, big-endian TIFF, IFD0 with one entry (0x0112)
    const tiff = [0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
    const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const len = payload.length + 2;
    parts.push([0xff, 0xe1, len >> 8, len & 0xff, ...payload]);
  }
  parts.push([0xff, 0xc0, 0, 11, 8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0]);
  parts.push([0xff, 0xda, 0, 2]);
  const head = Uint8Array.from(parts.flat());
  const out = new Uint8Array(head.length + padding + 2);
  out.set(head);
  out.set([0xff, 0xd9], out.length - 2);
  return out;
}

export function file(bytes, name, type) {
  return new File([bytes], name, { type });
}
