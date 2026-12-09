import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-sqlite';

let sqliteInstance: DatabaseSync | undefined;
let dbInstance: ReturnType<typeof drizzle> | undefined;

function getSqlite(): DatabaseSync {
  if (sqliteInstance) return sqliteInstance;
  const dbPath = resolve(/* turbopackIgnore: true */ process.env.ANIME_DB_PATH ?? resolve(process.cwd(), 'data/anime.sqlite'));
  mkdirSync(dirname(dbPath), { recursive: true });
  const client = new DatabaseSync(dbPath);
  client.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
  client.exec(readFileSync(resolve(process.cwd(), 'drizzle/0000_init.sql'), 'utf8'));
  client.exec(readFileSync(resolve(process.cwd(), 'drizzle/0001_anikoto_cache.sql'), 'utf8'));
  client.exec(readFileSync(resolve(process.cwd(), 'drizzle/0002_anikoto_availability.sql'), 'utf8'));
  sqliteInstance = client;
  return client;
}

function getDb() {
  if (!dbInstance) dbInstance = drizzle({ client: getSqlite() });
  return dbInstance;
}

// Keep the historical exports and synchronous call sites while deferring all
// file access until a local SQLite operation is actually requested.
export const sqlite = new Proxy({} as DatabaseSync, {
  get(_target, property) {
    const client = getSqlite();
    const value = Reflect.get(client, property, client) as unknown;
    return typeof value === 'function' ? value.bind(client) : value;
  },
})
export const db = new Proxy({} as ReturnType<typeof drizzle>, {
  get(_target, property) {
    const instance = getDb();
    const value = Reflect.get(instance, property, instance) as unknown;
    return typeof value === 'function' ? value.bind(instance) : value;
  },
})

export interface AnikotoCacheRow { malId: number; seriesId: string; episodesJson: string; checkedAt: number }
export function readAnikotoCache(animeId: number): AnikotoCacheRow | undefined {
  return sqlite.prepare('SELECT mal_id AS malId, series_id AS seriesId, episodes_json AS episodesJson, checked_at AS checkedAt FROM anikoto_cache WHERE anime_id = ?').get(animeId) as AnikotoCacheRow | undefined;
}
export function writeAnikotoCache(animeId: number, malId: number, seriesId: string, episodes: unknown[], now = Date.now()): void {
  sqlite.prepare('INSERT INTO anikoto_cache (anime_id, mal_id, series_id, episodes_json, checked_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(anime_id) DO UPDATE SET mal_id=excluded.mal_id, series_id=excluded.series_id, episodes_json=excluded.episodes_json, checked_at=excluded.checked_at, updated_at=excluded.updated_at')
    .run(animeId, malId, seriesId, JSON.stringify(episodes), now, now);
  sqlite.exec('DELETE FROM anikoto_cache WHERE anime_id IN (SELECT anime_id FROM anikoto_cache ORDER BY updated_at DESC LIMIT -1 OFFSET 500)');
}
