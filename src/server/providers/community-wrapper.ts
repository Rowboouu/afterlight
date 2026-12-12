import type { Item, Source } from '@/lib/contracts'
import type { VideoProvider } from './types'

const timeoutMs = 4_000
const maxResponseBytes = 512_000

type Manifest = Record<string, Record<string, string>>
type Wrapper = 'consumet' | 'hianime'

function configuration(wrapper: Wrapper) {
  const prefix = wrapper === 'consumet' ? 'AFTERLIGHT_CONSUMET' : 'AFTERLIGHT_HIANIME'
  const rawOrigin = process.env[`${prefix}_ORIGIN`]?.trim()
  const rawHosts = process.env.AFTERLIGHT_STREAM_HOSTS?.trim()
  const rawManifest = process.env[`${prefix}_EPISODES`]?.trim()
  const catalog = process.env.AFTERLIGHT_CONSUMET_CATALOG?.trim()
  if (!rawOrigin || !rawHosts || !rawManifest) return undefined
  if (wrapper === 'consumet' && (!catalog || !/^[a-z][a-z0-9-]*$/.test(catalog))) return undefined

  try {
    const origin = new URL(rawOrigin)
    if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) return undefined
    const mediaHosts = new Set(rawHosts.split(',').map(host => host.trim().toLowerCase()).filter(Boolean))
    if (!mediaHosts.size || [...mediaHosts].some(host => host.includes('/') || host.includes(':') || host === '*')) return undefined
    const parsed: unknown = JSON.parse(rawManifest)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    const manifest: Manifest = {}
    for (const [animeId, episodeMap] of Object.entries(parsed)) {
      if (!/^[1-9]\d{0,11}$/.test(animeId) || !episodeMap || typeof episodeMap !== 'object' || Array.isArray(episodeMap)) continue
      const validEpisodes: Record<string, string> = {}
      for (const [episode, episodeId] of Object.entries(episodeMap)) {
        if (/^[1-9]\d{0,5}$/.test(episode) && typeof episodeId === 'string' && episodeId.length > 0 && episodeId.length <= 300 && !/^\.{1,2}$/.test(episodeId)) {
          validEpisodes[episode] = episodeId
        }
      }
      if (Object.keys(validEpisodes).length) manifest[animeId] = validEpisodes
    }
    return Object.keys(manifest).length ? { origin, mediaHosts, manifest, catalog } : undefined
  } catch { return undefined }
}

function mediaType(value: unknown, isM3U8: unknown): Source['type'] | undefined {
  if (isM3U8 === true) return 'hls'
  if (typeof value !== 'string') return undefined
  try {
    const path = new URL(value).pathname.toLowerCase()
    if (path.endsWith('.m3u8')) return 'hls'
    if (/\.mp4$/.test(path)) return 'mp4'
    if (/\.webm$/.test(path)) return 'webm'
  } catch { /* rejected below */ }
  return undefined
}

function approvedMediaUrl(value: unknown, allowedHosts: Set<string>): string | undefined {
  if (typeof value !== 'string' || value.length > 2_048) return undefined
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !allowedHosts.has(url.hostname.toLowerCase())) return undefined
    return url.href
  } catch { return undefined }
}

function normalizeSources(payload: unknown, wrapper: Wrapper, label: string, animeId: number, episode: number, allowedHosts: Set<string>): Source[] {
  if (!payload || typeof payload !== 'object') return []
  const result = payload as { success?: boolean; sources?: unknown; data?: { headers?: object; sources?: unknown; anilistID?: number | null } }
  if (wrapper === 'hianime' && (
    !result.success || !result.data ||
    (result.data.anilistID != null && result.data.anilistID !== animeId) ||
    (result.data.headers && Object.keys(result.data.headers).length)
  )) return []
  const rows = wrapper === 'consumet' ? result.sources : result.data?.sources
  if (!Array.isArray(rows)) return []
  return rows.slice(0, 30).flatMap((row, index): Source[] => {
    if (!row || typeof row !== 'object') return []
    const item = row as { url?: unknown; quality?: unknown; isM3U8?: unknown }
    const url = approvedMediaUrl(item.url, allowedHosts)
    const type = mediaType(item.url, item.isM3U8)
    if (!url || !type) return []
    return [{
      id: `${wrapper}-${animeId}-${episode}-${index}`,
      provider: wrapper,
      label: `${label}${typeof item.quality === 'string' ? ` - ${item.quality.slice(0, 40)}` : ''}`,
      url,
      type,
    }]
  })
}

async function episodeSources(wrapper: Wrapper, label: string, animeId: number, episode: number): Promise<Source[]> {
  const config = configuration(wrapper)
  const episodeId = config?.manifest[String(animeId)]?.[String(episode)]
  if (!config || !episodeId) return []

  try {
    const endpoint = wrapper === 'consumet'
      ? new URL(`/anime/${config.catalog}/watch/${encodeURIComponent(episodeId)}`, config.origin)
      : new URL('/api/v2/hianime/episode/sources', config.origin)
    if (wrapper === 'hianime') endpoint.searchParams.set('animeEpisodeId', episodeId)
    const response = await fetch(endpoint, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/json' },
      redirect: 'error',
    })
    if (!response.ok) return []
    const declaredLength = Number(response.headers.get('content-length'))
    if (Number.isFinite(declaredLength) && declaredLength > maxResponseBytes) return []
    const body = await response.text()
    if (body.length > maxResponseBytes) return []
    const payload: unknown = JSON.parse(body)
    return normalizeSources(payload, wrapper, label, animeId, episode, config.mediaHosts)
  } catch { return [] }
}

function wrapperProvider(wrapper: Wrapper, label: string): VideoProvider {
  return {
    id: wrapper,
    label,
    match(anime: Pick<Item, 'id'>) {
      return Boolean(configuration(wrapper)?.manifest[String(anime.id)])
    },
    episodes(anime: Pick<Item, 'id'>) {
      const values = Object.keys(configuration(wrapper)?.manifest[String(anime.id)] ?? {})
      return values.map(Number).sort((a, b) => a - b)
    },
    resolve(anime: Pick<Item, 'id'>, episode: number) {
      return episodeSources(wrapper, label, anime.id, episode)
    },
    healthy() { return Boolean(configuration(wrapper)) },
  }
}

export const communityWrapperProviders = [
  wrapperProvider('consumet', 'Consumet'),
  wrapperProvider('hianime', 'HiAnime wrapper'),
]
