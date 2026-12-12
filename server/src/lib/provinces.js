'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { normalizeProvinceName } = require('./text');
const { haversineKm } = require('./geo');

const PROVINCES_FILE = path.join(__dirname, '..', '..', '..', 'shared', 'provinces.json');

let cache = null;

function loadProvinces() {
  if (!cache) {
    const list = JSON.parse(fs.readFileSync(PROVINCES_FILE, 'utf8'));
    cache = {
      list,
      codes: new Set(list.map((p) => p.code)),
      byNorm: new Map(list.map((p) => [normalizeProvinceName(p.name), p])),
    };
  }
  return cache;
}

function getProvinces() {
  return loadProvinces().list;
}

function isProvinceCode(code) {
  return loadProvinces().codes.has(code);
}

// Match one of several candidate names (state, city, ...) against the province list.
function matchProvinceByName(...candidates) {
  const { byNorm } = loadProvinces();
  for (const c of candidates) {
    if (!c) continue;
    const n = normalizeProvinceName(c);
    if (byNorm.has(n)) return byNorm.get(n);
  }
  return null;
}

function nearestProvince(lat, lng, maxKm = Infinity) {
  let best = null;
  let bestD = Infinity;
  for (const p of loadProvinces().list) {
    const d = haversineKm(lat, lng, p.lat, p.lng);
    if (d !== null && d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return bestD <= maxKm ? best : null;
}

module.exports = { PROVINCES_FILE, getProvinces, isProvinceCode, matchProvinceByName, nearestProvince };
