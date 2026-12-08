import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-sqlite';

const dbPath = resolve(/* turbopackIgnore: true */ process.env.ANIME_DB_PATH ?? resolve(process.cwd(), 'data/anime.sqlite'));
mkdirSync(dirname(dbPath), { recursive: true });
export const sqlite = new DatabaseSync(dbPath);
sqlite.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
sqlite.exec(readFileSync(resolve(process.cwd(), 'drizzle/0000_init.sql'), 'utf8'));
sqlite.exec(readFileSync(resolve(process.cwd(), 'drizzle/0001_anikoto_cache.sql'), 'utf8'));
sqlite.exec(readFileSync(resolve(process.cwd(), 'drizzle/0002_anikoto_availability.sql'), 'utf8'));
export const db = drizzle({ client: sqlite });

export interface AnikotoCacheRow { malId: number; seriesId: string; episodesJson: string; checkedAt: number }
export function readAnikotoCache(animeId: number): AnikotoCacheRow | undefined {
  return sqlite.prepare('SELECT mal_id AS malId, series_id AS seriesId, episodes_json AS episodesJson, checked_at AS checkedAt FROM anikoto_cache WHERE anime_id = ?').get(animeId) as AnikotoCacheRow | undefined;
}
export function writeAnikotoCache(animeId: number, malId: number, seriesId: string, episodes: unknown[], now = Date.now()): void {
  sqlite.prepare('INSERT INTO anikoto_cache (anime_id, mal_id, series_id, episodes_json, checked_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(anime_id) DO UPDATE SET mal_id=excluded.mal_id, series_id=excluded.series_id, episodes_json=excluded.episodes_json, checked_at=excluded.checked_at, updated_at=excluded.updated_at')
    .run(animeId, malId, seriesId, JSON.stringify(episodes), now, now);
  sqlite.exec('DELETE FROM anikoto_cache WHERE anime_id IN (SELECT anime_id FROM anikoto_cache ORDER BY updated_at DESC LIMIT -1 OFFSET 500)');
}
