import { after } from "next/server"
import type { CatalogSearchItem, CatalogSearchResult, SearchFilters } from "@/lib/contracts"
import { getNewlyAiredEpisodes, type NewlyAiredEpisode, type NewlyAiredResult } from "./catalog"
import { filterAvailableAiredEpisodes } from "./providers"
import { refreshRecentlyAiredAnikoto } from "./providers/anikoto"

/** Latest eligible airing per series, newest first, from the last seven days. */
export async function getNewlyAiredEpisodesForAvailableAnime(pageLimit: 1 | 4 = 4): Promise<NewlyAiredResult> {
  const result = await getNewlyAiredEpisodes(pageLimit)
  if (result.status === "unavailable") return result
  if (pageLimit === 1 && result.items.length) {
    after(() => refreshRecentlyAiredAnikoto(result.items).catch(() => undefined))
  }
  const eligible = await filterAvailableAiredEpisodes(result.items)
  const seen = new Set<number>()
  const items: NewlyAiredEpisode[] = []
  for (const item of eligible) {
    const { anime } = item
    if (seen.has(anime.id)) continue
    seen.add(anime.id)
    items.push(item)
  }
  return { status: "available", items }
}

export async function searchWeeklyCatalog(filters: SearchFilters): Promise<CatalogSearchResult> {
  const page = filters.page ?? 1
  const result = await getNewlyAiredEpisodesForAvailableAnime()
  if (result.status === "unavailable") throw new Error("Airing schedule is unavailable")
  const query = filters.q?.toLocaleLowerCase()
  const genre = filters.genre?.toLocaleLowerCase()
  const filtered = result.items.filter(({ anime }) => {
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
