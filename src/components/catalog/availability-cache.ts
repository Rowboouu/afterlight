import type { EpisodeAudioCounts } from "@/lib/contracts"

type CacheEntry = { counts?: EpisodeAudioCounts; expiresAt: number; retryAt: number }
type Listener = () => void
const STORAGE_KEY = "afterlight:episode-availability:v1"
const DEFAULT_TTL = 6 * 60 * 60 * 1000
const FAILURE_BACKOFF = 5 * 60 * 1000
const entries = new Map<string, CacheEntry>()
const listeners = new Set<Listener>()
const pending = new Map<string, { id: number; malId?: number }>()
const inFlight = new Set<string>()
const active = new Map<string, { id: number; malId?: number; consumers: number }>()
let timer: ReturnType<typeof setTimeout> | undefined
let refreshTimer: ReturnType<typeof setTimeout> | undefined
let storageLoaded = false
let visibilityInstalled = false

export function availabilityKey(id: number, malId?: number) {
  return `${id}:${malId ?? ""}`
}

function notify() { for (const listener of listeners) listener() }

function loadStorage() {
  if (storageLoaded) return
  storageLoaded = true
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    if (!saved) return
    const parsed: unknown = JSON.parse(saved)
    if (!parsed || typeof parsed !== "object") return
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value !== "object") continue
      const item = value as Partial<CacheEntry>
      if (typeof item.expiresAt !== "number" || (item.counts !== undefined && typeof item.counts !== "object")) continue
      entries.set(key, { counts: item.counts, expiresAt: item.expiresAt, retryAt: item.retryAt ?? 0 })
    }
  } catch { /* Storage can be disabled or unavailable. */ }
}

function persist() {
  try {
    const data: Record<string, CacheEntry> = {}
    for (const [key, entry] of entries) data[key] = entry
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
  } catch { /* Keep the in-memory cache when storage is unavailable or full. */ }
}

export function getAvailability(id: number, malId?: number) {
  if (typeof window !== "undefined") loadStorage()
  return entries.get(availabilityKey(id, malId))?.counts
}

export function subscribeAvailability(listener: Listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function revalidateActive() {
  if (typeof document === "undefined" || document.visibilityState !== "visible") return
  for (const [key, item] of active) {
    const entry = entries.get(key)
    if (!entry || (entry.expiresAt <= Date.now() && entry.retryAt <= Date.now())) requestAvailability(item.id, item.malId)
  }
  scheduleRefresh()
}

function scheduleRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer)
  const now = Date.now()
  const deadlines = [...active.keys()].map(key => {
    const entry = entries.get(key)
    return entry ? Math.max(entry.expiresAt, entry.retryAt) : now + 1000
  })
  if (!deadlines.length) { refreshTimer = undefined; return }
  refreshTimer = setTimeout(revalidateActive, Math.max(1000, Math.min(...deadlines) - now))
}

export function activateAvailability(id: number, malId?: number) {
  if (typeof window === "undefined") return () => {}
  const key = availabilityKey(id, malId)
  const item = active.get(key) ?? { id, malId, consumers: 0 }
  item.consumers++
  active.set(key, item)
  if (!visibilityInstalled) {
    document.addEventListener("visibilitychange", revalidateActive)
    visibilityInstalled = true
  }
  requestAvailability(id, malId)
  scheduleRefresh()
  return () => {
    item.consumers--
    if (item.consumers === 0) active.delete(key)
    scheduleRefresh()
  }
}

function schedule() {
  if (!timer) timer = setTimeout(() => { timer = undefined; void flush() }, 35)
}

export function requestAvailability(id: number, malId?: number) {
  if (typeof window === "undefined") return
  loadStorage()
  const key = availabilityKey(id, malId)
  const entry = entries.get(key)
  if (inFlight.has(key) || (entry && (entry.expiresAt > Date.now() || entry.retryAt > Date.now()))) return
  pending.set(key, { id, malId })
  schedule()
}

export function refreshAvailability(id: number, malId: number) {
  loadStorage()
  const keys = new Set([...entries.keys(), ...inFlight, availabilityKey(id, malId)])
  for (const key of keys) {
    if (!key.startsWith(`${id}:`)) continue
    const entry = entries.get(key)
    if (entry) entries.set(key, { ...entry, expiresAt: 0, retryAt: 0 })
    pending.set(key, { id, malId })
  }
  persist()
  schedule()
}

async function flush(): Promise<void> {
  const groups = new Map<number, Array<[string, { id: number; malId?: number }]>>()
  for (const pair of pending.entries()) {
    if (inFlight.has(pair[0])) continue
    const group = groups.get(pair[1].id) ?? []
    group.push(pair)
    groups.set(pair[1].id, group)
  }
  const batch = [...groups.values()].slice(0, 128)
  if (!batch.length) return
  const batchKeys = batch.flat()
  for (const group of batch) for (const [key] of group) { pending.delete(key); inFlight.add(key) }
  try {
    const ids = batch.map(group => {
      const selected = group.find(([, item]) => item.malId != null) ?? group[0]
      return selected[1].malId == null ? String(selected[1].id) : `${selected[1].id}:${selected[1].malId}`
    })
    const response = await fetch(`/api/availability?ids=${ids.join(",")}`)
    if (!response.ok) throw new Error(`Availability request failed: ${response.status}`)
    const data = await response.json() as { counts?: Record<string, EpisodeAudioCounts>; expiresAt?: number }
    const now = Date.now()
    const serverExpiry = data.expiresAt
    const responseExpired = typeof serverExpiry === "number" && serverExpiry <= now
    const expiresAt = responseExpired
      ? now + FAILURE_BACKOFF
      : typeof serverExpiry === "number" ? serverExpiry : now + DEFAULT_TTL
    const retryAt = responseExpired ? expiresAt : 0
    for (const group of batch) {
      const id = group[0][1].id
      const counts = data.counts?.[String(id)]
      for (const [key] of group) {
        // A detail check queued a newer read while this request was in flight.
        if (pending.has(key)) continue
        if (counts && typeof counts === "object") entries.set(key, { counts, expiresAt, retryAt })
        else entries.set(key, { counts: entries.get(key)?.counts, expiresAt: now + FAILURE_BACKOFF, retryAt: now + FAILURE_BACKOFF })
      }
    }
    persist()
    notify()
  } catch {
    const retryAt = Date.now() + FAILURE_BACKOFF
    for (const [key] of batchKeys) {
      if (pending.has(key)) continue
      const existing = entries.get(key)
      entries.set(key, { counts: existing?.counts, expiresAt: existing?.expiresAt ?? retryAt, retryAt })
    }
    persist()
  } finally {
    for (const [key] of batchKeys) inFlight.delete(key)
    scheduleRefresh()
  }
  if (pending.size) schedule()
}
