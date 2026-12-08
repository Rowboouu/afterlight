import { createHash } from "node:crypto"
import { lstatSync, realpathSync, readdirSync } from "node:fs"
import { basename, extname, isAbsolute, relative, resolve, sep } from "node:path"
import { sqlite } from "../library/db.ts"
import { getSettings, putSettings } from "../library/store.ts"
import type { VideoProvider } from "./types"

const allowed = new Set([".mp4", ".m4v", ".webm", ".mkv", ".mov"])
type IndexedFile = { id: string; anime_id: number; episode: number; path: string; extension: string; label: string }
const inside = (root: string, target: string) => {
  const path = relative(root, target)
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path)
}

function checkedPath(row: IndexedFile, root?: string) {
  if (!root || !allowed.has(row.extension)) return null
  try {
    const path = realpathSync(row.path)
    if (!inside(root, path) || !lstatSync(row.path).isFile() || extname(path).toLowerCase() !== row.extension) return null
    return { path, extension: row.extension, label: row.label }
  } catch {
    return null
  }
}

function libraryRoot() {
  try {
    const root = getSettings().directory
    return root && lstatSync(root).isDirectory() ? realpathSync(root) : undefined
  } catch {
    return undefined
  }
}

function rowsFor(animeId: number) {
  return sqlite.prepare("SELECT * FROM indexed_files WHERE anime_id = ? ORDER BY episode, label").all(animeId) as IndexedFile[]
}

export function getMediaPath(id: string) {
  if (!/^[a-f0-9]{64}$/.test(id)) return null
  const row = sqlite.prepare("SELECT * FROM indexed_files WHERE id = ?").get(id) as IndexedFile | undefined
  return row ? checkedPath(row, libraryRoot()) : null
}

export const localProvider: VideoProvider = {
  id: "local",
  label: "Local library",
  match: anime => rowsFor(anime.id).length > 0,
  episodes(anime) {
    const root = libraryRoot()
    return rowsFor(anime.id).filter(row => checkedPath(row, root)).map(row => row.episode)
  },
  healthy: () => Boolean(libraryRoot()),
  async resolve(anime, episode) {
    const root = libraryRoot()
    return rowsFor(anime.id).filter(row => row.episode === episode && checkedPath(row, root)).map(row => ({
      id: row.id, provider: "local", label: row.label, type: row.extension === ".webm" ? "webm" : "mp4",
      url: `/api/media/${row.id}`,
    }))
  },
}

function episodeFromName(name: string) {
  const withoutExtension = basename(name, extname(name))
  const explicit = /(?:^|[^a-z0-9])(?:s\d{1,2}[ ._-]*)?(?:episode|ep|e)[ ._#-]*(\d{1,5})(?=$|[^0-9])/i.exec(withoutExtension)
  const release = /\s-\s(\d{1,4})(?:v\d+)?(?=$|[ ._[(-])/i.exec(withoutExtension)
  return Number(explicit?.[1] ?? release?.[1]) || undefined
}

function taggedId(path: string) {
  const tag = [...path.matchAll(/\[anilist[ :_-]+(\d{1,9})\]/gi)].at(-1)
  return Number(tag?.[1]) || undefined
}

export function indexDirectory(directory: string, animeId?: number) {
  if (typeof directory !== "string" || !isAbsolute(directory) || directory.length > 1500) throw new Error("Enter an absolute library directory.")
  if (animeId !== undefined && (!Number.isSafeInteger(animeId) || animeId < 1)) throw new Error("Enter a positive anime ID.")
  let root: string
  try {
    if (!lstatSync(directory).isDirectory()) throw new Error()
    root = realpathSync(directory)
  } catch {
    throw new Error("The library directory is unavailable.")
  }

  const files: IndexedFile[] = []
  const unmatched: string[] = []
  const pending = [root]
  let scanned = 0
  let unmatchedCount = 0
  while (pending.length) {
    const folder = pending.pop()!
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (++scanned > 60_000) throw new Error("Choose a smaller library directory.")
      if (entry.isSymbolicLink()) continue
      const path = resolve(folder, entry.name)
      if (!inside(root, path)) continue
      if (entry.isDirectory()) {
        if (inside(root, realpathSync(path))) pending.push(path)
        continue
      }
      const extension = extname(path).toLowerCase()
      if (!entry.isFile() || !allowed.has(extension)) continue
      const rel = relative(root, path)
      const id = taggedId(`${basename(root)}${sep}${rel}`) ?? animeId
      const episode = episodeFromName(entry.name)
      if (!id || !episode) {
        unmatchedCount++
        if (unmatched.length < 200) unmatched.push(rel)
        continue
      }
      const mediaId = createHash("sha256").update(`${id}\0${episode}\0${path}`).digest("hex")
      files.push({ id: mediaId, anime_id: id, episode, path, extension, label: entry.name })
    }
  }
  const insert = sqlite.prepare("INSERT INTO indexed_files(id, anime_id, episode, path, extension, label) VALUES (?, ?, ?, ?, ?, ?)")
  sqlite.exec("BEGIN IMMEDIATE")
  try {
    sqlite.exec("DELETE FROM indexed_files")
    for (const file of files) insert.run(file.id, file.anime_id, file.episode, file.path, file.extension, file.label)
    putSettings({ ...getSettings(), directory: root })
    sqlite.exec("COMMIT")
  } catch (error) {
    sqlite.exec("ROLLBACK")
    throw error
  }
  return { files: files.length + unmatchedCount, matched: files.length, unmatched }
}
