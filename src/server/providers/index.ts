import type { AnimeDetail, EpisodeGrid, Item, ProviderControl, ProviderLookup, Source, SourceAvailability } from '@/lib/contracts';
import type { VideoProvider } from './types';
import { configuredRemoteSources, remoteProvider } from './remote.ts';
import { localProvider } from './local.ts';
import { cachedOfficialEpisodes, officialProvider } from './official.ts';
import { cachedConsumetEpisodes, consumetProvider } from './community-wrapper.ts';
import { anivexaProvider, cachedAnivexaEpisodes } from './anivexa';
import { readPlaybackProviderSettings } from './playback-provider-settings';
import { configuredSources, getSettings } from '../library/store.ts';
import { hostedMode } from '../hosted/config';
import { getHostedAvailability } from '../hosted/anikoto';
import { readAnikotoAvailability } from '../library/anikoto-availability';
import { canLookupAnikoto, readCachedAnikotoAudioCounts, readCachedAnikotoEpisodes } from './anikoto';

const providers: VideoProvider[] = [localProvider, officialProvider, remoteProvider, anivexaProvider, consumetProvider]
const maxSources = 5
type ProviderSettings = Record<string, boolean>

function applicableProviders() {
  return hostedMode() ? providers.filter(provider => provider !== localProvider) : providers
}

export function isProviderEnabled(settings: ProviderSettings, id: string) {
  return settings[id] ?? id !== anivexaProvider.id
}

function effectiveProviderSettings(settings: ProviderSettings): ProviderSettings {
  if (isProviderEnabled(settings, remoteProvider.id) ||
      applicableProviders().some(provider => isProviderEnabled(settings, provider.id) && provider.healthy())) return settings
  return { ...settings, [remoteProvider.id]: true }
}

export function providerControls(settings: ProviderSettings = {}): ProviderControl[] {
  const effective = effectiveProviderSettings(settings)
  return applicableProviders().map(provider => ({
    id: provider.id,
    label: provider === remoteProvider ? "AniKoto and remote streams" : provider.label,
    enabled: isProviderEnabled(effective, provider.id),
    configured: provider.healthy(),
  }))
}

export async function readProviderControls() {
  return providerControls(await readPlaybackProviderSettings())
}

export function readSourceProviderSettings() {
  return readPlaybackProviderSettings().then(effectiveProviderSettings).catch(() => {
    console.warn("Playback provider settings unavailable")
    return {}
  })
}

function enabledProviders(settings: ProviderSettings, deferAnivexa = false) {
  return applicableProviders().filter(provider =>
    isProviderEnabled(settings, provider.id) &&
    !(deferAnivexa && provider === anivexaProvider) &&
    (provider === localProvider || provider.healthy()))
}

export async function providerHealth() {
  return enabledProviders(await readSourceProviderSettings()).map(provider => ({ id: provider.id, label: provider.label, healthy: provider.healthy() }))
}

type EpisodeLookupOptions = { waitForRefresh?: boolean; deferAnivexa?: boolean; providerSettings?: Promise<ProviderSettings> }

export async function discoverEpisodes(animeId: number, options?: EpisodeLookupOptions) {
  return (await discoverEpisodeAvailability(animeId, options)).episodes
}

export async function discoverEpisodeAvailability(animeId: number, options?: EpisodeLookupOptions) {
  const anime = { id: animeId }
  const settings = await (options?.providerSettings ?? readSourceProviderSettings())
  const results = await Promise.allSettled(enabledProviders(settings, options?.deferAnivexa)
    .map(provider => trackProvider(provider, "episodes", () => provider.episodes(anime, options))))
  const episodes = [...new Set(results.flatMap(result => result.status === "fulfilled" ? result.value : []))].sort((a, b) => a - b)
  const status = episodes.length ? "ready" : results.some(result => result.status === "rejected") ? "unavailable" : "empty"
  return { episodes, status }
}

export async function getEpisodeGrid(anime: Pick<AnimeDetail, "id" | "malId" | "airedEpisodeCount">): Promise<EpisodeGrid> {
  const hosted = hostedMode()
  const settings = await readSourceProviderSettings()
  const active = enabledProviders(settings)
  const includeRemote = active.includes(remoteProvider)
  const settled = await Promise.allSettled([
    ...(active.includes(localProvider) ? [Promise.resolve().then(() => localProvider.episodes(anime))] : []),
    ...(!hosted && includeRemote ? [Promise.resolve().then(() => configuredSources(anime.id).map(source => source.episode))] : []),
    (async () => {
      if (!includeRemote || !anime.malId) return []
      const counts = hosted ? (await getHostedAvailability([anime.malId])).get(anime.malId) : readAnikotoAvailability(anime.malId)
      const cached = !hosted && (counts?.sub == null || counts.dub == null)
        ? readCachedAnikotoAudioCounts(anime.id, anime.malId) : undefined
      const total = Math.min(10_000, Math.max(counts?.sub ?? cached?.sub ?? 0, counts?.dub ?? cached?.dub ?? 0))
      return Array.from({ length: total }, (_, index) => index + 1)
    })(),
  ])
  const known = settled.flatMap(result => result.status === "fulfilled" ? result.value : [])
  if (active.includes(officialProvider)) known.push(...cachedOfficialEpisodes(anime.id))
  if (active.includes(anivexaProvider)) known.push(...cachedAnivexaEpisodes(anime.id))
  if (active.includes(consumetProvider)) known.push(...cachedConsumetEpisodes(anime.id))
  const knownSources = [...new Set(known.filter(number => Number.isSafeInteger(number) && number > 0 && number <= 10_000))].sort((a, b) => a - b)
  const list = knownSources.length ? knownSources : Array.from({ length: Math.min(10_000, Math.max(0, anime.airedEpisodeCount ?? 0)) }, (_, index) => index + 1)
  return { list, knownSources }
}

/** Check saved availability without starting individual provider refreshes from Home. */
export async function filterAvailableAiredEpisodes<T extends { anime: Pick<Item, 'id' | 'malId'>; episode: number }>(items: readonly T[], providerSettings = readSourceProviderSettings()): Promise<T[]> {
  if (!items.length) return []
  const animeById = new Map(items.map(({ anime }) => [anime.id, anime]))
  const hosted = hostedMode()
  const active = enabledProviders(await providerSettings)
  const includeLocal = active.includes(localProvider)
  const includeRemote = active.includes(remoteProvider)
  const malIds = [...animeById.values()].flatMap(anime => anime.malId ? [anime.malId] : [])
  const hostedCounts = hosted && includeRemote ? await getHostedAvailability(malIds).catch(() => undefined) : undefined

  const availability = await Promise.all([...animeById.values()].map(async anime => {
    const results = await Promise.allSettled([
      ...(includeLocal ? [Promise.resolve().then(() => localProvider.episodes(anime))] : []),
      ...(!hosted && includeRemote ? [Promise.resolve().then(() => configuredSources(anime.id).map(source => source.episode))] : []),
    ])
    const episodes = new Set(results.flatMap(result => result.status === "fulfilled" ? result.value : []))
    if (active.includes(officialProvider)) for (const episode of cachedOfficialEpisodes(anime.id)) episodes.add(episode)
    if (active.includes(anivexaProvider)) for (const episode of cachedAnivexaEpisodes(anime.id)) episodes.add(episode)
    if (active.includes(consumetProvider)) for (const episode of cachedConsumetEpisodes(anime.id)) episodes.add(episode)
    if (!includeRemote) return [anime.id, { episodes, hasSavedAniKotoCount: false }] as const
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
  const sources = new Map<string, Source>()
  for (const source of firstChoices) if (!sources.has(source.url)) sources.set(source.url, source)
  for (let rank = 0; sources.size < maxSources && lists.some(list => rank < list.length); rank++) {
    for (const list of lists) {
      const source = list[rank]
      if (source && !sources.has(source.url)) sources.set(source.url, source)
      if (sources.size === maxSources) break
    }
  }
  return [...sources.values()]
}

export function startSourceLookup(anime: Pick<Item, "id">, episode: number, preference: string, settings: ProviderSettings, options: { deferAnivexa?: boolean; onSettled?: () => void } = {}) {
  const providers = enabledProviders(settings, options.deferAnivexa)
  const found = new Map<string, Source[]>()
  const pending = new Set(providers.map(provider => provider.id))
  const failed = new Set<string>()
  const providerLookups = new Map<string, ProviderLookup>()
  const lookupAnikoto = providers.includes(remoteProvider) && canLookupAnikoto(anime.id)
  let configuredSource: Source | undefined
  const settled = Promise.all(providers.map(async provider => {
    try {
      const configured = provider === remoteProvider ? configuredRemoteSources(anime.id, episode) : []
      if (configured.length) {
        configuredSource = configured[0]
        found.set(provider.id, configured)
      }
      const result = await trackProvider(provider, "sources", () => {
        if (!provider.match(anime)) return configured
        if (provider === remoteProvider ? lookupAnikoto : provider !== officialProvider && provider !== localProvider) {
          providerLookups.set(provider.id, {
            id: provider.id,
            label: provider === remoteProvider ? "AniKoto" : provider.label,
            status: "pending",
          })
        }
        return provider.resolve(anime, episode)
      })
      found.set(provider.id, result)
      if (result.some(source => provider !== remoteProvider || source.id.startsWith("anikoto-"))) {
        providerLookups.delete(provider.id)
      }
    } catch {
      failed.add(provider.id)
    } finally {
      pending.delete(provider.id)
      const lookup = providerLookups.get(provider.id)
      if (lookup) providerLookups.set(provider.id, { ...lookup, status: "unavailable" })
      options.onSettled?.()
    }
  }))
  const snapshot = (preferred = preference) => {
    const ordered = providers.toSorted((left, right) => Number(right.id === preferred) - Number(left.id === preferred))
    const lists = ordered.flatMap(provider => {
      const items = found.get(provider.id)
      return items?.length ? [items] : []
    })
    const preferredSource = preferred === remoteProvider.id ? configuredSource ?? found.get(preferred)?.[0]
      : found.get(preferred)?.[0]
    const anikoto = found.get(remoteProvider.id)?.find(source => source.id.startsWith("anikoto-"))
    const firstChoices = [preferredSource, anikoto].filter((source): source is Source => source !== undefined)
    const sources = mergeSources(lists, firstChoices)
    const anikotoPending = lookupAnikoto && pending.has(remoteProvider.id)
    const status: SourceAvailability = pending.size ? "pending" : sources.length ? "ready" : failed.size ? "unavailable" : "empty"
    return { sources, status, anikotoPending, pendingProviders: [...pending], providerLookups: [...providerLookups.values()] }
  }
  return { settled, snapshot }
}

export async function resolveSources(anime: Pick<Item, "id">, episode: number, preference = hostedMode() ? "remote" : getSettings().provider, options: { deferAnivexa?: boolean; providerSettings?: Promise<ProviderSettings> } = {}): Promise<Source[]> {
  const settings = await (options.providerSettings ?? readSourceProviderSettings())
  const lookup = startSourceLookup(anime, episode, preference, settings, options)
  await lookup.settled
  return lookup.snapshot().sources
}
