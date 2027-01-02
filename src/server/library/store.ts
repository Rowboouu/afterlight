import { randomUUID } from "node:crypto"
import { isIP } from "node:net"
import { isAbsolute } from "node:path"
import { and, desc, eq, isNull, lt, or } from "drizzle-orm"
import { db, sqlite } from "./db.ts"
import { configuredSources as sourceTable, libraryEntries, progress, settings } from "./schema.ts"
import type { ConfiguredSource, Item, LibraryEntry, LibraryFlags, LibraryStatus, Progress, Settings } from "@/lib/contracts"
import { youtubeVideoId } from "../../lib/youtube.ts"
import { isAnimeId } from "../../lib/anime-id.ts"
import { isSourcePreference } from "../../lib/source-preference.ts"

export const defaultSettings: Settings = {
  quality: "auto", speed: 1, subtitle: "off", autoplay: false, autoNext: true,
  provider: "local", directory: "", autoSkip: false,
}
const statuses = new Set<LibraryStatus>(["watching", "completed", "planned", "on-hold", "dropped"])
const validEpisode = (episode: number) => Number.isSafeInteger(episode) && episode >= 1 && episode <= 10_000
const shortText = (value: unknown, length: number) => typeof value === "string" && value.length <= length ? value : undefined
const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : undefined

function image(value: unknown) {
  if (typeof value !== "string" || value.length > 2500) return undefined
  if (["/big-buck-bunny-poster.jpg", "/big-buck-bunny-banner.png", "/namakura-gatana.jpg", "/taros-train.jpg"].includes(value)) return value
  try {
    const url = new URL(value)
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      ["s4.anilist.co", "cdn.myanimelist.net"].includes(url.hostname) ? url.href : undefined
  } catch {
    return undefined
  }
}

export function animeSnapshot(anime: Item): Item {
  const title = shortText(anime?.title, 500)
  if (!title?.trim() || !isAnimeId(anime.id) || !Array.isArray(anime.genres)) throw new Error("Invalid anime.")
  const labels = (values: unknown) => Array.isArray(values) ? values.slice(0, 30).filter(value => shortText(value, 160) !== undefined) as string[] : []
  return {
    id: anime.id, malId: finite(anime.malId), title, genres: labels(anime.genres),
    english: shortText(anime.english, 500), native: shortText(anime.native, 500), romaji: shortText(anime.romaji, 500),
    cover: image(anime.cover), banner: image(anime.banner), description: shortText(anime.description, 12_000),
    score: finite(anime.score), episodes: finite(anime.episodes), year: finite(anime.year),
    season: shortText(anime.season, 50), format: shortText(anime.format, 50), status: shortText(anime.status, 50),
    startDate: shortText(anime.startDate, 20), studios: labels(anime.studios),
  }
}

export function getLibrary(): { entries: LibraryEntry[]; history: Progress[] } {
  const entries = db.select().from(libraryEntries).orderBy(desc(libraryEntries.updatedAt)).all()
  return {
    entries: entries.map(row => ({ anime: JSON.parse(row.animeJson), status: (row.status ?? undefined) as LibraryStatus | undefined, favorite: Boolean(row.favorite), updatedAt: row.updatedAt })),
    history: getHistory(),
  }
}

export function getLibraryFlags(): LibraryFlags[] {
  const rows = db.select({ animeId: libraryEntries.animeId, status: libraryEntries.status, favorite: libraryEntries.favorite }).from(libraryEntries).all()
  return rows.map(row => ({ animeId: row.animeId, status: (row.status ?? undefined) as LibraryStatus | undefined, favorite: Boolean(row.favorite) }))
}

export function getSavedAnime(animeId: number): Item | undefined {
  const entry = db.select({ anime: libraryEntries.animeJson }).from(libraryEntries).where(eq(libraryEntries.animeId, animeId)).get()
  const saved = entry ?? db.select({ anime: progress.animeJson }).from(progress).where(eq(progress.animeId, animeId))
    .orderBy(desc(progress.updatedAt), progress.episode).get()
  return saved ? animeSnapshot(JSON.parse(saved.anime)) : undefined
}

function toProgress(row: typeof progress.$inferSelect): Progress {
  return { anime: JSON.parse(row.animeJson), episode: row.episode, position: row.position, duration: row.duration, updatedAt: row.updatedAt }
}

export function getHistory(limit?: number): Progress[] {
  const query = db.select().from(progress).orderBy(desc(progress.updatedAt), progress.animeId, progress.episode)
  return (limit === undefined ? query : query.limit(limit)).all().map(toProgress)
}

export type LibraryPageTab = "watchlist" | "favorites" | "history"
export type LibraryPageRequest = { tab: LibraryPageTab; status?: LibraryStatus | "all"; page: number; pageSize?: number }
export type LibraryPage = { items: (LibraryEntry | Progress)[]; total: number; page: number; pageSize: number }

/** Read only the latest episode for each series directly from SQLite. */
export function getRecentHistory(limit = 12): Progress[] {
  const boundedLimit = Math.max(1, Math.min(100, Math.floor(limit)))
  const rows = sqlite.prepare(`SELECT anime_json AS animeJson, episode, position, duration, updated_at AS updatedAt
    FROM progress AS p
    WHERE NOT EXISTS (
      SELECT 1 FROM progress AS newer
      WHERE (
        newer.anime_id = p.anime_id OR (
          json_extract(newer.anime_json, '$.malId') IS NOT NULL
          AND json_extract(p.anime_json, '$.malId') IS NOT NULL
          AND json_extract(newer.anime_json, '$.malId') = json_extract(p.anime_json, '$.malId')
        )
      ) AND (newer.updated_at > p.updated_at OR (newer.updated_at = p.updated_at AND (
        newer.anime_id < p.anime_id OR (newer.anime_id = p.anime_id AND newer.episode < p.episode)
      )))
    )
    ORDER BY p.updated_at DESC, p.anime_id, p.episode
    LIMIT ?`).all(boundedLimit) as { animeJson: string; episode: number; position: number; duration: number; updatedAt: number }[]
  return rows.map(row => ({ anime: JSON.parse(row.animeJson), episode: row.episode, position: row.position, duration: row.duration, updatedAt: row.updatedAt }))
}

export function getHomeWatchlist(statuses?: readonly LibraryStatus[]): Item[] {
  if (statuses?.length === 0) return []
  const predicate = statuses === undefined
    ? "status <> 'completed'"
    : `status IN (${statuses.map(() => "?").join(",")})`
  const rows = sqlite.prepare(`SELECT anime_json AS animeJson FROM library_entries
    WHERE ${predicate}
    ORDER BY updated_at DESC, anime_id LIMIT 12`).all(...(statuses ?? [])) as { animeJson: string }[]
  return rows.map(row => JSON.parse(row.animeJson) as Item)
}

export function getLibraryPage(request: LibraryPageRequest): LibraryPage {
  const pageSize = Math.max(1, Math.min(100, Math.floor(request.pageSize ?? 24)))
  const page = Math.max(1, Math.floor(request.page))
  const offset = (page - 1) * pageSize
  if (request.tab === "history") {
    const count = sqlite.prepare("SELECT COUNT(*) AS count FROM progress").get() as { count: number }
    const rows = sqlite.prepare(`SELECT anime_json AS animeJson, episode, position, duration, updated_at AS updatedAt
      FROM progress ORDER BY updated_at DESC, anime_id, episode LIMIT ? OFFSET ?`).all(pageSize, offset) as { animeJson: string; episode: number; position: number; duration: number; updatedAt: number }[]
    return { items: rows.map(row => ({ anime: JSON.parse(row.animeJson), episode: row.episode, position: row.position, duration: row.duration, updatedAt: row.updatedAt })), total: count.count, page, pageSize }
  }
  const filteredStatus = request.tab === "watchlist" && request.status && request.status !== "all" ? request.status : undefined
  const where = request.tab === "favorites" ? "favorite = 1" : filteredStatus ? "status = ? AND (status IS NOT NULL OR favorite = 1)" : "(status IS NOT NULL OR favorite = 1)"
  const params = filteredStatus ? [filteredStatus] : []
  const count = sqlite.prepare(`SELECT COUNT(*) AS count FROM library_entries WHERE ${where}`).get(...params) as { count: number }
  const rows = sqlite.prepare(`SELECT anime_json AS animeJson, status, favorite, updated_at AS updatedAt FROM library_entries WHERE ${where} ORDER BY updated_at DESC, anime_id LIMIT ? OFFSET ?`)
    .all(...params, pageSize, offset) as { animeJson: string; status: LibraryStatus | null; favorite: number; updatedAt: number }[]
  return { items: rows.map(row => ({ anime: JSON.parse(row.animeJson), status: row.status ?? undefined, favorite: Boolean(row.favorite), updatedAt: row.updatedAt })), total: count.count, page, pageSize }
}

export function validateLibraryChange(status?: LibraryStatus | null, favorite?: boolean) {
  if (status != null && !statuses.has(status) || favorite !== undefined && typeof favorite !== "boolean") throw new Error("Invalid library entry.")
}

export function putLibrary(item: Item, status?: LibraryStatus | null, favorite?: boolean) {
  const anime = animeSnapshot(item)
  validateLibraryChange(status, favorite)
  const key = eq(libraryEntries.animeId, anime.id)
  const previous = db.select().from(libraryEntries).where(key).get()
  const values = {
    animeJson: JSON.stringify(anime),
    status: status === undefined ? previous?.status ?? null : status,
    favorite: favorite === undefined ? previous?.favorite ?? 0 : Number(favorite),
    updatedAt: Date.now(),
  }
  if (values.status === null && !values.favorite) db.delete(libraryEntries).where(key).run()
  else db.insert(libraryEntries).values({ animeId: anime.id, ...values }).onConflictDoUpdate({ target: libraryEntries.animeId, set: values }).run()
}

export function validateProgress(episode: number, position: number, duration: number) {
  if (!validEpisode(episode) || !Number.isFinite(position) || !Number.isFinite(duration) || position < 0 || duration <= 0 || duration > 604800) throw new Error("Invalid playback progress.")
}

export function validateEpisodeStart(episode: number) {
  if (!validEpisode(episode)) throw new Error("Invalid playback progress.")
}

export function validateProgressRevision(revision: unknown): string | undefined {
  if (revision === undefined) return undefined
  if (typeof revision !== "string" || !/^\d{13}:[a-f0-9]{32}:\d{10}$/.test(revision) ||
      Number(revision.slice(0, 13)) > Date.now() + 60_000) throw new Error("Invalid playback revision.")
  return revision
}

export function putProgress(item: Item, episode: number, position: number, duration: number, revision?: string) {
  const anime = animeSnapshot(item)
  validateProgress(episode, position, duration)
  const values = { animeJson: JSON.stringify(anime), position: Math.min(position, duration), duration, updatedAt: Date.now() }
  const update = revision ? { ...values, revision } : values
  db.insert(progress).values({ animeId: anime.id, episode, ...update }).onConflictDoUpdate({
    target: [progress.animeId, progress.episode],
    set: update,
    setWhere: revision ? or(isNull(progress.revision), lt(progress.revision, revision)) : undefined,
  }).run()
}

export function recordEpisodeStart(item: Item, episode: number) {
  const anime = animeSnapshot(item)
  validateEpisodeStart(episode)
  const animeJson = JSON.stringify(anime)
  const now = Date.now()
  // A replay refreshes recency while retaining any measured playback position.
  db.insert(progress).values({ animeId: anime.id, episode, animeJson, position: 0, duration: 0, updatedAt: now })
    .onConflictDoUpdate({
      target: [progress.animeId, progress.episode], set: { updatedAt: now }, setWhere: lt(progress.updatedAt, now),
    }).run()
}

export function getProgress(animeId: number, episode: number): Progress | null {
  const row = db.select().from(progress).where(and(eq(progress.animeId, animeId), eq(progress.episode, episode))).get()
  return row ? toProgress(row) : null
}

export function deleteHistory(animeId?: number, episode?: number) {
  const where = animeId === undefined ? undefined : eq(progress.animeId, animeId)
  db.delete(progress).where(episode === undefined ? where : and(where, eq(progress.episode, episode))).run()
}

export function getSettings(): Settings {
  const row = db.select().from(settings).where(eq(settings.id, 1)).get()
  if (!row) return { ...defaultSettings }
  const saved = { ...JSON.parse(row.valueJson) }
  delete saved.theme
  const provider = saved.provider ?? defaultSettings.provider
  return { ...defaultSettings, ...saved, provider: isSourcePreference(provider) ? provider : "" }
}

export function validateSettings(input: Settings, hosted = false): Settings {
  const { quality, speed, subtitle, autoplay, autoNext, provider, directory, autoSkip } = input
  if (!isSourcePreference(provider, hosted)) throw new Error("Choose a supported default source.")
  if (!shortText(quality, 30) || typeof speed !== "number" || !Number.isFinite(speed) || speed < .25 || speed > 4 ||
    shortText(subtitle, 35) === undefined ||
    shortText(directory, 1500) === undefined || directory && !isAbsolute(directory) ||
    ![autoplay, autoNext, autoSkip].every(value => typeof value === "boolean")) {
    throw new Error("Invalid preferences. Use an absolute path for a local directory.")
  }
  return { quality, speed, subtitle, autoplay, autoNext, provider, directory, autoSkip }
}

export function putSettings(input: Settings): Settings {
  const saved = validateSettings(input)
  const valueJson = JSON.stringify(saved)
  db.insert(settings).values({ id: 1, valueJson }).onConflictDoUpdate({ target: settings.id, set: { valueJson } }).run()
  return saved
}

export function configuredSources(animeId?: number, episode?: number): ConfiguredSource[] {
  const condition = animeId === undefined ? undefined : eq(sourceTable.animeId, animeId)
  const rows = db.select().from(sourceTable)
    .where(episode === undefined ? condition : and(condition, eq(sourceTable.episode, episode)))
    .orderBy(sourceTable.animeId, sourceTable.episode).all()
  return rows.map(row => JSON.parse(row.valueJson) as ConfiguredSource)
}

export function addConfiguredSource(input: ConfiguredSource) {
  const { animeId, episode, label, type, url, quality, audio, subtitles, intro, outro } = input
  if (!isAnimeId(animeId) || !validEpisode(episode) || !shortText(label, 150)?.trim() || !["hls", "mp4", "webm", "youtube"].includes(type) ||
    quality !== undefined && shortText(quality, 40) === undefined || audio !== undefined && shortText(audio, 60) === undefined) throw new Error("Invalid source details.")
  const youtubeId = type === "youtube" && typeof url === "string" ? youtubeVideoId(url) : undefined
  if (type === "youtube" && !youtubeId) throw new Error("Enter a YouTube video URL.")
  if (type !== "youtube" && !publicVideoUrl(url)) throw new Error("Enter a public HTTP(S) source URL without credentials.")
  if (subtitles !== undefined && (!Array.isArray(subtitles) || subtitles.length > 20 || subtitles.some(track =>
    !track || !shortText(track.label, 150) || !shortText(track.language, 35) ||
    track.type !== undefined && !["srt", "vtt", "ass"].includes(track.type) || !publicVideoUrl(track.url)))) {
    throw new Error("Invalid subtitle track.")
  }
  for (const segment of [intro, outro]) {
    if (segment !== undefined && (!segment || !Number.isFinite(segment.start) || !Number.isFinite(segment.end) || segment.start < 0 || segment.end <= segment.start)) throw new Error("Invalid skip timestamps.")
  }
  const id = input.id === undefined ? randomUUID() : input.id
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/i.test(id)) throw new Error("Invalid source ID.")
  const source: ConfiguredSource = { id, animeId, episode, label, type, url: youtubeId ? `https://www.youtube.com/watch?v=${youtubeId}` : url, quality, audio, subtitles, intro, outro }
  const values = { animeId, episode, valueJson: JSON.stringify(source) }
  db.insert(sourceTable).values({ id, ...values }).onConflictDoUpdate({ target: sourceTable.id, set: values }).run()
  return source
}

export function removeConfiguredSource(id: string) {
  db.delete(sourceTable).where(eq(sourceTable.id, id)).run()
}

function publicVideoUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 2500) return false
  try {
    const url = new URL(value)
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "")
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || !host ||
      [...url.searchParams.keys()].some(key => /token|signature|(?:^|[-_])auth|api[-_]?key|credential|password|^sig$|^policy$|^key-pair-id$/i.test(key))) return false
    if (isIP(host) === 6) return /^[23][0-9a-f]{3}:/i.test(host)
    if (isIP(host) === 4) {
      const [a, b] = host.split(".").map(Number)
      return a > 0 && a < 224 && a !== 10 && a !== 127 && !(a === 169 && b === 254) &&
        !(a === 172 && b >= 16 && b <= 31) && !(a === 192 && (b === 0 || b === 168)) &&
        !(a === 100 && b >= 64 && b <= 127) && !(a === 198 && (b === 18 || b === 19))
    }
    return host.includes(".") && !/\.(?:localhost|local|internal|home|lan)$/.test(host)
  } catch {
    return false
  }
}
