CREATE TABLE IF NOT EXISTS playback_provider_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  anivexa_enabled INTEGER NOT NULL DEFAULT 0 CHECK (anivexa_enabled IN (0, 1))
);
