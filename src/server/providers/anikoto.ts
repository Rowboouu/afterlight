import type { EpisodeAudioCounts, Source } from '@/lib/contracts'
import { after } from 'next/server'
import { getAnimeIdentity, type NewlyAiredEpisode } from '../catalog'
import { anikotoSummaryChangedSince, claimAnikotoRecentRefresh, takeAnikotoRequestSlot, writeVerifiedAnikotoCounts } from '../library/anikoto-availability'
import { readAnikotoCache, sqlite, writeAnikotoCache, type AnikotoCacheRow } from '../library/db'
import { hostedMode } from '../hosted/config'
import { claimHostedAnikotoRecentRefresh, getHostedEpisodeCache, getHostedEpisodeCaches, hostedSummaryChangedSince, saveHostedAnikotoCheck, takeHostedAnikotoRequestSlot } from '../hosted/anikoto'
import { readBoundedJson } from '../bounded-upstream'
import { parseSummaryPage, summaryFeedUrl, summaryPageSize } from './anikoto-summary-feed'

const searchUrl = 'https://anikototvapi.vercel.app/api/search?keyword='
const apiBase = 'https://anikotoapi.site/series/'
const timeoutMs = 10_000
const maxSearchResponseBytes = 512_000
const maxSeriesResponseBytes = 2_000_000
const cacheTtlMs = 5 * 60 * 1_000
const maxStaleMs = 24 * 60 * 60 * 1_000
const failureTtlMs = 15_000
const maxCacheEntries = 32
const maxTitles = 5
const maxRequests = 8
let seriesRetryAt = 0
let nextRecentRefreshAt = 0
const recentWindowMs = 48 * 60 * 60_000
const recentRetryMs = 10 * 60_000
const recentVerifiedRetryMs = 60 * 60_000
const recentAttempts = new Map<number, number>()
let recentRefresh: Promise<boolean> | undefined

interface ApiEpisode {
  number?: unknown
  embed_url?: { sub?: unknown; dub?: unknown }
}
interface EpisodeData { number: number; sub?: string; dub?: string }
interface SeriesCandidate { animeId: string; title: string; japaneseTitle: string }
interface CachedEpisodes { expiresAt: number; episodes: EpisodeData[] | undefined; refreshFailed?: boolean; unavailable?: boolean }
class AnikotoRateLimitError extends Error {}

const cache = new Map<number, CachedEpisodes>()
const pending = new Map<number, Promise<EpisodeData[] | undefined>>()
const storedReads = new Map<number, Promise<{ persisted: AnikotoCacheRow | undefined; summaryChanged: boolean }>>()

function validStoredEpisodes(value: unknown): EpisodeData[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out: EpisodeData[] = []
  for (const row of value) {
    if (!row || typeof row !== 'object') return undefined
    const item = row as EpisodeData
    if (!Number.isSafeInteger(item.number) || item.number < 1 ||
      (item.sub !== undefined && validEmbedUrl(item.sub, 'sub') !== item.sub) ||
      (item.dub !== undefined && validEmbedUrl(item.dub, 'dub') !== item.dub) || (!item.sub && !item.dub)) return undefined
    out.push(item)
  }
  return out.sort((a, b) => a.number - b.number)
}

function storedEpisodes(row: AnikotoCacheRow | undefined): EpisodeData[] | undefined {
  if (!row || !/^[1-9]\d{0,11}$/.test(row.seriesId)) return undefined
  try {
    return validStoredEpisodes(JSON.parse(row.episodesJson))
  } catch { return undefined }
}

function readLocalAnikotoEpisodes(animeId: number, malId?: number) {
  if (!canLookupAnikoto(animeId)) return undefined
  const row = readAnikotoCache(animeId)
  if (!row || (malId !== undefined && row.malId !== malId) || Date.now() - row.checkedAt >= maxStaleMs) return undefined
  return storedEpisodes(row)
}

export function readCachedAnikotoAudioCounts(animeId: number, malId?: number): EpisodeAudioCounts | undefined {
  const episodes = readLocalAnikotoEpisodes(animeId, malId)
  return episodes ? countEpisodeAudio(episodes) : undefined
}

/** Exact saved episode numbers, without refreshing the provider cache. */
export function readCachedAnikotoEpisodes(animeId: number, malId?: number): number[] | undefined {
  return readLocalAnikotoEpisodes(animeId, malId)?.map(episode => episode.number)
}

function countEpisodeAudio(episodes: EpisodeData[]): EpisodeAudioCounts {
  const sub = new Set<number>()
  const dub = new Set<number>()
  for (const episode of episodes) {
    if (episode.sub) sub.add(episode.number)
    if (episode.dub) dub.add(episode.number)
  }
  return { sub: sub.size, dub: dub.size }
}

function boundedCacheSet(key: number, value: CachedEpisodes) {
  cache.delete(key)
  cache.set(key, value)
  while (cache.size > maxCacheEntries) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

function validEmbedUrl(value: unknown, audio: 'sub' | 'dub'): string | undefined {
  if (typeof value !== 'string') return undefined
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.hostname !== 'megaplay.buzz' || url.port ||
      url.username || url.password || url.search || url.hash ||
      !new RegExp(`^/stream/s-2/\\d+/${audio}$`).test(url.pathname)) return undefined
    return url.href
  } catch { return undefined }
}

function normalizeTitle(value: string) {
  return value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function titleScore(candidate: SeriesCandidate, titles: string[]) {
  const names = [candidate.title, candidate.japaneseTitle].map(normalizeTitle).filter(Boolean)
  let score = 0
  for (const title of titles.map(normalizeTitle)) {
    if (!title) continue
    for (const name of names) {
      if (name === title) score = Math.max(score, 4)
      else if (name.includes(title) || title.includes(name)) score = Math.max(score, 2)
    }
  }
  return score
}

async function fetchJson(url: string, signal: AbortSignal, background = false): Promise<unknown> {
  signal.throwIfAborted()
  const isSeries = url.startsWith(apiBase)
  const usesSharedLimit = isSeries || background
  if (usesSharedLimit && (Date.now() < seriesRetryAt || !(hostedMode()
    ? await takeHostedAnikotoRequestSlot(Date.now(), background)
    : takeAnikotoRequestSlot(Date.now(), background)))) {
    throw new AnikotoRateLimitError('Anikoto episode lookup is rate-limited')
  }
  const response = await fetch(url, {
    signal,
    headers: { accept: 'application/json' },
    redirect: 'error',
  })
  if (usesSharedLimit && response.status === 429) {
    const retryAfter = response.headers.get('retry-after')
    const numeric = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1_000 : NaN
    const until = Number.isFinite(numeric) ? Date.now() + numeric : Date.parse(retryAfter ?? '')
    seriesRetryAt = Number.isFinite(until) ? Math.max(Date.now() + 1_000, until) : Date.now() + 120_000
    throw new AnikotoRateLimitError('Anikoto returned HTTP 429')
  }
  if (!response.ok) throw new Error(`Anikoto returned ${response.status}`)
  return readBoundedJson(response, isSeries ? maxSeriesResponseBytes : maxSearchResponseBytes, 'Anikoto response too large or invalid')
}

function parseCandidates(payload: unknown): SeriesCandidate[] {
  if (!payload || typeof payload !== 'object') return []
  const results = (payload as { results?: unknown }).results
  if (!results || typeof results !== 'object') return []
  const data = (results as { data?: unknown }).data
  if (!Array.isArray(data)) return []
  return data.flatMap((row): SeriesCandidate[] => {
    if (!row || typeof row !== 'object') return []
    const item = row as Record<string, unknown>
    const id = typeof item.animeId === 'number' ? String(item.animeId) : item.animeId
    if (typeof id !== 'string' || !/^[1-9]\d{0,11}$/.test(id) || typeof item.title !== 'string') return []
    return [{ animeId: id, title: item.title, japaneseTitle: typeof item.japaneseTitle === 'string' ? item.japaneseTitle : '' }]
  })
}

function parseVerifiedEpisodes(payload: unknown, malId: number): EpisodeData[] | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const data = (payload as { data?: unknown }).data
  if (!data || typeof data !== 'object') return undefined
  const details = data as { anime?: { mal_id?: unknown }; episodes?: unknown }
  const actual = details.anime?.mal_id
  const verified = (typeof actual === 'number' && Number.isSafeInteger(actual) && actual === malId) ||
    (typeof actual === 'string' && /^\d+$/.test(actual) && Number(actual) === malId)
  if (!verified || !Array.isArray(details.episodes)) return undefined
  const episodes = (details.episodes as ApiEpisode[]).flatMap((episode): EpisodeData[] => {
    if (!episode || typeof episode !== 'object') return []
    const number = episode.number
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) return []
    const sub = validEmbedUrl(episode.embed_url?.sub, 'sub')
    const dub = validEmbedUrl(episode.embed_url?.dub, 'dub')
    return sub || dub ? [{ number, sub, dub }] : []
  })
  episodes.sort((left, right) => left.number - right.number)
  return episodes
}

async function discoverEpisodes(animeId: number, signal: AbortSignal): Promise<{ seriesId: string; malId: number; episodes: EpisodeData[] } | undefined> {
  const identity = await getAnimeIdentity(animeId)
  if (!identity || !Number.isSafeInteger(identity.malId) || identity.malId < 1) return undefined
  const titles = [...new Set(identity.titles.filter(title => typeof title === 'string' && title.trim()).map(title => title.trim()))]
    .slice(0, maxTitles)
  if (!titles.length) return undefined

  let requests = 0
  let upstreamFailed = false
  const checked = new Set<string>()
  for (const title of titles) {
    if (requests >= maxRequests || signal.aborted) break
    let found: SeriesCandidate[]
    try {
      requests++
      found = parseCandidates(await fetchJson(`${searchUrl}${encodeURIComponent(title)}`, signal))
    } catch {
      upstreamFailed = true
      continue
    }
    const ordered = [...new Map(found.map(candidate => [candidate.animeId, candidate])).values()]
      .filter(candidate => !checked.has(candidate.animeId))
      .sort((a, b) => titleScore(b, [title]) - titleScore(a, [title]))
      .slice(0, Math.min(4, maxRequests - requests))
    // Name ranking only controls request order. The MAL id from the detail payload proves identity.
    for (const candidate of ordered) {
      if (requests >= maxRequests || signal.aborted) break
      checked.add(candidate.animeId)
      try {
        requests++
        const episodes = parseVerifiedEpisodes(await fetchJson(`${apiBase}${candidate.animeId}`, signal), identity.malId)
        if (episodes !== undefined) return { seriesId: candidate.animeId, malId: identity.malId, episodes }
      } catch { upstreamFailed = true }
    }
  }
  if (upstreamFailed || signal.aborted) throw new Error('Anikoto episode discovery was incomplete')
  return undefined
}

async function saveVerifiedEpisodes(animeId: number, malId: number, seriesId: string, episodes: EpisodeData[]) {
  const checkedAt = Date.now()
  if (hostedMode()) {
    await saveHostedAnikotoCheck(animeId, malId, seriesId, episodes, countEpisodeAudio(episodes), checkedAt)
    boundedCacheSet(animeId, { episodes, expiresAt: checkedAt + cacheTtlMs })
    return
  }
  sqlite.exec('BEGIN IMMEDIATE')
  try {
    writeAnikotoCache(animeId, malId, seriesId, episodes, checkedAt)
    writeVerifiedAnikotoCounts(malId, countEpisodeAudio(episodes), checkedAt)
    sqlite.exec('COMMIT')
  } catch (error) {
    sqlite.exec('ROLLBACK')
    throw error
  }
  boundedCacheSet(animeId, { episodes, expiresAt: checkedAt + cacheTtlMs })
}

/** Refresh recent airings after Home renders. A batch uses at most four shared request slots. */
export function refreshRecentlyAiredAnikoto(items: readonly NewlyAiredEpisode[]): Promise<boolean> {
  recentRefresh ??= checkRecentlyAiredAnikoto(items).finally(() => { recentRefresh = undefined })
  return recentRefresh
}

async function checkRecentlyAiredAnikoto(items: readonly NewlyAiredEpisode[]): Promise<boolean> {
  const now = Date.now()
  if (now < nextRecentRefreshAt || now < seriesRetryAt) return false

  const recent = new Map<number, { animeId: number; malId: number; episode: number; airedAt: number }>()
  for (const { anime, episode, airingAt } of items) {
    const airedAt = airingAt * 1000
    if (anime.malId && airedAt >= now - recentWindowMs && !recent.has(anime.id)) {
      recent.set(anime.id, { animeId: anime.id, malId: anime.malId, episode, airedAt })
    }
  }
  if (!recent.size) return false
  nextRecentRefreshAt = now + 120_000
  const hosted = hostedMode()
  if (!(hosted ? await claimHostedAnikotoRecentRefresh(now) : claimAnikotoRecentRefresh(now))) return false

  for (const [id, triedAt] of recentAttempts) if (now - triedAt >= recentRetryMs) recentAttempts.delete(id)
  const caches = hosted ? await getHostedEpisodeCaches([...recent.keys()]) : undefined
  const candidates = [...recent.values()].flatMap(item => {
    const row = hosted ? caches?.get(item.animeId) : readAnikotoCache(item.animeId)
    const saved = row?.malId === item.malId && /^[1-9]\d{0,11}$/.test(row.seriesId) ? row : undefined
    const checkedAt = saved?.checkedAt ?? 0
    const known = Boolean(storedEpisodes(saved)?.some(entry => entry.number === item.episode))
    const retryMs = known ? recentVerifiedRetryMs : recentRetryMs
    if (pending.has(item.animeId) || recentAttempts.has(item.animeId) ||
      now - checkedAt < cacheTtlMs || (checkedAt >= item.airedAt && now - checkedAt < retryMs)) return []
    return [{ ...item, known, checkedAt, seriesId: saved?.seriesId }]
  }).sort((a, b) => Number(a.known) - Number(b.known) || a.checkedAt - b.checkedAt)
  if (!candidates.length) return false

  const signal = AbortSignal.timeout(timeoutMs)
  const seriesByMalId = new Map<number, string>()
  let remaining = 4
  if (candidates.some(item => !item.seriesId)) {
    remaining--
    try {
      const payload = await fetchJson(`${summaryFeedUrl}?page=1&per_page=${summaryPageSize}`, signal, true)
      for (const row of parseSummaryPage(payload, 1).rows) {
        if (row.malId && !seriesByMalId.has(row.malId)) seriesByMalId.set(row.malId, String(row.providerId))
      }
    } catch (error) {
      if (error instanceof AnikotoRateLimitError) return false
    }
  }

  let refreshed = false
  for (const item of candidates) {
    if (!remaining || signal.aborted || Date.now() < seriesRetryAt) break
    const seriesId = seriesByMalId.get(item.malId) ?? item.seriesId
    if (!seriesId || !/^[1-9]\d{0,11}$/.test(seriesId) || pending.has(item.animeId)) continue
    remaining--
    let episodes: EpisodeData[] | undefined
    try {
      const payload = await fetchJson(`${apiBase}${seriesId}`, signal, true)
      episodes = parseVerifiedEpisodes(payload, item.malId)
    } catch (error) {
      if (error instanceof AnikotoRateLimitError) break
    }
    recentAttempts.set(item.animeId, now)
    if (episodes && !pending.has(item.animeId)) {
      await saveVerifiedEpisodes(item.animeId, item.malId, seriesId, episodes)
      refreshed = true
    }
  }
  return refreshed
}

function refreshEpisodes(animeId: number, persisted: AnikotoCacheRow | undefined, stale: EpisodeData[] | undefined) {
  const existing = pending.get(animeId)
  if (existing) return existing
  const request = (async () => {
    const deadline = AbortSignal.timeout(timeoutMs)
    let unavailable = false
    try {
      if (persisted && /^[1-9]\d{0,11}$/.test(persisted.seriesId)) {
        const episodes = parseVerifiedEpisodes(await fetchJson(`${apiBase}${persisted.seriesId}`, deadline), persisted.malId)
        if (episodes !== undefined) {
          await saveVerifiedEpisodes(animeId, persisted.malId, persisted.seriesId, episodes)
          return episodes
        }
      }
      const result = await discoverEpisodes(animeId, deadline)
      if (result) {
        await saveVerifiedEpisodes(animeId, result.malId, result.seriesId, result.episodes)
        return result.episodes
      }
    } catch { unavailable = true }
    finally { pending.delete(animeId) }
    boundedCacheSet(animeId, { episodes: stale, expiresAt: Date.now() + failureTtlMs, refreshFailed: true, unavailable })
    if (unavailable && !stale) throw new Error('Anikoto is temporarily unavailable')
    return stale
  })()
  pending.set(animeId, request)
  return request
}

async function loadEpisodes(animeId: number, waitForRefresh = false, requestedEpisode?: number): Promise<EpisodeData[] | undefined> {
  const now = Date.now()
  const cached = cache.get(animeId)
  // Watch source lookups can use a fresh process-local result directly. Detail
  // discovery opts into waitForRefresh and still checks the persisted summary
  // marker before reusing that result.
  if (!waitForRefresh && cached && cached.expiresAt > now &&
    (requestedEpisode === undefined || cached.episodes?.some(item => item.number === requestedEpisode))) return cachedEpisodes(cached)
  let read = storedReads.get(animeId)
  if (!read) {
    read = Promise.resolve().then(async () => {
      const persisted = hostedMode() ? await getHostedEpisodeCache(animeId) : readAnikotoCache(animeId)
      const summaryChanged = Boolean(persisted && (hostedMode()
        ? await hostedSummaryChangedSince(persisted.malId, persisted.checkedAt).catch(() => false)
        : anikotoSummaryChangedSince(persisted.malId, persisted.checkedAt)))
      return { persisted, summaryChanged }
    })
    storedReads.set(animeId, read)
    void read.finally(() => { if (storedReads.get(animeId) === read) storedReads.delete(animeId) }).catch(() => {})
  }
  const { persisted, summaryChanged } = await read
  const currentCached = cache.get(animeId)
  if (currentCached && currentCached.expiresAt > Date.now() && (!summaryChanged || currentCached.refreshFailed)) {
    const cachedAt = currentCached.expiresAt - (currentCached.refreshFailed ? failureTtlMs : cacheTtlMs)
    if (!persisted || persisted.checkedAt <= cachedAt) return cachedEpisodes(currentCached)
  }
  if (currentCached) cache.delete(animeId)

  const age = persisted ? now - persisted.checkedAt : Infinity
  const stored = age < maxStaleMs ? storedEpisodes(persisted) : undefined
  if (persisted && stored && age < cacheTtlMs && !summaryChanged) {
    if (!hostedMode()) writeVerifiedAnikotoCounts(persisted.malId, countEpisodeAudio(stored), persisted.checkedAt)
    boundedCacheSet(animeId, { episodes: stored, expiresAt: persisted.checkedAt + cacheTtlMs })
    return stored
  }
  const refresh = refreshEpisodes(animeId, persisted, stored)
  if (waitForRefresh || !stored || (requestedEpisode !== undefined && !stored.some(item => item.number === requestedEpisode))) return refresh
  if (hostedMode()) after(async () => { await refresh })
  return stored
}

function cachedEpisodes(cached: CachedEpisodes) {
  if (cached.unavailable && !cached.episodes) throw new Error('Anikoto is temporarily unavailable')
  return cached.episodes
}

export function canLookupAnikoto(animeId: number): boolean {
  return Number.isSafeInteger(animeId) && animeId > 0
}

export async function anikotoEpisodes(animeId: number, waitForRefresh = false): Promise<number[]> {
  if (!canLookupAnikoto(animeId)) return []
  const episodes = await loadEpisodes(animeId, waitForRefresh)
  return episodes?.map(episode => episode.number) ?? []
}

export async function anikotoSources(animeId: number, episode: number): Promise<Source[]> {
  if (!canLookupAnikoto(animeId) || !Number.isSafeInteger(episode) || episode < 1) return []
  const entries = await loadEpisodes(animeId, false, episode)
  const entry = entries?.find(item => item.number === episode)
  if (!entry) return []
  return (['sub', 'dub'] as const).flatMap<Source>(audio => {
    const url = entry[audio]
    return url ? [{
      id: `anikoto-${animeId}-${episode}-${audio}`,
      provider: 'remote',
      label: `Anikoto - ${audio === 'sub' ? 'Sub' : 'Dub'}`,
      type: 'embed',
      url,
      audio,
    }] : []
  })
}
