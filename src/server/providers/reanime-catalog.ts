import { readBoundedJson } from '../bounded-upstream.ts'

const origin = 'https://reanime.cz'
const timeoutMs = 6_000
const maxResponseBytes = 512_000
const successTtlMs = 30 * 60_000
const noMatchTtlMs = 10 * 60_000
const errorTtlMs = 30_000
const maxCacheEntries = 256
const maxTitles = 6

type LookupResult = { slug: string; episodes: number[] } | null
type CacheEntry = { expiresAt: number; result: LookupResult; failed?: boolean }

const cache = new Map<number, CacheEntry>()
const pending = new Map<number, Promise<LookupResult>>()

export function canDiscoverReanime(animeId: number): boolean {
  return Number.isSafeInteger(animeId) && animeId > 0 && animeId < 1_000_000_000
}

/** Return only results already discovered in this process; callers may use this on Home. */
export function cachedReanimeEpisodes(animeId: number): number[] {
  if (!canDiscoverReanime(animeId)) return []
  const entry = cache.get(animeId)
  if (!entry || entry.expiresAt <= Date.now() || !entry.result) return []
  return [...entry.result.episodes]
}

function setCache(animeId: number, entry: CacheEntry) {
  cache.delete(animeId)
  cache.set(animeId, entry)
  while (cache.size > maxCacheEntries) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

async function getJson(path: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(new URL(path, origin), {
    headers: { accept: 'application/json' },
    cache: 'no-store',
    redirect: 'error',
    signal,
  })
  if (!response.ok) throw new Error('ReAnime catalog request failed')
  return readBoundedJson(response, maxResponseBytes, 'ReAnime catalog response too large')
}

function rowsFrom(payload: unknown): unknown[] | null {
  if (!payload || typeof payload !== 'object') return null
  const results = (payload as Record<string, unknown>).results
  return Array.isArray(results) ? results : null
}

function safeSlug(value: unknown): string | null {
  if (typeof value !== 'string' || value.length < 1 || value.length > 120) return null
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) ? value : null
}

function episodeNumbers(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null
  const numbers = new Set<number>()
  for (const row of value.slice(0, 2_000)) {
    if (!row || typeof row !== 'object') continue
    const number = (row as Record<string, unknown>).episode_number
    if (typeof number === 'number' && Number.isSafeInteger(number) && number > 0 && number <= 10_000) numbers.add(number)
  }
  return [...numbers].sort((a, b) => a - b)
}

async function discoverUncached(animeId: number, loadTitles: () => Promise<readonly string[]>): Promise<LookupResult> {
  const titles = [...new Set((await loadTitles())
    .filter((title): title is string => typeof title === 'string')
    .map(title => title.trim())
    .filter(title => title.length > 0 && title.length <= 160))].slice(0, maxTitles)
  if (!titles.length) throw new Error('No ReAnime search titles available')

  const signal = AbortSignal.timeout(timeoutMs)
  for (const title of titles) {
    const search = new URL('/api/v1/search', origin)
    search.searchParams.set('q', title)
    search.searchParams.set('limit', '30')
    const rows = rowsFrom(await getJson(`${search.pathname}${search.search}`, signal))
    if (!rows) throw new Error('Invalid ReAnime search response')

    const match = rows.find(row => {
      if (!row || typeof row !== 'object') return false
      return (row as Record<string, unknown>).anilist_id === animeId
    }) as Record<string, unknown> | undefined
    if (!match) continue

    const slug = safeSlug(match.anime_id)
    if (!slug) throw new Error('Invalid ReAnime catalog slug')
    const episodePayload = await getJson(`/api/v1/anime/${slug}/episodes?limit=2000`, signal)
    const episodeRows = episodePayload && typeof episodePayload === 'object'
      ? (episodePayload as Record<string, unknown>).data
      : null
    const episodes = episodeNumbers(episodeRows)
    if (!episodes) throw new Error('Invalid ReAnime episode response')
    return { slug, episodes }
  }
  return null
}

export async function discoverReanime(
  animeId: number,
  loadTitles: () => Promise<readonly string[]>,
): Promise<LookupResult> {
  if (!canDiscoverReanime(animeId)) return null
  const cached = cache.get(animeId)
  if (cached && cached.expiresAt > Date.now()) {
    if (cached.failed) throw new Error('ReAnime catalog unavailable')
    return cached.result
  }
  const existing = pending.get(animeId)
  if (existing) return existing

  const request = (async (): Promise<LookupResult> => {
    let result: LookupResult = null
    let failed = false
    try {
      result = await discoverUncached(animeId, loadTitles)
    } catch {
      failed = true
    }
    setCache(animeId, {
      expiresAt: Date.now() + (failed ? errorTtlMs : result ? successTtlMs : noMatchTtlMs),
      result,
      failed,
    })
    if (failed) throw new Error('ReAnime catalog unavailable')
    return result
  })()
  pending.set(animeId, request)
  try {
    return await request
  } finally {
    if (pending.get(animeId) === request) pending.delete(animeId)
  }
}
