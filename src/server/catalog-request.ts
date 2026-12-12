import { readBoundedJson } from './bounded-upstream'

class UpstreamError extends Error {
  constructor(readonly status: number, readonly retryAfter: number) {
    super(`Metadata service returned ${status}`)
  }
}

const ANILIST = "https://graphql.anilist.co"
const JIKAN = "https://api.jikan.moe"
const THROTTLE = { [ANILIST]: 2100, [JIKAN]: 2100 }
const maxResponseBytes = 2_000_000
const nextRequest = new Map<string, number>()
const blockedUntil = new Map<string, number>()
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export async function request<T>(service: keyof typeof THROTTLE, path: string, body?: object): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const blocked = blockedUntil.get(service) ?? 0
    if (blocked > Date.now() + 1500) throw new UpstreamError(429, blocked - Date.now())
    const scheduled = Math.max(Date.now(), nextRequest.get(service) ?? 0, blocked)
    if (scheduled - Date.now() > 9000) throw new UpstreamError(429, 9000)
    nextRequest.set(service, scheduled + THROTTLE[service])
    if (scheduled > Date.now()) await sleep(scheduled - Date.now())
    if ((blockedUntil.get(service) ?? 0) > Date.now() + 100) throw new UpstreamError(429, 1500)

    try {
      const response = await fetch(service + path, {
        method: body ? "POST" : "GET",
        headers: body ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(5500),
        redirect: "error",
        cache: "no-store",
      })
      if (!response.ok) {
        const header = response.headers.get("retry-after")
        const retryAfter = header
          ? Math.max(0, Number.isFinite(Number(header)) ? Number(header) * 1000 : Date.parse(header) - Date.now())
          : 1200
        const delay = Number.isFinite(retryAfter) ? retryAfter : 1200
        if (response.status === 429) blockedUntil.set(service, Date.now() + delay)
        throw new UpstreamError(response.status, delay)
      }
      return await readBoundedJson(response, maxResponseBytes, 'Metadata service response too large') as T
    } catch (error) {
      if (attempt >= 1 || (error instanceof UpstreamError && (error.status < 429 || (error.status < 500 && error.status !== 429) || error.retryAfter > 1500))) throw error
      await sleep(error instanceof UpstreamError ? error.retryAfter : 300)
    }
  }
}

type CacheEntry = { value: unknown; expires: number; staleUntil: number }
const cache = new Map<string, CacheEntry>()
const pending = new Map<string, Promise<unknown>>()

export async function cached<T>(key: string, seconds: number, load: () => Promise<T>): Promise<T> {
  const saved = cache.get(key)
  if (saved && saved.expires > Date.now()) return saved.value as T
  const inFlight = pending.get(key)
  if (inFlight) return inFlight as Promise<T>
  const task = load().then(value => {
    if (cache.size >= 300) cache.delete(cache.keys().next().value!)
    cache.set(key, { value, expires: Date.now() + seconds * 1000, staleUntil: Date.now() + 3_600_000 })
    return value
  }).catch(error => {
    if (saved && saved.staleUntil > Date.now()) return saved.value as T
    throw error
  }).finally(() => pending.delete(key))
  pending.set(key, task)
  return task
}

export const notFoundUpstream = (error: unknown) => error instanceof UpstreamError && error.status === 404
export const graph = <T>(query: string, variables: object = {}) =>
  request<{ data?: T; errors?: { status?: number }[] }>(ANILIST, "", { query, variables }).then(result => {
    if (!result.data || result.errors?.length) throw new UpstreamError(result.errors?.[0]?.status ?? 502, 0)
    return result.data
  })
export const jikan = <T>(path: string) => request<T>(JIKAN, `/v4${path}`)
