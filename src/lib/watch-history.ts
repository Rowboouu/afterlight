import type { Progress } from "./contracts"

export const watchHistoryUpdatedEvent = "afterlight:history-updated"

let changed = false

export function hasWatchHistoryChanged() {
  return changed
}

export function notifyWatchHistoryChanged() {
  changed = true
  window.dispatchEvent(new Event(watchHistoryUpdatedEvent))
}

export function mostRecentPerAnime(history: readonly Progress[], limit = Infinity): Progress[] {
  const animeIds = new Set<number>()
  const malIds = new Set<number>()
  const recent: Progress[] = []
  for (const entry of history) {
    if (recent.length >= limit) break
    const { id, malId } = entry.anime
    const alreadyIncluded = animeIds.has(id) || (malId != null && malIds.has(malId))
    animeIds.add(id)
    if (malId != null) malIds.add(malId)
    if (!alreadyIncluded) recent.push(entry)
  }
  return recent
}
