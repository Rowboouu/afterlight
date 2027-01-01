import type { CatalogSearchItem, CatalogSearchResult, HomeNewlyAiredResult, SearchFilters } from "@/lib/contracts"
import { getNewlyAiredEpisodes, type NewlyAiredEpisode, type NewlyAiredResult } from "./catalog"
import { getHostedLatestVerifiedAnikotoCheck, getHostedSummaryPublishedAt } from "./hosted/anikoto"
import { hostedMode } from "./hosted/config"
import { lastAnikotoSummarySync, lastVerifiedAnikotoCheck } from "./library/anikoto-availability"
import { filterAvailableAiredEpisodes, isProviderEnabled, readSourceProviderSettings } from "./providers"
import { refreshRecentlyAiredAnikoto } from "./providers/anikoto"

async function selectEligibleAirings(result: Extract<NewlyAiredResult, { status: "available" }>, providerSettings?: ReturnType<typeof readSourceProviderSettings>) {
  const eligible = await filterAvailableAiredEpisodes(result.items, providerSettings)
  const seen = new Set<number>()
  const items: NewlyAiredEpisode[] = []
  for (const item of eligible) {
    const { anime } = item
    if (seen.has(anime.id)) continue
    seen.add(anime.id)
    items.push(item)
  }
  return items
}

async function latestAnikotoData(items: readonly NewlyAiredEpisode[]) {
  const malIds = items.flatMap(({ anime }) => anime.malId ? [anime.malId] : [])
  const [summary, verified] = hostedMode()
    ? await Promise.all([
      getHostedSummaryPublishedAt().catch(() => undefined),
      getHostedLatestVerifiedAnikotoCheck(malIds).catch(() => undefined),
    ])
    : [lastAnikotoSummarySync(), lastVerifiedAnikotoCheck(malIds)]
  return Math.max(summary ?? 0, verified ?? 0) || null
}

export async function getHomeNewlyAiredEpisodes(refresh = false): Promise<HomeNewlyAiredResult> {
  const result = await getNewlyAiredEpisodes(1)
  if (result.status === "unavailable") return result
  const providerSettings = readSourceProviderSettings()
  const includeAnikoto = isProviderEnabled(await providerSettings, "remote")
  let availabilityRefreshed: boolean | undefined
  if (refresh && includeAnikoto) {
    availabilityRefreshed = await refreshRecentlyAiredAnikoto(result.items).catch(() => false)
  }
  const availabilityCheckedAt = includeAnikoto ? await latestAnikotoData(result.items).catch(() => null) : null
  const items = await selectEligibleAirings(result, providerSettings)
  return {
    status: "available",
    items: items.slice(0, 12),
    availabilityCheckedAt,
    availabilityRefreshed,
  }
}

export async function getHomeNewlyAiredUpdate(since: number): Promise<HomeNewlyAiredResult | null> {
  const result = await getNewlyAiredEpisodes(1)
  if (result.status === "unavailable") return result
  const providerSettings = readSourceProviderSettings()
  if (!isProviderEnabled(await providerSettings, "remote")) return null
  const availabilityCheckedAt = await latestAnikotoData(result.items)
  if (availabilityCheckedAt === null || availabilityCheckedAt <= since) return null
  const items = await selectEligibleAirings(result, providerSettings)
  return { status: "available", items: items.slice(0, 12), availabilityCheckedAt }
}

export async function searchWeeklyCatalog(filters: SearchFilters): Promise<CatalogSearchResult> {
  const page = filters.page ?? 1
  const result = await getNewlyAiredEpisodes()
  if (result.status === "unavailable") throw new Error("Airing schedule is unavailable")
  const query = filters.q?.toLocaleLowerCase()
  const genre = filters.genre?.toLocaleLowerCase()
  const eligible = await selectEligibleAirings(result)
  const filtered = eligible.filter(({ anime }) => {
    if (query && ![anime.title, anime.english, anime.romaji, anime.native].some(title => title?.toLocaleLowerCase().includes(query))) return false
    if (genre && !anime.genres.some(value => value.toLocaleLowerCase() === genre)) return false
    if (filters.year && anime.year !== filters.year) return false
    if (filters.season && anime.season !== filters.season) return false
    if (filters.format && anime.format !== filters.format) return false
    if (filters.status && anime.status !== filters.status) return false
    return true
  })
  const sort = filters.sort ?? "airing"
  const ranked = [...filtered].sort((a, b) => {
    if (sort === "popularity") return (b.popularity ?? 0) - (a.popularity ?? 0) || b.airingAt - a.airingAt
    if (sort === "rating") return (b.anime.score ?? 0) - (a.anime.score ?? 0) || b.airingAt - a.airingAt
    if (sort === "release") return (b.anime.startDate ?? "").localeCompare(a.anime.startDate ?? "") || b.airingAt - a.airingAt
    return b.airingAt - a.airingAt
  })
  const start = (page - 1) * 24
  const items: CatalogSearchItem[] = ranked.slice(start, start + 24).map(({ anime, episode, airingAt }) => ({ ...anime, airedEpisode: { episode, airingAt } }))
  const lastPage = Math.ceil(ranked.length / 24)
  return { items, page, hasNext: page < lastPage, lastPage }
}
