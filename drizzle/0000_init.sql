CREATE TABLE IF NOT EXISTS library_entries (
  anime_id INTEGER PRIMARY KEY,
  anime_json TEXT NOT NULL,
  status TEXT,
  favorite INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS progress (
  anime_id INTEGER NOT NULL,
  episode INTEGER NOT NULL,
  anime_json TEXT NOT NULL,
  position REAL NOT NULL,
  duration REAL NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (anime_id, episode)
);
CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id=1), value_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS configured_sources (
  id TEXT PRIMARY KEY, anime_id INTEGER NOT NULL, episode INTEGER NOT NULL, value_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS indexed_files (
  id TEXT PRIMARY KEY, anime_id INTEGER NOT NULL, episode INTEGER NOT NULL, path TEXT NOT NULL,
  extension TEXT NOT NULL, label TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS progress_updated_idx ON progress(updated_at DESC);
CREATE INDEX IF NOT EXISTS sources_episode_idx ON configured_sources(anime_id, episode);
CREATE INDEX IF NOT EXISTS indexed_files_episode_idx ON indexed_files(anime_id, episode);
