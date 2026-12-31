import type { AnimeDetail, EpisodeGrid, Item, Source, SourceAvailability } from '@/lib/contracts';
import type { VideoProvider } from './types';
import { configuredRemoteSources, remoteProvider } from './remote.ts';
import { localProvider } from './local.ts';
import { openProvider } from './open.ts';
import { cachedOfficialEpisodes, officialProvider } from './official.ts';
import { commonsProvider } from './commons.ts';
import { cachedCommunityEpisodes, communityWrapperProviders } from './community-wrapper.ts';
import { anivexaProvider, cachedAnivexaEpisodes } from './anivexa';
import { configuredSources, getSettings } from '../library/store.ts';
import { hostedMode } from '../hosted/config';
import { getHostedAvailability } from '../hosted/anikoto';
import { readAnikotoAvailability } from '../library/anikoto-availability';
import { canLookupAnikoto, readCachedAnikotoAudioCounts, readCachedAnikotoEpisodes } from './anikoto';

export const providers: VideoProvider[] = [localProvider, officialProvider, remoteProvider, openProvider, commonsProvider]
const maxSources = 5
const enabledProviders = () => [
  ...(hostedMode() ? providers.filter(provider => provider !== localProvider) : providers),
  ...(anivexaProvider.healthy() ? [anivexaProvider] : []),
  ...communityWrapperProviders.filter(provider => provider.healthy()),
]

export function providerHealth() {
  return enabledProviders().map(provider => ({ id: provider.id, label: provider.label, healthy: provider.healthy() }))
}

export async function discoverEpisodes(animeId: number, options?: { waitForRefresh?: boolean; deferAnivexa?: boolean }) {
  return (await discoverEpisodeAvailability(animeId, options)).episodes
}

export async function discoverEpisodeAvailability(animeId: number, options?: { waitForRefresh?: boolean; deferAnivexa?: boolean }) {
  const anime = { id: animeId }
  const results = await Promise.allSettled(enabledProviders().filter(provider => !options?.deferAnivexa || provider !== anivexaProvider)
    .map(provider => trackProvider(provider, "episodes", () => provider.episodes(anime, options))))
  const episodes = [...new Set(results.flatMap(result => result.status === "fulfilled" ? result.value : []))].sort((a, b) => a - b)
  const status = episodes.length ? "ready" : results.some(result => result.status === "rejected") ? "unavailable" : "empty"
  return { episodes, status }
}

export async function getEpisodeGrid(anime: Pick<AnimeDetail, "id" | "malId" | "airedEpisodeCount">): Promise<EpisodeGrid> {
  const hosted = hostedMode()
  const settled = await Promise.allSettled([
    ...[openProvider, commonsProvider].map(async provider => provider.episodes(anime)),
    ...(hosted ? [] : [
      Promise.resolve().then(() => localProvider.episodes(anime)),
      Promise.resolve().then(() => configuredSources(anime.id).map(source => source.episode)),
    ]),
    (async () => {
      if (!anime.malId) return []
      const counts = hosted ? (await getHostedAvailability([anime.malId])).get(anime.malId) : readAnikotoAvailability(anime.malId)
      const cached = !hosted && (counts?.sub == null || counts.dub == null)
        ? readCachedAnikotoAudioCounts(anime.id, anime.malId) : undefined
      const total = Math.min(10_000, Math.max(counts?.sub ?? cached?.sub ?? 0, counts?.dub ?? cached?.dub ?? 0))
      return Array.from({ length: total }, (_, index) => index + 1)
    })(),
  ])
  const known = settled.flatMap(result => result.status === "fulfilled" ? result.value : [])
  known.push(...cachedOfficialEpisodes(anime.id), ...cachedAnivexaEpisodes(anime.id), ...cachedCommunityEpisodes(anime.id))
  const knownSources = [...new Set(known.filter(number => Number.isSafeInteger(number) && number > 0 && number <= 10_000))].sort((a, b) => a - b)
  const list = knownSources.length ? knownSources : Array.from({ length: Math.min(10_000, Math.max(0, anime.airedEpisodeCount ?? 0)) }, (_, index) => index + 1)
  return { list, knownSources }
}

/** Check saved availability without starting individual provider refreshes from Home. */
export async function filterAvailableAiredEpisodes<T extends { anime: Pick<Item, 'id' | 'malId'>; episode: number }>(items: readonly T[]): Promise<T[]> {
  if (!items.length) return []
  const animeById = new Map(items.map(({ anime }) => [anime.id, anime]))
  const hosted = hostedMode()
  const providers = enabledProviders().filter(provider => provider !== remoteProvider && provider !== anivexaProvider && provider !== officialProvider && !communityWrapperProviders.includes(provider))
  const malIds = [...animeById.values()].flatMap(anime => anime.malId ? [anime.malId] : [])
  const hostedCounts = hosted ? await getHostedAvailability(malIds).catch(() => undefined) : undefined

  const availability = await Promise.all([...animeById.values()].map(async anime => {
    const results = await Promise.allSettled([
      ...providers.map(async provider => provider.episodes(anime)),
      ...(hosted ? [] : [Promise.resolve().then(() => configuredSources(anime.id).map(source => source.episode))]),
    ])
    const episodes = new Set(results.flatMap(result => result.status === "fulfilled" ? result.value : []))
    for (const episode of cachedOfficialEpisodes(anime.id)) episodes.add(episode)
    for (const episode of cachedAnivexaEpisodes(anime.id)) episodes.add(episode)
    for (const episode of cachedCommunityEpisodes(anime.id)) episodes.add(episode)
    let hasSavedAniKotoCount = false
    try {
      const exact = hosted ? undefined : readCachedAnikotoEpisodes(anime.id, anime.malId)
      if (exact) {
        for (const episode of exact) episodes.add(episode)
      }
    } catch { /* Keep episodes from other providers if saved AniKoto availability is unavailable. */ }
    if (anime.malId) {
      try {
        const counts = hosted ? hostedCounts?.get(anime.malId) : readAnikotoAvailability(anime.malId)
        hasSavedAniKotoCount = (counts?.sub ?? 0) > 0 || (counts?.dub ?? 0) > 0
      } catch { /* Keep exact cached episodes if saved AniKoto availability is unavailable. */ }
    }
    return [anime.id, { episodes, hasSavedAniKotoCount }] as const
  }))
  const byId = new Map(availability)
  return items.filter(item => {
    const known = byId.get(item.anime.id)
    return known && (known.hasSavedAniKotoCount || known.episodes.has(item.episode))
  })
}

async function trackProvider<T>(provider: VideoProvider, operation: "episodes" | "sources", run: () => T | Promise<T>): Promise<T> {
  const start = performance.now()
  let outcome: "ready" | "empty" | "unavailable" = "unavailable"
  try {
    const result = await run()
    outcome = Array.isArray(result) && result.length === 0 ? "empty" : "ready"
    return result
  } finally {
    if (outcome === "unavailable" || process.env.AFTERLIGHT_PROVIDER_TIMINGS === "1") {
      console.info("Playback provider lookup", { provider: provider.id, operation, outcome, durationMs: Math.round(performance.now() - start) })
    }
  }
}

function mergeSources(lists: Source[][], firstChoices: Source[]): Source[] {
  const sources = new Map(firstChoices.map(source => [source.url, source]))
  for (let rank = 0; sources.size < maxSources && lists.some(list => rank < list.length); rank++) {
    for (const list of lists) {
      const source = list[rank]
      if (source && !sources.has(source.url)) sources.set(source.url, source)
      if (sources.size === maxSources) break
    }
  }
  return [...sources.values()]
}

export function startSourceLookup(anime: Pick<Item, "id">, episode: number, preference: string, options: { deferAnivexa?: boolean; onSettled?: () => void } = {}) {
  const providers = enabledProviders().filter(provider => !(options.deferAnivexa && provider === anivexaProvider))
  const found = new Map<string, Source[]>()
  const pending = new Set(providers.map(provider => provider.id))
  const failed = new Set<string>()
  let configuredSource: Source | undefined
  const settled = Promise.all(providers.map(async provider => {
    try {
      const configured = provider === remoteProvider ? configuredRemoteSources(anime.id, episode) : []
      if (configured.length) {
        configuredSource = configured[0]
        found.set(provider.id, configured)
      }
      const result = await trackProvider(provider, "sources", () => provider.match(anime) ? provider.resolve(anime, episode) : configured)
      found.set(provider.id, result)
    } catch {
      failed.add(provider.id)
    } finally {
      pending.delete(provider.id)
      options.onSettled?.()
    }
  }))
  const snapshot = (preferred = preference) => {
    const ordered = providers.toSorted((left, right) => Number(right.id === preferred) - Number(left.id === preferred))
    const lists = ordered.flatMap(provider => {
      const items = found.get(provider.id)
      return items?.length ? [items] : []
    })
    const preferredSource = preferred === localProvider.id ? found.get(localProvider.id)?.[0]
      : preferred === remoteProvider.id ? configuredSource : undefined
    const anikoto = found.get(remoteProvider.id)?.find(source => source.id.startsWith("anikoto-"))
    const firstChoices = [preferredSource, anikoto].filter((source): source is Source => source !== undefined)
    const sources = mergeSources(lists, firstChoices)
    const anikotoPending = canLookupAnikoto(anime.id) && pending.has(remoteProvider.id)
    const status: SourceAvailability = pending.size ? "pending" : sources.length ? "ready" : failed.size ? "unavailable" : "empty"
    return { sources, status, anikotoPending }
  }
  return { settled, snapshot }
}

export async function resolveSources(anime: Pick<Item, "id">, episode: number, preference = hostedMode() ? "remote" : getSettings().provider, options: { deferAnivexa?: boolean } = {}): Promise<Source[]> {
  const lookup = startSourceLookup(anime, episode, preference, options)
  await lookup.settled
  return lookup.snapshot().sources
}
