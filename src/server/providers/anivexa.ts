import type { Item, Source } from '@/lib/contracts'
import { FLIXCLOUD_EMBED_HOST, flixCloudEmbedUrl } from '@/lib/community-embed'
import type { VideoProvider } from './types'
import { hostedMode } from '../hosted/config'

type Upstream = 'reanime' | 'animegg'
type Audio = 'sub' | 'dub'
type EpisodeList = number[]

const timeoutMs = 6_000
const deferredResolveTimeoutMs = 50_000
const maxResponseBytes = 512_000
const successTtlMs = 60_000
const failureTtlMs = 12_000
const cache = new Map<string, { expiresAt: number; episodes: EpisodeList }>()
const pending = new Map<string, Promise<EpisodeList>>()

function configuration() {
  const rawOrigin = process.env.AFTERLIGHT_ANIVEXA_ORIGIN?.trim()
  const rawHosts = process.env.AFTERLIGHT_ANIVEXA_MEDIA_HOSTS?.trim()
  const rawProviders = process.env.AFTERLIGHT_ANIVEXA_PROVIDERS?.trim()
  if (!rawOrigin || !rawHosts) return undefined
  try {
    const origin = new URL(rawOrigin)
    const secure = origin.protocol === 'https:'
    const localHttp = origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && !hostedMode()
    if ((!secure && !localHttp) || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) return undefined
    const mediaHosts = new Set(rawHosts.split(',').map(host => host.trim().toLowerCase()).filter(Boolean))
    if (!mediaHosts.size || [...mediaHosts].some(host => host.includes('/') || host.includes(':') || host === '*' || host === '.')) return undefined
    const providers = (rawProviders || 'reanime').split(',').map(value => value.trim().toLowerCase())
    if (!providers.length || providers.some(value => value !== 'reanime' && value !== 'animegg')) return undefined
    return { origin, mediaHosts, providers: [...new Set(providers)] as Upstream[] }
  } catch { return undefined }
}

function validAnimeId(id: number) {
  return Number.isSafeInteger(id) && id > 0 && id < 1_000_000_000
}

function boundedCacheSet(key: string, value: { expiresAt: number; episodes: EpisodeList }) {
  cache.delete(key)
  cache.set(key, value)
  while (cache.size > 64) {
    const oldest = cache.keys().next().value
    if (!oldest) break
    cache.delete(oldest)
  }
}

/** Return only in-process listings; Home must never trigger provider discovery. */
export function cachedAnivexaEpisodes(animeId: number): number[] {
  const config = configuration()
  if (!config || !validAnimeId(animeId)) return []
  const now = Date.now()
  const found = config.providers.flatMap(upstream => {
    const entry = cache.get(`${config.origin.origin}:${upstream}:${animeId}`)
    return entry && entry.expiresAt > now ? entry.episodes : []
  })
  return [...new Set(found)].sort((a, b) => a - b)
}

function episodeNumbers(value: unknown): EpisodeList {
  const result: EpisodeList = []
  if (!Array.isArray(value)) return result
  for (const row of value.slice(0, 2_000)) {
    if (!row || typeof row !== 'object') continue
    const item = row as { number?: unknown }
    const number = item.number
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1 || number > 10_000) continue
    result.push(number)
  }
  return result
}

async function readJson(url: URL, timeout = timeoutMs, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(url, {
    signal: signal ? AbortSignal.any([AbortSignal.timeout(timeout), signal]) : AbortSignal.timeout(timeout),
    headers: { accept: 'application/json' },
    cache: 'no-store',
    redirect: 'error',
  })
  if (!response.ok) throw new Error('Anivexa request failed')
  const declaredLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(declaredLength) && declaredLength > maxResponseBytes) throw new Error('Anivexa response too large')
  const body = await response.text()
  if (body.length > maxResponseBytes) throw new Error('Anivexa response too large')
  return JSON.parse(body) as unknown
}

async function discover(config: NonNullable<ReturnType<typeof configuration>>, upstream: Upstream, animeId: number): Promise<EpisodeList> {
  const key = `${config.origin.origin}:${upstream}:${animeId}`
  const cached = cache.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.episodes
  const inFlight = pending.get(key)
  if (inFlight) return inFlight
  const request = (async () => {
    let episodes: EpisodeList = []
    let success = false
    try {
      const endpoint = new URL(`/episodes/${upstream}/${animeId}`, config.origin)
      endpoint.searchParams.set('map', 'false')
      const payload = await readJson(endpoint)
      if (payload && typeof payload === 'object') {
        const upstreamData = (payload as Record<string, unknown>)[upstream]
        const data = upstreamData && typeof upstreamData === 'object' ? upstreamData as Record<string, unknown> : undefined
        const episodeData = data?.episodes && typeof data.episodes === 'object' ? data.episodes as Record<string, unknown> : undefined
        if (episodeData) {
          episodes = [...episodeNumbers(episodeData.sub), ...episodeNumbers(episodeData.dub)]
          success = true
        }
      }
    } catch { /* upstream errors are represented as an empty result */ }
    boundedCacheSet(key, { expiresAt: Date.now() + (success ? successTtlMs : failureTtlMs), episodes })
    return episodes
  })()
  pending.set(key, request)
  try { return await request } finally { pending.delete(key) }
}

function mediaUrl(value: unknown, hosts: Set<string>): URL | undefined {
  if (typeof value !== 'string' || value.length > 2_048) return undefined
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !hosts.has(url.hostname)) return undefined
    return url
  } catch { return undefined }
}

function streamType(value: unknown, url: URL): Source['type'] | undefined {
  const declared = typeof value === 'string' ? value.toLowerCase() : ''
  const path = url.pathname.toLowerCase()
  if (declared === 'hls' || declared === 'm3u8' || (!declared && path.endsWith('.m3u8'))) return 'hls'
  if (declared === 'mp4' || (!declared && path.endsWith('.mp4'))) return 'mp4'
  if (declared === 'webm' || (!declared && path.endsWith('.webm'))) return 'webm'
  return undefined
}

function sources(payload: unknown, upstream: Upstream, animeId: number, episode: number, audio: Audio, hosts: Set<string>): Source[] {
  if (!payload || typeof payload !== 'object') return []
  const rows = (payload as { streams?: unknown }).streams
  if (!Array.isArray(rows)) return []
  return rows.slice(0, 30).flatMap((row, index): Source[] => {
    if (!row || typeof row !== 'object') return []
    const item = row as Record<string, unknown>
    if (item.isActive === false) return []
    // The player cannot apply arbitrary request headers, referers, playlist keys, or encryption metadata.
    const requiresSpecialPlayback =
      (item.headers && (typeof item.headers !== 'object' || Object.keys(item.headers).length > 0)) ||
      (item.referer !== undefined && item.referer !== null && item.referer !== '') ||
      (item.playlist_key !== undefined && item.playlist_key !== null && item.playlist_key !== '') ||
      item.encrypted === true || item.isEncrypted === true
    const directUrl = requiresSpecialPlayback ? undefined : mediaUrl(item.url, hosts)
    const directType = directUrl && streamType(item.type, directUrl)
    const embed = !directType && upstream === 'reanime' && hosts.has(FLIXCLOUD_EMBED_HOST)
      ? flixCloudEmbedUrl(item.embed) : undefined
    const url = embed ?? directUrl
    const type = embed ? 'embed' : directType
    if (!url || !type) return []
    const quality = !embed && typeof item.quality === 'string' ? item.quality.slice(0, 40) : undefined
    return [{
      id: `anivexa-${upstream}-${animeId}-${episode}-${audio}-${index}`,
      provider: 'anivexa',
      label: embed ? 'ReAnime (FlixCloud)' : upstream === 'reanime' ? 'ReAnime' : 'AnimeGG',
      url: url.href,
      type,
      audio,
      quality,
    }]
  })
}

async function resolveAudio(config: NonNullable<ReturnType<typeof configuration>>, upstream: Upstream, animeId: number, episode: number, audio: Audio, timeout = timeoutMs, signal?: AbortSignal): Promise<Source[]> {
  try {
    // Rebuild the path from validated components; never follow an upstream-supplied URL or path.
    const endpoint = new URL(`/watch/${upstream}/${animeId}/${audio}/${upstream}-${episode}`, config.origin)
    const payload = await readJson(endpoint, timeout, signal)
    if (payload && typeof payload === 'object' && Array.isArray((payload as { streams?: unknown }).streams)) {
      return sources(payload, upstream, animeId, episode, audio, config.mediaHosts)
    }
    return []
  } catch { return [] }
}

async function resolveConfigured(animeId: number, episode: number, timeout: number, signal?: AbortSignal): Promise<Source[]> {
  const config = configuration()
  if (!config || !validAnimeId(animeId) || !Number.isSafeInteger(episode) || episode < 1 || episode > 10_000) return []
  const results = await Promise.all(config.providers.flatMap(upstream =>
    (['sub', 'dub'] as const).map(audio => resolveAudio(config, upstream, animeId, episode, audio,
      timeout, signal))))
  return results.flat()
}

/** Resolve only Anivexa streams; deferred playback may wait longer than normal lookups. */
export async function resolveAnivexa(animeId: number, episode: number, options: { deferred?: boolean; signal?: AbortSignal } = {}): Promise<Source[]> {
  const results = await resolveConfigured(animeId, episode, options.deferred ? deferredResolveTimeoutMs : timeoutMs, options.signal)
  if (!options.deferred) return results
  const unique = new Map<string, Source>()
  for (const source of results) if (!unique.has(source.url) && unique.size < 5) unique.set(source.url, source)
  return [...unique.values()]
}

export const anivexaProvider: VideoProvider = {
  id: 'anivexa',
  label: 'Anivexa',
  match(anime: Pick<Item, 'id'>) {
    const config = configuration()
    return validAnimeId(anime.id) && Boolean(config && config.providers.length)
  },
  async episodes(anime: Pick<Item, 'id'>) {
    const config = configuration()
    if (!config || !validAnimeId(anime.id)) return []
    const found = await Promise.all(config.providers.map(upstream => discover(config, upstream, anime.id)))
    return [...new Set(found.flat())].sort((a, b) => a - b)
  },
  async resolve(anime: Pick<Item, 'id'>, episode: number) {
    return resolveAnivexa(anime.id, episode)
  },
  healthy() { return Boolean(configuration()) },
}
