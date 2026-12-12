import type { Item, Source } from '@/lib/contracts';
import type { VideoProvider } from './types';
import { remoteProvider } from './remote.ts';
import { localProvider } from './local.ts';
import { openProvider } from './open.ts';
import { officialProvider } from './official.ts';
import { commonsProvider } from './commons.ts';
import { communityWrapperProviders } from './community-wrapper.ts';
import { anivexaProvider } from './anivexa';
import { configuredSources, getSettings } from '../library/store.ts';
import { hostedMode } from '../hosted/config';
import { getHostedAvailability } from '../hosted/anikoto';
import { readAnikotoAvailability } from '../library/anikoto-availability';
import { readCachedAnikotoAudioCounts } from './anikoto';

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

export async function discoverEpisodes(animeId: number, options?: { waitForRefresh?: boolean }) {
  const anime = { id: animeId }
  const results = await Promise.allSettled(enabledProviders().map(async provider => provider.episodes(anime, options)))
  return [...new Set(results.flatMap(result => result.status === "fulfilled" ? result.value : []))].sort((a, b) => a - b)
}

export async function getEpisodeGrid(anime: Pick<Item, "id" | "malId">): Promise<number[]> {
  const hosted = hostedMode()
  const settled = await Promise.allSettled([
    ...enabledProviders().filter(provider => provider !== remoteProvider).map(async provider => provider.episodes(anime)),
    ...(hosted ? [] : [Promise.resolve().then(() => configuredSources(anime.id).map(source => source.episode))]),
    (async () => {
      if (!anime.malId) return []
      const counts = hosted ? (await getHostedAvailability([anime.malId])).get(anime.malId) : readAnikotoAvailability(anime.malId)
      const cached = !hosted && (counts?.sub == null || counts.dub == null)
        ? readCachedAnikotoAudioCounts(anime.id, anime.malId) : undefined
      const total = Math.min(10_000, Math.max(counts?.sub ?? cached?.sub ?? 0, counts?.dub ?? cached?.dub ?? 0))
      return Array.from({ length: total }, (_, index) => index + 1)
    })(),
  ])
  return [...new Set(settled.flatMap(result => result.status === "fulfilled" ? result.value : []))].sort((a, b) => a - b)
}

export async function resolveSources(anime: Pick<Item, "id">, episode: number, preference = hostedMode() ? "remote" : getSettings().provider): Promise<Source[]> {
  const matched = enabledProviders().filter(provider => provider.match(anime))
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
