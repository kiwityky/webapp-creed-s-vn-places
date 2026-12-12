// Remove Vietnamese diacritics (and đ/Đ, which NFD does not decompose).
export function removeDiacritics(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

// Lowercase, unaccented, single-spaced text used for searching.
export function foldText(str) {
  return removeDiacritics(str).toLowerCase().replace(/\s+/g, ' ').trim();
}

// Normalize a province / city name for matching: strip administrative prefixes.
export function normalizeProvinceName(str) {
  let s = foldText(str).replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^(tinh|thanh pho|tp)\s+/, '');
  return s.trim();
}

// SQLite's NOCASE collation only folds ASCII letters; mirror that in JS.
export function nocase(str) {
  return String(str).replace(/[A-Z]/g, (c) => c.toLowerCase());
}
