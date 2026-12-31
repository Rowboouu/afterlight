import type { Item, Source } from '@/lib/contracts'
import { FLIXCLOUD_EMBED_HOST, flixCloudEmbedUrl } from '../../lib/community-embed.ts'
import type { VideoProvider } from './types'
import { readBoundedJson } from '../bounded-upstream.ts'
import { hostedMode } from '../hosted/config.ts'
import { canDiscoverReanime, cachedReanimeEpisodes, discoverReanime } from './reanime-catalog.ts'

const timeoutMs = 4_000
const maxResponseBytes = 512_000

type Manifest = Record<string, Record<string, string>>
type Wrapper = 'consumet' | 'hianime'

async function discoverReanimeTitle(animeId: number) {
  return discoverReanime(animeId, async () => {
    const catalog = await import('../catalog.ts')
    const identity = await catalog.getAnimeIdentity(animeId)
    if (identity?.titles.length) return identity.titles
    const anime = await catalog.getAnime(animeId)
    return anime ? [anime.title, anime.english, anime.romaji, anime.native].filter((title): title is string => Boolean(title?.trim())) : []
  })
}

function configuration(wrapper: Wrapper) {
  const prefix = wrapper === 'consumet' ? 'AFTERLIGHT_CONSUMET' : 'AFTERLIGHT_HIANIME'
  const rawOrigin = process.env[`${prefix}_ORIGIN`]?.trim()
  const rawHosts = process.env.AFTERLIGHT_STREAM_HOSTS?.trim()
  const rawManifest = process.env[`${prefix}_EPISODES`]?.trim()
  const catalog = process.env.AFTERLIGHT_CONSUMET_CATALOG?.trim()
  const reanime = wrapper === 'consumet' && catalog === 'reanime' && process.env.AFTERLIGHT_CONSUMET_REANIME_EMBEDS === '1'
  const secret = wrapper === 'consumet' ? process.env.CONSUMET_API_SECRET : undefined
  if (secret !== undefined && (secret.length !== 64 || !/^[a-f0-9]+$/.test(secret))) return undefined
  if (!rawOrigin || !rawHosts || (!reanime && !rawManifest)) return undefined
  if (wrapper === 'consumet' && (!catalog || !/^[a-z][a-z0-9-]*$/.test(catalog))) return undefined

  try {
    const origin = new URL(rawOrigin)
    const localReanime = reanime && !hostedMode() && origin.protocol === 'http:' && origin.hostname === '127.0.0.1'
    if ((origin.protocol !== 'https:' && !localReanime) || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) return undefined
    const mediaHosts = new Set(rawHosts.split(',').map(host => host.trim().toLowerCase()).filter(Boolean))
    if (!mediaHosts.size || [...mediaHosts].some(host => host.includes('/') || host.includes(':') || host === '*')) return undefined
    if (reanime && !mediaHosts.has(FLIXCLOUD_EMBED_HOST)) return undefined
    const parsed: unknown = JSON.parse(reanime ? '{}' : rawManifest ?? '{}')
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
    return reanime || Object.keys(manifest).length ? { origin, mediaHosts, manifest, catalog, reanime, secret } : undefined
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

function reanimeEmbeds(payload: unknown, animeId: number, episode: number): Source[] {
  if (!Array.isArray(payload)) return []
  const sources = new Map<string, Source>()
  const variants = new Map<string, number>()
  for (const [index, row] of payload.slice(0, 30).entries()) {
    if (!row || typeof row !== 'object') continue
    const server = row as { name?: unknown; url?: unknown }
    const embed = flixCloudEmbedUrl(server.url)
    if (!embed || sources.has(embed.href)) continue
    const name = typeof server.name === 'string' && /^[\w .-]{1,32}$/.test(server.name.trim())
      ? server.name.trim()
      : 'FlixCloud'
    const variant = (variants.get(name) ?? 0) + 1
    variants.set(name, variant)
    sources.set(embed.href, {
      id: `consumet-reanime-${animeId}-${episode}-${index}`,
      provider: 'consumet',
      label: `ReAnime (${name}${variant > 1 ? ` ${variant}` : ''})`,
      url: embed.href,
      type: 'embed',
    })
  }
  return [...sources.values()]
}

async function episodeSources(wrapper: Wrapper, label: string, animeId: number, episode: number): Promise<Source[]> {
  const config = configuration(wrapper)
  if (!config) return []
  let episodeId = config.manifest[String(animeId)]?.[String(episode)]
  if (config.reanime) {
    if (!canDiscoverReanime(animeId)) return []
    const discovered = await discoverReanimeTitle(animeId)
    if (!discovered?.episodes.includes(episode)) return []
    episodeId = `${discovered.slug}/episode/${episode}`
  }
  if (!episodeId) return []

  const endpoint = wrapper === 'consumet'
    ? new URL(config.reanime
      ? `/anime/reanime/servers/${episodeId}`
      : `/anime/${config.catalog}/watch/${encodeURIComponent(episodeId)}`, config.origin)
    : new URL('/api/v2/hianime/episode/sources', config.origin)
  if (wrapper === 'hianime') endpoint.searchParams.set('animeEpisodeId', episodeId)
  const response = await fetch(endpoint, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      accept: 'application/json',
      ...(config.secret ? { Authorization: `Bearer ${config.secret}` } : {}),
    },
    redirect: 'error',
  })
  if (response.status === 404) return []
  if (!response.ok) throw new Error('Community wrapper unavailable')
  const payload = await readBoundedJson(response, maxResponseBytes, 'Community wrapper response too large')
  if (config.reanime) return reanimeEmbeds(payload, animeId, episode)
  return normalizeSources(payload, wrapper, label, animeId, episode, config.mediaHosts)
}

function wrapperProvider(wrapper: Wrapper, label: string): VideoProvider {
  return {
    id: wrapper,
    label,
    match(anime: Pick<Item, 'id'>) {
      const config = configuration(wrapper)
      return Boolean(config && (config.reanime ? canDiscoverReanime(anime.id) : config.manifest[String(anime.id)]))
    },
    async episodes(anime: Pick<Item, 'id'>) {
      const config = configuration(wrapper)
      if (!config) return []
      if (config.reanime) {
        if (!canDiscoverReanime(anime.id)) return []
        const discovered = await discoverReanimeTitle(anime.id)
        return discovered?.episodes ?? []
      }
      const values = Object.keys(config.manifest[String(anime.id)] ?? {})
      return values.map(Number).sort((a, b) => a - b)
    },
    resolve(anime: Pick<Item, 'id'>, episode: number) {
      return episodeSources(wrapper, label, anime.id, episode)
    },
    healthy() { return Boolean(configuration(wrapper)) },
  }
}

/** Cached and explicitly configured community episodes only; never starts ReAnime discovery. */
export function cachedCommunityEpisodes(animeId: number): number[] {
  const values = new Set<number>()
  const consumet = configuration('consumet')
  for (const wrapper of ['consumet', 'hianime'] as const) {
    const config = wrapper === 'consumet' ? consumet : configuration('hianime')
    if (config?.reanime) {
      for (const episode of cachedReanimeEpisodes(animeId)) values.add(episode)
    } else if (config) {
      for (const episode of Object.keys(config.manifest[String(animeId)] ?? {})) values.add(Number(episode))
    }
  }
  return [...values].sort((a, b) => a - b)
}

export const communityWrapperProviders = [
  wrapperProvider('consumet', 'Consumet'),
  wrapperProvider('hianime', 'HiAnime wrapper'),
]
