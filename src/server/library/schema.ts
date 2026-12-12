import { integer, real, sqliteTable, text, primaryKey } from 'drizzle-orm/sqlite-core';

export const libraryEntries = sqliteTable('library_entries', {
  animeId: integer('anime_id').primaryKey(), animeJson: text('anime_json').notNull(), status: text('status'),
  favorite: integer('favorite').notNull().default(0), updatedAt: integer('updated_at').notNull(),
});
export const progress = sqliteTable('progress', {
  animeId: integer('anime_id').notNull(), episode: integer('episode').notNull(), animeJson: text('anime_json').notNull(),
  position: real('position').notNull(), duration: real('duration').notNull(), updatedAt: integer('updated_at').notNull(),
  revision: text('revision'),
}, table => [primaryKey({ columns: [table.animeId, table.episode] })]);
export const settings = sqliteTable('settings', { id: integer('id').primaryKey(), valueJson: text('value_json').notNull() });
export const configuredSources = sqliteTable('configured_sources', {
  id: text('id').primaryKey(), animeId: integer('anime_id').notNull(), episode: integer('episode').notNull(), valueJson: text('value_json').notNull(),
});
export const indexedFiles = sqliteTable('indexed_files', {
  id: text('id').primaryKey(), animeId: integer('anime_id').notNull(), episode: integer('episode').notNull(),
  path: text('path').notNull(), extension: text('extension').notNull(), label: text('label').notNull(),
});
