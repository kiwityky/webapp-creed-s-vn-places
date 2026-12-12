-- vn-places schema (port of server/src/db.js migration v1) + default categories.
-- D1 enforces foreign keys by default.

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
-- Helps the bounding-box prefilter of `near` queries.
CREATE INDEX idx_places_lat ON places(lat);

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

-- Failed login attempts (replaces express-rate-limit). ts = unix epoch milliseconds.
CREATE TABLE login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX idx_login_attempts_ip_ts ON login_attempts(ip, ts);

INSERT INTO categories (name, icon, color, sort_order) VALUES
  ('Điện tử', '📱', '#3b82f6', 0),
  ('Sửa chữa', '🔧', '#f59e0b', 1),
  ('Ăn uống', '🍜', '#ef4444', 2),
  ('Cà phê', '☕', '#92400e', 3),
  ('Du lịch', '🏖️', '#10b981', 4),
  ('Khác', '📍', '#64748b', 5);
