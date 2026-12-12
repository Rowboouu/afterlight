import { constants, lstatSync, realpathSync } from "node:fs"
import { lstat, open, realpath, stat } from "node:fs/promises"
import { Worker } from "node:worker_threads"
import { extname, isAbsolute, relative, resolve, sep } from "node:path"
import { sqlite } from "../library/db.ts"
import { getSettings } from "../library/store.ts"
import type { VideoProvider } from "./types"

const allowed = new Set([".mp4", ".m4v", ".webm", ".mkv", ".mov"])
type IndexedFile = { id: string; anime_id: number; episode: number; path: string; extension: string; label: string }
const inside = (root: string, target: string) => {
  const path = relative(root, target)
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path)
}
function libraryRoot() {
  try {
    const root = getSettings().directory
    return root && lstatSync(root).isDirectory() ? realpathSync(root) : undefined
  } catch { return undefined }
}

async function checkedIndexedPath(row: IndexedFile, root: string) {
  if (!allowed.has(row.extension) || !inside(root, row.path)) return undefined
  try {
    const path = await realpath(row.path)
    return inside(root, path) && extname(path).toLowerCase() === row.extension && (await lstat(row.path)).isFile() ? path : undefined
  } catch { return undefined }
}

/** Open once, then validate the opened object against the resolved path and root. */
export async function openMediaFile(id: string) {
  if (!/^[a-f0-9]{64}$/.test(id)) return null
  const row = sqlite.prepare("SELECT * FROM indexed_files WHERE id = ?").get(id) as IndexedFile | undefined
  const root = libraryRoot()
  if (!row || !root || !allowed.has(row.extension)) return null
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    const path = await checkedIndexedPath(row, root)
    if (!path) return null
    const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
    handle = await open(/* turbopackIgnore: true */ path, flags)
    const opened = await handle.stat({ bigint: true })
    if (!opened.isFile() || opened.size > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Invalid media file")
    const resolved = await checkedIndexedPath(row, root)
    if (!resolved || resolved !== path) throw new Error("Outside library")
    const current = await stat(/* turbopackIgnore: true */ resolved, { bigint: true })
    // Compare stable file identity after resolving all symlinks/junctions. This
    // catches replacement between open and validation; subsequent name swaps
    // cannot redirect reads because the stream uses this already-open handle.
    // Some Windows filesystems report ino=0, which is not a usable identity.
    // Fail closed there instead of treating two unrelated paths as equivalent.
    if (!current.isFile() || opened.ino === 0n || current.dev !== opened.dev || current.ino !== opened.ino) throw new Error("File changed")
    return { handle, size: Number(opened.size), extension: row.extension }
  } catch {
    await handle?.close().catch(() => {})
    return null
  }
}

export const localProvider: VideoProvider = {
  id: "local", label: "Local library",
  match: anime => Boolean(sqlite.prepare("SELECT 1 FROM indexed_files WHERE anime_id = ? LIMIT 1").get(anime.id)),
  async episodes(anime) {
    const root = libraryRoot()
    if (!root) return []
    const rows = sqlite.prepare("SELECT * FROM indexed_files WHERE anime_id = ? ORDER BY episode").all(anime.id) as IndexedFile[]
    const available = new Set<number>()
    for (let offset = 0; offset < rows.length; offset += 16) {
      await Promise.all(rows.slice(offset, offset + 16).map(async row => {
        if (!available.has(row.episode) && await checkedIndexedPath(row, root)) available.add(row.episode)
      }))
    }
    return [...available].sort((a, b) => a - b)
  },
  healthy: () => Boolean(libraryRoot()),
  async resolve(anime, episode) {
    const root = libraryRoot()
    if (!root) return []
    const rows = sqlite.prepare("SELECT * FROM indexed_files WHERE anime_id = ? AND episode = ? ORDER BY label").all(anime.id, episode) as IndexedFile[]
    const sources = []
    for (const row of rows) {
      if (await checkedIndexedPath(row, root)) {
        sources.push({ id: row.id, provider: "local", label: row.label, type: row.extension === ".webm" ? "webm" as const : "mp4" as const, url: `/api/media/${row.id}` })
        if (sources.length === 5) break
      }
    }
    return sources
  },
}

type ScanResult = { files: number; matched: number; unmatched: string[] }
let scanInProgress = false
function scan(directory: string, animeId: number | undefined, dbPath: string): Promise<ScanResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./local-index-worker.mjs", import.meta.url), { workerData: { directory, animeId, dbPath } })
    worker.once("message", (message: ScanResult | { error: string }) => {
      if ("error" in message) reject(new Error(message.error)); else resolve(message)
    })
    worker.once("error", reject)
    worker.once("exit", () => reject(new Error("The library scan failed.")))
  })
}

export async function indexDirectory(directory: string, animeId?: number) {
  if (typeof directory !== "string" || !isAbsolute(directory) || directory.length > 1500) throw new Error("Enter an absolute library directory.")
  if (animeId !== undefined && (!Number.isSafeInteger(animeId) || animeId < 1)) throw new Error("Enter a positive anime ID.")
  const root = await realpath(directory).catch(() => { throw new Error("The library directory is unavailable.") })
  if (!(await stat(root).then(result => result.isDirectory()).catch(() => false))) throw new Error("The library directory is unavailable.")
  // Ensure DB setup has completed before handing the DB path to the worker.
  getSettings()
  const dbPath = resolve(/* turbopackIgnore: true */ process.env.ANIME_DB_PATH ?? resolve(process.cwd(), "data/anime.sqlite"))
  if (scanInProgress) throw new Error("A library scan is already in progress.")
  scanInProgress = true
  try {
    return await scan(root, animeId, dbPath)
  } finally {
    scanInProgress = false
  }
}
