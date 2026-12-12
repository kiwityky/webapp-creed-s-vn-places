'use strict';

const path = require('node:path');
const Database = require('better-sqlite3');
const { haversineKm } = require('./lib/geo');
const { foldText } = require('./lib/text');

const DEFAULT_CATEGORIES = [
  { name: 'Điện tử', icon: '📱', color: '#3b82f6' },
  { name: 'Sửa chữa', icon: '🔧', color: '#f59e0b' },
  { name: 'Ăn uống', icon: '🍜', color: '#ef4444' },
  { name: 'Cà phê', icon: '☕', color: '#92400e' },
  { name: 'Du lịch', icon: '🏖️', color: '#10b981' },
  { name: 'Khác', icon: '📍', color: '#64748b' },
];

const MIGRATIONS = [
  // v1: initial schema + default categories
  (db) => {
    db.exec(`
      CREATE TABLE categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        icon TEXT NOT NULL DEFAULT '📍',
        color TEXT NOT NULL DEFAULT '#64748b',
        sort_order INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE places (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        category_id INTEGER NOT NULL REFERENCES categories(id),
        address TEXT,
        province_code TEXT,
        lat REAL,
        lng REAL,
        phone TEXT,
        website TEXT,
        opening_hours TEXT,
        notes TEXT,
        search_text TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_places_category ON places(category_id);
      CREATE INDEX idx_places_province ON places(province_code);
      CREATE INDEX idx_places_updated ON places(updated_at);
      CREATE TABLE tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE
      );
      CREATE TABLE place_tags (
        place_id INTEGER NOT NULL REFERENCES places(id) ON DELETE CASCADE,
        tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
        PRIMARY KEY (place_id, tag_id)
      );
      CREATE INDEX idx_place_tags_tag ON place_tags(tag_id);
      CREATE TABLE photos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        place_id INTEGER NOT NULL REFERENCES places(id) ON DELETE CASCADE,
        file TEXT NOT NULL,
        thumb_file TEXT NOT NULL,
        width INTEGER,
        height INTEGER,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_photos_place ON photos(place_id);
    `);
    const ins = db.prepare('INSERT INTO categories (name, icon, color, sort_order) VALUES (?, ?, ?, ?)');
    DEFAULT_CATEGORIES.forEach((c, i) => ins.run(c.name, c.icon, c.color, i));
  },
];

function openDb(dataDir) {
  const db = new Database(path.join(dataDir, 'app.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  db.function('haversine', { deterministic: true }, (lat1, lng1, lat2, lng2) =>
    haversineKm(lat1, lng1, lat2, lng2)
  );
  db.function('unaccent', { deterministic: true }, (s) => (s === null ? null : foldText(s)));

  const current = db.pragma('user_version', { simple: true });
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      MIGRATIONS[v](db);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
  return db;
}

module.exports = { openDb, DEFAULT_CATEGORIES };
