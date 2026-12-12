// Tạo icon PWA từ SVG bằng sharp: node scripts/gen-icons.mjs
import sharp from 'sharp';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

// Ghim bản đồ trắng trên nền đỏ, ngôi sao vàng ở giữa
function svg({ size, maskable }) {
  const pad = maskable ? 0.2 : 0.1; // vùng an toàn cho maskable
  const s = size;
  const inner = s * (1 - pad * 2);
  const ox = s * pad, oy = s * pad;
  const sc = inner / 100;
  const radius = maskable ? 0 : s * 0.22;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#e53935"/><stop offset="1" stop-color="#b71c1c"/></linearGradient></defs>
  <rect width="${s}" height="${s}" rx="${radius}" fill="url(#g)"/>
  <g transform="translate(${ox} ${oy}) scale(${sc})">
    <path d="M50 6c-18.8 0-34 14.6-34 32.7C16 63 50 94 50 94s34-31 34-55.3C84 20.6 68.8 6 50 6z" fill="#fff"/>
    <path d="M50 22l4.6 14.1h14.8l-12 8.7 4.6 14.1L50 50.2l-12 8.7 4.6-14.1-12-8.7h14.8z" fill="#fbc02d"/>
  </g></svg>`;
}

const jobs = [
  ['pwa-192x192.png', 192, false],
  ['pwa-512x512.png', 512, false],
  ['maskable-512x512.png', 512, true],
  ['apple-touch-icon.png', 180, true],
];
for (const [name, size, maskable] of jobs) {
  await sharp(Buffer.from(svg({ size, maskable }))).png().toFile(join(out, name));
  console.log('✓', name);
}
writeFileSync(join(out, 'favicon.svg'), svg({ size: 64, maskable: false }));
console.log('✓ favicon.svg');
