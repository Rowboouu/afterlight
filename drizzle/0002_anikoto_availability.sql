CREATE TABLE IF NOT EXISTS anikoto_summary_snapshot (
  mal_id INTEGER PRIMARY KEY,
  sub_count INTEGER,
  dub_count INTEGER,
  changed_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS anikoto_verified_counts (
  mal_id INTEGER PRIMARY KEY,
  sub_count INTEGER,
  dub_count INTEGER,
  checked_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS anikoto_availability_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  summary_synced_at INTEGER,
  summary_lease_until INTEGER
);
INSERT OR IGNORE INTO anikoto_availability_state (id) VALUES (1);
CREATE TABLE IF NOT EXISTS anikoto_request_slots (
  requested_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS anikoto_request_slots_time_idx ON anikoto_request_slots(requested_at);
CREATE TABLE IF NOT EXISTS anikoto_background_slots (requested_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS anikoto_recent_refresh (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  started_at INTEGER NOT NULL
);
