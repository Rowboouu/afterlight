import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeLocalDatabase } from '../src/server/library/db.ts';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = resolve(process.env.ANIME_DB_PATH ?? resolve(root, 'data', 'anime.sqlite'));
mkdirSync(dirname(dbPath), { recursive: true });
const db = new DatabaseSync(dbPath);
try {
  initializeLocalDatabase(db, root);
} finally {
  db.close();
}
console.log(`Initialized ${dbPath}`);
