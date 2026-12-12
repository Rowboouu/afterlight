import type { Progress, Settings, Source } from "./contracts"

type WatchPayload = { sources: Source[]; episodes?: number[]; settings: Settings; progress: Progress | null; anivexaPending?: boolean }
type WatchData = WatchPayload & { episodes: number[] }

export type DeferredWatchData = { sources: Source[]; episodes: number[] }

export async function loadDeferredAnivexa(animeId: number, episode: number, signal: AbortSignal): Promise<DeferredWatchData> {
  const query = new URLSearchParams({ animeId: String(animeId), episode: String(episode), provider: "anivexa" })
  const response = await fetch(`/api/store/sources?${query}`, { signal })
  if (!response.ok) throw new Error("Could not load deferred sources")
  const data = await response.json() as { sources?: Source[]; episodes?: number[] }
  return { sources: data.sources ?? [], episodes: data.episodes ?? [] }
}

const lists = new Map<number, { episodes: number[]; expiresAt: number }>()
const listLifetime = 5 * 60_000
const maxLists = 32
let nextWatch: { animeId: number; episode: number; expiresAt: number; request: Promise<WatchData> } | undefined

export function readWatchEpisodes(animeId: number) {
  const stored = lists.get(animeId)
  if (stored && stored.expiresAt > Date.now()) return stored.episodes
  lists.delete(animeId)
}

export function rememberWatchEpisodes(animeId: number, episodes: number[]) {
  lists.delete(animeId)
  if (!episodes.length) return
  lists.set(animeId, { episodes, expiresAt: Date.now() + listLifetime })
  if (lists.size > maxLists) {
    const oldest = lists.keys().next()
    if (!oldest.done) lists.delete(oldest.value)
  }
}

async function fetchWatch(animeId: number, episode: number, signal: AbortSignal, episodes?: number[]): Promise<WatchData> {
  const cached = readWatchEpisodes(animeId)
  const known = episodes ?? (cached?.includes(episode) ? cached : undefined)
  const query = new URLSearchParams({ animeId: String(animeId), episode: String(episode) })
  query.set("deferAnivexa", "1")
  if (known) query.set("includeEpisodes", "0")
  const response = await fetch(`/api/store/watch?${query}`, { signal })
  if (!response.ok) throw new Error("Could not load episode")
  const data = await response.json() as WatchPayload
  if (!known && data.episodes) rememberWatchEpisodes(animeId, data.episodes)
  return { ...data, episodes: known ?? data.episodes ?? [] }
}

export function preloadWatch(animeId: number, episode: number, episodes?: number[]) {
  if (nextWatch?.animeId === animeId && nextWatch.episode === episode && nextWatch.expiresAt > Date.now()) return
  const request = fetchWatch(animeId, episode, AbortSignal.timeout(30_000), episodes)
  nextWatch = { animeId, episode, expiresAt: Date.now() + 30_000, request }
  void request.catch(() => {
    if (nextWatch?.request === request) nextWatch = undefined
  })
}

export function loadWatch(animeId: number, episode: number, signal: AbortSignal, episodes?: number[]) {
  const preload = nextWatch
  if (preload?.animeId === animeId && preload.episode === episode && preload.expiresAt > Date.now()) {
    nextWatch = undefined
    return preload.request
  }
  return fetchWatch(animeId, episode, signal, episodes)
}
