import type { AnimeDetail, EpisodeGrid, Item, Source } from '@/lib/contracts';
import type { VideoProvider } from './types';
import { remoteProvider } from './remote.ts';
import { localProvider } from './local.ts';
import { openProvider } from './open.ts';
import { cachedOfficialEpisodes, officialProvider } from './official.ts';
import { commonsProvider } from './commons.ts';
import { communityWrapperProviders } from './community-wrapper.ts';
import { anivexaProvider, cachedAnivexaEpisodes } from './anivexa';
import { configuredSources, getSettings } from '../library/store.ts';
import { hostedMode } from '../hosted/config';
import { getHostedAvailability } from '../hosted/anikoto';
import { readAnikotoAvailability } from '../library/anikoto-availability';
import { readCachedAnikotoAudioCounts, readCachedAnikotoEpisodes } from './anikoto';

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
  const anime = { id: animeId }
  const results = await Promise.allSettled(enabledProviders().filter(provider => !options?.deferAnivexa || provider !== anivexaProvider).map(async provider => provider.episodes(anime, options)))
  return [...new Set(results.flatMap(result => result.status === "fulfilled" ? result.value : []))].sort((a, b) => a - b)
}

export async function getEpisodeGrid(anime: Pick<AnimeDetail, "id" | "malId" | "airedEpisodeCount">): Promise<EpisodeGrid> {
  const hosted = hostedMode()
  const settled = await Promise.allSettled([
    ...[openProvider, commonsProvider, ...communityWrapperProviders].map(async provider => provider.episodes(anime)),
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
  known.push(...cachedOfficialEpisodes(anime.id), ...cachedAnivexaEpisodes(anime.id))
  const knownSources = [...new Set(known.filter(number => Number.isSafeInteger(number) && number > 0 && number <= 10_000))].sort((a, b) => a - b)
  const list = knownSources.length ? knownSources : Array.from({ length: Math.min(10_000, Math.max(0, anime.airedEpisodeCount ?? 0)) }, (_, index) => index + 1)
  return { list, knownSources }
}

/** Check saved availability without starting individual provider refreshes from Home. */
export async function filterAvailableAiredEpisodes<T extends { anime: Pick<Item, 'id' | 'malId'>; episode: number }>(items: readonly T[]): Promise<T[]> {
  if (!items.length) return []
  const animeById = new Map(items.map(({ anime }) => [anime.id, anime]))
  const hosted = hostedMode()
  const providers = enabledProviders().filter(provider => provider !== remoteProvider && provider !== anivexaProvider && provider !== officialProvider)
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
    let total = 0
    try {
      const exact = hosted ? undefined : readCachedAnikotoEpisodes(anime.id, anime.malId)
      if (exact) {
        for (const episode of exact) episodes.add(episode)
      } else if (anime.malId) {
        // Use the same sequential episode assumption as the episode grid for summaries.
        const counts = hosted ? hostedCounts?.get(anime.malId) : readAnikotoAvailability(anime.malId)
        total = Math.max(counts?.sub ?? 0, counts?.dub ?? 0)
      }
    } catch { /* Keep episodes from other providers if saved AniKoto availability is unavailable. */ }
    return [anime.id, { episodes, total }] as const
  }))
  const byId = new Map(availability)
  return items.filter(item => {
    const known = byId.get(item.anime.id)
    return known && (known.episodes.has(item.episode) || item.episode <= known.total)
  })
}

export async function resolveSources(anime: Pick<Item, "id">, episode: number, preference = hostedMode() ? "remote" : getSettings().provider, options: { deferAnivexa?: boolean } = {}): Promise<Source[]> {
  const matched = enabledProviders().filter(provider => provider.match(anime) && !(options.deferAnivexa && provider === anivexaProvider))
    .sort((left, right) => Number(right.id === preference) - Number(left.id === preference))
  const results = await Promise.allSettled(matched.map(provider => provider.resolve(anime, episode)))
  const lists = results.flatMap(result => result.status === "fulfilled" && result.value.length ? [result.value] : [])
  const sources = new Map<string, Source>()
  for (let rank = 0; sources.size < maxSources && lists.some(list => rank < list.length); rank++) {
    for (const list of lists) {
      const source = list[rank]
      if (source && !sources.has(source.url)) sources.set(source.url, source)
      if (sources.size === maxSources) break
    }
  }
  return [...sources.values()]
}
