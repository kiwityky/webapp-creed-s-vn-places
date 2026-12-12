'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sharp = require('sharp');

const MAIN_SIZE = 1600;
const THUMB_SIZE = 400;

// Rotate by EXIF, resize, convert to WebP. sharp drops all metadata (incl. GPS) by default.
async function processImage(input, uploadsDir) {
  const id = crypto.randomUUID();
  const file = `${id}.webp`;
  const thumbFile = `${id}_thumb.webp`;
  const mainPath = path.join(uploadsDir, file);
  const thumbPath = path.join(uploadsDir, thumbFile);
  try {
    const base = sharp(input, { failOn: 'none' }).rotate();
    const info = await base
      .clone()
      .resize({ width: MAIN_SIZE, height: MAIN_SIZE, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toFile(mainPath);
    await base
      .clone()
      .resize({ width: THUMB_SIZE, height: THUMB_SIZE, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 75 })
      .toFile(thumbPath);
    return { file, thumb_file: thumbFile, width: info.width, height: info.height };
  } catch (err) {
    removeFiles(uploadsDir, [file, thumbFile]);
    throw err;
  }
}

async function makeThumb(input, uploadsDir) {
  const thumbFile = `${crypto.randomUUID()}_thumb.webp`;
  await sharp(input, { failOn: 'none' })
    .rotate()
    .resize({ width: THUMB_SIZE, height: THUMB_SIZE, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 75 })
    .toFile(path.join(uploadsDir, thumbFile));
  return thumbFile;
}

const SAFE_NAME = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9]+)?$/;

function isSafeFileName(name) {
  return typeof name === 'string' && SAFE_NAME.test(name);
}

function removeFiles(uploadsDir, files) {
  for (const f of files) {
    if (!isSafeFileName(f)) continue;
    try {
      fs.unlinkSync(path.join(uploadsDir, f));
    } catch {
      /* already gone */
    }
  }
}

module.exports = { processImage, makeThumb, removeFiles, isSafeFileName };
