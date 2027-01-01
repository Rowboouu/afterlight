CREATE TABLE IF NOT EXISTS playback_provider_disabled (
  provider_id TEXT PRIMARY KEY CHECK (length(provider_id) BETWEEN 1 AND 100 AND provider_id <> 'anivexa')
);
