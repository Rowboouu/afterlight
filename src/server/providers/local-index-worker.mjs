import { createHash } from 'node:crypto'
import { opendir, realpath } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { basename, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'

const allowed = new Set(['.mp4', '.m4v', '.webm', '.mkv', '.mov'])
const inside = (root, target) => {
  const path = relative(root, target)
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)
}
function episodeFromName(name) {
  const withoutExtension = basename(name, extname(name))
  const explicit = /(?:^|[^a-z0-9])(?:s\d{1,2}[ ._-]*)?(?:episode|ep|e)[ ._#-]*(\d{1,5})(?=$|[^0-9])/i.exec(withoutExtension)
  const release = /\s-\s(\d{1,4})(?:v\d+)?(?=$|[ ._[(-])/i.exec(withoutExtension)
  return Number(explicit?.[1] ?? release?.[1]) || undefined
}
function taggedId(path) {
  const tag = [...path.matchAll(/\[anilist[ :_-]+(\d{1,9})\]/gi)].at(-1)
  return Number(tag?.[1]) || undefined
}

async function run() {
  const root = workerData.directory
  const files = [], unmatched = [], pending = [root]
  let scanned = 0, unmatchedCount = 0
  while (pending.length) {
    const logicalFolder = pending.pop()
    let folder
    try { folder = await realpath(logicalFolder) } catch (error) {
      if (logicalFolder === root || error.code !== 'ENOENT') throw error
      continue
    }
    if (!inside(root, folder)) continue
    for await (const entry of await opendir(folder)) {
      if (++scanned > 60_000) throw new Error('Choose a smaller library directory.')
      if (entry.isSymbolicLink()) continue
      const path = resolve(folder, entry.name)
      if (!inside(root, path)) continue
      if (entry.isDirectory()) {
        // Resolve again when popped, then enumerate the physical path. This
        // avoids traversing a junction swapped in after it was discovered.
        pending.push(path)
        continue
      }
      const extension = extname(path).toLowerCase()
      if (!entry.isFile() || !allowed.has(extension)) continue
      const rel = relative(root, path)
      const id = taggedId(`${basename(root)}${sep}${rel}`) ?? workerData.animeId
      const episode = episodeFromName(entry.name)
      if (!id || !episode || episode > 10_000) {
        unmatchedCount++
        if (unmatched.length < 200) unmatched.push(rel)
        continue
      }
      const mediaId = createHash('sha256').update(`${id}\0${episode}\0${path}`).digest('hex')
      files.push({ id: mediaId, anime_id: id, episode, path, extension, label: entry.name })
    }
  }
  const db = new DatabaseSync(workerData.dbPath)
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; BEGIN IMMEDIATE')
  try {
    db.exec('DELETE FROM indexed_files')
    const insert = db.prepare('INSERT INTO indexed_files(id, anime_id, episode, path, extension, label) VALUES (?, ?, ?, ?, ?, ?)')
    for (const file of files) insert.run(file.id, file.anime_id, file.episode, file.path, file.extension, file.label)
    const current = db.prepare('SELECT value_json FROM settings WHERE id = 1').get()
    const previous = current ? JSON.parse(current.value_json) : {}
    const settings = {
      quality: previous.quality ?? 'auto', speed: previous.speed ?? 1, subtitle: previous.subtitle ?? 'off',
      autoplay: previous.autoplay ?? false, autoNext: previous.autoNext ?? true, provider: previous.provider ?? 'local',
      directory: root, autoSkip: previous.autoSkip ?? false,
    }
    db.prepare('INSERT INTO settings(id, value_json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value_json = excluded.value_json').run(JSON.stringify(settings))
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  } finally { db.close() }
  return { files: files.length + unmatchedCount, matched: files.length, unmatched }
}

run().then(value => parentPort.postMessage(value), error => parentPort.postMessage({ error: error instanceof Error ? error.message : 'The library scan failed.' }))
