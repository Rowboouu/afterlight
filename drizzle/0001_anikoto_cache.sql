CREATE TABLE IF NOT EXISTS anikoto_cache (
  anime_id INTEGER PRIMARY KEY,
  mal_id INTEGER NOT NULL,
  series_id TEXT NOT NULL,
  episodes_json TEXT NOT NULL,
  checked_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS anikoto_cache_updated_idx ON anikoto_cache(updated_at DESC);
