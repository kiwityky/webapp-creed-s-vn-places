'use strict';

// Remove Vietnamese diacritics (and đ/Đ, which NFD does not decompose).
function removeDiacritics(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

// Lowercase, unaccented, single-spaced text used for searching.
function foldText(str) {
  return removeDiacritics(str).toLowerCase().replace(/\s+/g, ' ').trim();
}

// Normalize a province / city name for matching: strip administrative prefixes.
function normalizeProvinceName(str) {
  let s = foldText(str).replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^(tinh|thanh pho|tp)\s+/, '');
  return s.trim();
}

module.exports = { removeDiacritics, foldText, normalizeProvinceName };
