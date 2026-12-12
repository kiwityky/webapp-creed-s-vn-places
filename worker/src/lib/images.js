// Image helpers for the Worker (no sharp): type sniffing, header-only dimension parsing, R2 keys.

export const MAX_FILES = 6;
export const MAX_FILE_SIZE = 15 * 1024 * 1024;
export const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_EXT = /\.(jpe?g|png|webp)$/i;

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const BY_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

export function looksAllowed(file) {
  return ALLOWED_MIME.has((file.type || '').toLowerCase()) || ALLOWED_EXT.test(file.name || '');
}

export function extOf(contentType) {
  return EXT[contentType] || 'bin';
}

export function contentTypeForKey(key) {
  const m = /\.([a-z0-9]+)$/i.exec(key);
  return (m && BY_EXT[m[1].toLowerCase()]) || 'application/octet-stream';
}

// Detect the real format from magic bytes.
export function sniffType(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) return 'image/png';
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
  ) return 'image/webp';
  return null;
}

function jpegOrientation(b, start, end) {
  // APP1 "Exif\0\0" + TIFF header
  if (end - start < 14 || String.fromCharCode(...b.subarray(start, start + 4)) !== 'Exif') return 1;
  const t = start + 6;
  const le = b[t] === 0x49 && b[t + 1] === 0x49;
  const u16 = (o) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
  const u32 = (o) => (le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000 : b[o] * 0x1000000 + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]));
  const ifd = t + u32(t + 4);
  if (ifd + 2 > end) return 1;
  const n = u16(ifd);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > end) break;
    if (u16(e) === 0x0112) return u16(e + 8) || 1;
  }
  return 1;
}

// Returns { width, height } as displayed (EXIF orientation applied for JPEG), or null.
export function imageSize(b, type) {
  try {
    if (type === 'image/png') {
      if (b.length < 24) return null;
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      return { width: dv.getUint32(16), height: dv.getUint32(20) };
    }
    if (type === 'image/webp') {
      const chunk = String.fromCharCode(...b.subarray(12, 16));
      if (chunk === 'VP8X' && b.length >= 30) {
        return { width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
      }
      if (chunk === 'VP8 ' && b.length >= 30) {
        return { width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff };
      }
      if (chunk === 'VP8L' && b.length >= 25) {
        const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
      return null;
    }
    if (type === 'image/jpeg') {
      let orientation = 1;
      let i = 2;
      while (i + 4 <= b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const marker = b[i + 1];
        if (marker === 0xff) { i++; continue; }
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
        const len = (b[i + 2] << 8) | b[i + 3];
        if (marker === 0xe1) orientation = jpegOrientation(b, i + 4, Math.min(b.length, i + 2 + len));
        const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
        if (isSof && i + 9 <= b.length) {
          const height = (b[i + 5] << 8) | b[i + 6];
          const width = (b[i + 7] << 8) | b[i + 8];
          if (!width || !height) return null;
          return orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height };
        }
        if (marker === 0xda || marker === 0xd9) return null;
        i += 2 + len;
      }
    }
  } catch {
    /* fall through */
  }
  return null;
}

const SAFE_NAME = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9]+)?$/;

export function isSafeFileName(name) {
  return typeof name === 'string' && SAFE_NAME.test(name);
}

export function newKey(contentType, suffix = '') {
  return `${crypto.randomUUID()}${suffix}.${extOf(contentType)}`;
}

export async function removeObjects(bucket, keys) {
  const list = [...new Set(keys.filter(isSafeFileName))];
  for (let i = 0; i < list.length; i += 1000) {
    try {
      await bucket.delete(list.slice(i, i + 1000));
    } catch (err) {
      console.error('R2 delete failed', err);
    }
  }
}
