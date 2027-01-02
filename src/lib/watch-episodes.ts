import type { Progress, ProviderLookup, Settings, Source, SourceAvailability } from "./contracts"

type SourceUpdate = { sources: Source[]; status: SourceAvailability; anikotoPending: boolean; pendingProviders: string[]; providerLookups: ProviderLookup[] }
type WatchData = SourceUpdate & { settings: Settings; progress: Progress | null; anivexaPending: boolean; serverTime: number; receivedAt: number }
type WatchRequest = {
  initial: Promise<WatchData>
  completion: Promise<SourceUpdate>
  onSources: (listener: (update: SourceUpdate) => void) => () => void
}
type WatchMessage = ({ type: "initial" } & Omit<WatchData, "receivedAt">) | ({ type: "sources" } & SourceUpdate)

export type DeferredWatchData = { sources: Source[]; episodes: number[] }

export async function loadDeferredAnivexa(animeId: number, episode: number, signal: AbortSignal): Promise<DeferredWatchData> {
  const query = new URLSearchParams({ animeId: String(animeId), episode: String(episode), provider: "anivexa" })
  const response = await fetch(`/api/store/sources?${query}`, { signal })
  if (!response.ok) throw new Error("Could not load deferred sources")
  const data = await response.json() as { sources?: Source[]; episodes?: number[] }
  return { sources: data.sources ?? [], episodes: data.episodes ?? [] }
}

const availability = new Map<number, { episodes: number[]; expiresAt: number; waitedForRefresh: boolean }>()
const maxLists = 32
let nextWatch: { animeId: number; episode: number; expiresAt: number; request: WatchRequest } | undefined

export function invalidateWatchPreload() {
  nextWatch = undefined
}

export async function loadEpisodeAvailability(animeId: number, signal: AbortSignal, { refresh = false, waitForRefresh = false } = {}): Promise<number[]> {
  signal.throwIfAborted()
  const saved = availability.get(animeId)
  if (!refresh && saved && saved.expiresAt > Date.now() && (!waitForRefresh || saved.waitedForRefresh)) return saved.episodes
  const query = new URLSearchParams({ animeId: String(animeId), withStatus: "1" })
  if (waitForRefresh) query.set("waitForRefresh", "1")
  const response = await fetch(`/api/store/episodes?${query}`, { signal })
  if (!response.ok) throw new Error('Could not check episode availability')
  const { episodes, status } = await response.json() as { episodes: unknown; status?: SourceAvailability }
  if (status === "unavailable") throw new Error("Episode availability is temporarily unavailable")
  if (!Array.isArray(episodes)) throw new Error('Invalid episode list')
  const numbers = episodes.filter(number => Number.isSafeInteger(number) && number >= 1 && number <= 10_000)
  availability.delete(animeId)
  availability.set(animeId, { episodes: numbers, expiresAt: Date.now() + 30_000, waitedForRefresh: waitForRefresh })
  if (availability.size > maxLists) {
    const oldest = availability.keys().next()
    if (!oldest.done) availability.delete(oldest.value)
  }
  return numbers
}

function fetchWatch(animeId: number, episode: number, signal: AbortSignal): WatchRequest {
  const initial = Promise.withResolvers<WatchData>()
  let latest: SourceUpdate | undefined
  let listener: ((update: SourceUpdate) => void) | undefined
  const completion = (async () => {
    const query = new URLSearchParams({ animeId: String(animeId), episode: String(episode), stream: "1" })
    const response = await fetch(`/api/store/watch?${query}`, { signal })
    if (!response.ok || !response.body) throw new Error("Could not load episode")
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ""
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) throw new Error("Episode source lookup was interrupted")
        buffer += value
        for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
          const message = JSON.parse(buffer.slice(0, end)) as WatchMessage
          buffer = buffer.slice(end + 1)
          if (message.type === "initial") {
            initial.resolve({ ...message, receivedAt: performance.now() })
            if (message.status !== "pending") return message
          } else if (message.status === "pending") {
            latest = message
            listener?.(message)
          } else {
            latest = undefined
            return message
          }
        }
      }
    } finally {
      void reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  })()
  void completion.catch(initial.reject)
  return {
    initial: initial.promise,
    completion,
    onSources(next) {
      listener = next
      if (latest) next(latest)
      return () => { if (listener === next) listener = undefined }
    },
  }
}

export function preloadWatch(animeId: number, episode: number) {
  if (nextWatch?.animeId === animeId && nextWatch.episode === episode && nextWatch.expiresAt > Date.now()) return
  const request = fetchWatch(animeId, episode, AbortSignal.timeout(30_000))
  nextWatch = { animeId, episode, expiresAt: Date.now() + 30_000, request }
  void request.initial.catch(() => {
    if (nextWatch?.request === request) nextWatch = undefined
  })
}

export function loadWatch(animeId: number, episode: number, signal: AbortSignal) {
  const preload = nextWatch
  if (preload?.animeId === animeId && preload.episode === episode && preload.expiresAt > Date.now()) {
    nextWatch = undefined
    return preload.request
  }
  return fetchWatch(animeId, episode, signal)
}
