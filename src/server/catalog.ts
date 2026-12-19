import type { AnimeDetail, CatalogSearchResult, Item, SearchFilters } from "@/lib/contracts"
import { unstable_cache } from "next/cache"
import { cached, graph, jikan, notFoundUpstream } from "./catalog-request"
import { commonsFilms } from "./providers/commons"
import { publisherLinks } from "./providers/publisher-links"

const MAL_NAMESPACE = 1_000_000_000
type AnimeIdentity = { malId: number; titles: string[] }
const identities = new Map<number, AnimeIdentity>()

function rememberIdentity(id: number, malId: number | undefined, names: (string | undefined)[]) {
  if (!malId || !Number.isSafeInteger(malId) || malId < 1) return null
  const titles = [...new Set(names.flatMap(name => typeof name === "string" && name.trim() ? [name.trim()] : []))]
  if (!titles.length) return null
  const identity = { malId, titles }
  if (identities.size >= 1500 && !identities.has(id)) identities.delete(identities.keys().next().value!)
  identities.set(id, identity)
  return identity
}
export const openFilm: AnimeDetail = {
  id: -1,
  title: "Big Buck Bunny",
  english: "Big Buck Bunny",
  cover: "/big-buck-bunny-poster.jpg",
  banner: "/big-buck-bunny-banner.png",
  description: "A gentle giant of a rabbit meets three woodland bullies in the Blender Foundation’s animated comedy. © 2008 Blender Foundation / www.bigbuckbunny.org. Creative Commons Attribution 3.0.",
  genres: ["Comedy"],
  studios: ["Blender Institute"],
  year: 2008,
  status: "FINISHED",
  format: "MOVIE",
  episodes: 1,
  startDate: "2008-04-10",
  characters: [],
  related: [],
  recommendations: [],
}

type DateParts = { year?: number; month?: number; day?: number }
type AniMedia = {
  id: number
  idMal?: number
  title: { english?: string; native?: string; romaji?: string }
  coverImage?: { extraLarge?: string; large?: string }
  bannerImage?: string
  description?: string
  genres?: string[]
  averageScore?: number
  popularity?: number
  episodes?: number
  seasonYear?: number
  season?: string
  format?: string
  status?: string
  type?: string
  isAdult?: boolean
  startDate?: DateParts
  studios?: { nodes: { name: string }[] }
  nextAiringEpisode?: { episode?: number }
}
type AniPage = { media: AniMedia[]; pageInfo: { hasNextPage?: unknown } }
type AniAiring = { airingAt: number; episode: number; media: AniMedia }
const fields = `id idMal title { english native romaji } coverImage { extraLarge large } bannerImage
  description(asHtml: false) genres averageScore episodes seasonYear season format status
  startDate { year month day } studios(isMain: true) { nodes { name } }`

function formatDate(date?: DateParts) {
  if (!date?.year) return undefined
  return [date.year, date.month, date.day].filter(Boolean).map(value => String(value).padStart(2, "0")).join("-")
}

function publicImage(url: string | undefined) {
  if (!url) return undefined
  try {
    const parsed = new URL(url)
    return parsed.protocol === "https:" && ["s4.anilist.co", "cdn.myanimelist.net"].includes(parsed.hostname)
      ? parsed.href
      : undefined
  } catch {
    return undefined
  }
}

const plain = (value?: string) => value?.replace(/<br\s*\/?\s*>/gi, "\n").replace(/<[^>]*>/g, "").replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&#039;", "'").replaceAll("&nbsp;", " ").trim()

function normalize(media: AniMedia): Item {
  rememberIdentity(media.id, media.idMal, [media.title.english, media.title.romaji, media.title.native])
  return {
    id: media.id, malId: media.idMal ?? undefined,
    title: media.title.english || media.title.romaji || media.title.native || "Untitled",
    english: media.title.english ?? undefined, native: media.title.native ?? undefined, romaji: media.title.romaji ?? undefined,
    cover: publicImage(media.coverImage?.extraLarge || media.coverImage?.large),
    banner: publicImage(media.bannerImage),
    genres: media.genres ?? [], description: plain(media.description ?? undefined), score: media.averageScore ?? undefined,
    episodes: media.episodes ?? undefined, year: media.seasonYear ?? media.startDate?.year ?? undefined,
    season: media.season ?? undefined, format: media.format ?? undefined, status: media.status ?? undefined,
    startDate: formatDate(media.startDate), studios: media.studios?.nodes.map(studio => studio.name),
  }
}

type Ref = { mal_id: number; name: string; type?: string }
type Images = { jpg?: { large_image_url?: string; image_url?: string }; webp?: { large_image_url?: string; image_url?: string } }
type MalMedia = {
  mal_id: number; title: string; title_english?: string; title_japanese?: string; images?: Images
  synopsis?: string; score?: number; episodes?: number; year?: number; season?: string; status?: string; type?: string
  aired?: { from?: string }; genres?: Ref[]; studios?: Ref[]; relations?: { entry: Ref[] }[]
  streaming?: { url?: unknown }[]
}
type MalPage = { data: MalMedia[]; pagination?: { has_next_page?: unknown; last_visible_page?: unknown } }
const SEARCH_PAGE_SIZE = 24
const SEARCH_PAGE_CAP = 500

function terminalLastPage(page: number, count: number): number | null {
  return count > 0 ? page : page === 1 ? 0 : null
}
const malFormat: Record<string, string> = { TV: "TV", MOVIE: "MOVIE", OVA: "OVA", ONA: "ONA", SPECIAL: "SPECIAL", MUSIC: "MUSIC", "TV SPECIAL": "SPECIAL" }
const malStatus: Record<string, string> = { "Currently Airing": "RELEASING", "Not yet aired": "NOT_YET_RELEASED", "Finished Airing": "FINISHED" }
const malImage = (images?: Images) => publicImage(images?.webp?.large_image_url || images?.jpg?.large_image_url || images?.jpg?.image_url)

function fromMal(media: MalMedia, id = MAL_NAMESPACE + media.mal_id): Item {
  rememberIdentity(id, media.mal_id, [media.title_english, media.title, media.title_japanese])
  const startDate = media.aired?.from?.slice(0, 10)
  return {
    id, malId: media.mal_id,
    title: media.title_english || media.title, english: media.title_english ?? undefined, native: media.title_japanese ?? undefined, romaji: media.title,
    cover: malImage(media.images), description: plain(media.synopsis ?? undefined), genres: (media.genres ?? []).map(genre => genre.name),
    score: media.score ? Math.round(media.score * 10) : undefined, episodes: media.episodes ?? undefined,
    year: media.year ?? (startDate ? Number(startDate.slice(0, 4)) : undefined), season: media.season?.toUpperCase(),
    status: malStatus[media.status ?? ""], format: malFormat[media.type?.toUpperCase() ?? ""], startDate,
    studios: media.studios?.map(studio => studio.name),
  }
}

export async function getAnimeIdentity(id: number): Promise<AnimeIdentity | null> {
  if (!Number.isSafeInteger(id) || id < 1 || id === MAL_NAMESPACE || id >= MAL_NAMESPACE + 2_147_483_648) return null
  const known = identities.get(id)
  if (known) return known

  return cached(`identity:${id}`, 600, async () => {
    const isMal = id > MAL_NAMESPACE
    const variables = isMal ? { mal: id - MAL_NAMESPACE } : { id }
    try {
      const { Media } = await graph<{ Media: Pick<AniMedia, "id" | "idMal" | "title"> }>(
        "query ($id:Int $mal:Int) { Media(id:$id idMal:$mal type:ANIME isAdult:false) { id idMal title { english romaji native } } }",
        variables,
      )
      if (isMal ? Media.idMal !== id - MAL_NAMESPACE : Media.id !== id) return null
      return rememberIdentity(id, Media.idMal, [Media.title.english, Media.title.romaji, Media.title.native])
    } catch (error) {
      if (isMal) {
        try {
          const { data } = await jikan<{ data: MalMedia }>(`/anime/${id - MAL_NAMESPACE}`)
          return rememberIdentity(id, data.mal_id, [data.title_english, data.title, data.title_japanese])
        } catch (fallbackError) {
          if (!notFoundUpstream(fallbackError)) throw fallbackError
          return null
        }
      }
      if (notFoundUpstream(error)) return null
      throw error
    }
  })
}

const collectionKeys = ["trending", "popular", "airing", "upcoming", "top"] as const
type Collections = Record<(typeof collectionKeys)[number] | "featured", Item[]>
const collectionArguments = {
  trending: "sort:TRENDING_DESC",
  popular: "sort:POPULARITY_DESC",
  airing: "status:RELEASING sort:POPULARITY_DESC",
  upcoming: "status:NOT_YET_RELEASED sort:POPULARITY_DESC",
  top: "sort:SCORE_DESC",
}

export const getHome = (): Promise<Collections> => cached("home", 300, async () => {
  let collections: Omit<Collections, "featured">
  try {
    const response = await graph<Record<(typeof collectionKeys)[number], AniPage>>(`{
      ${collectionKeys.map(key => `${key}: Page(page:1 perPage:14) {media(type:ANIME isAdult:false ${collectionArguments[key]}) {${fields}}}`).join("\n")}
    }`)
    collections = {
      trending: response.trending.media.map(normalize), popular: response.popular.media.map(normalize),
      airing: response.airing.media.map(normalize), upcoming: response.upcoming.media.map(normalize), top: response.top.media.map(normalize),
    }
  } catch {
    const paths = ["/seasons/now?limit=14", "/top/anime?filter=bypopularity&limit=14", "/top/anime?filter=airing&limit=14", "/seasons/upcoming?limit=14", "/top/anime?limit=14"]
    const results = await Promise.allSettled(paths.map(path => jikan<MalPage>(path + "&sfw=true")))
    if (results.every(result => result.status === "rejected")) throw new Error("Both metadata services are temporarily unavailable.")
    const [trending, popular, airing, upcoming, top] = results.map(result => result.status === "fulfilled" ? result.value.data.map(media => fromMal(media)) : [])
    collections = { trending, popular, airing, upcoming, top }
  }
  const combined = [...new Map([...collections.trending, ...collections.airing, ...collections.popular, ...collections.top].map(item => [item.id, item])).values()]
  return { ...collections, featured: (combined.some(item => item.banner) ? combined.filter(item => item.banner) : combined).slice(0, 5) }
})

export type NewlyAiredEpisode = { anime: Item; episode: number; airingAt: number; popularity?: number }
export type NewlyAiredResult = { status: "available"; items: NewlyAiredEpisode[] } | { status: "unavailable"; items: [] }

type NewlyAiredPageData = { pageInfo: { hasNextPage?: unknown }; airingSchedules: AniAiring[] }
type NewlyAiredFirstPage = NewlyAiredPageData & { from: number; to: number }

function fetchNewlyAiredPage(page: number, from: number, to: number): Promise<NewlyAiredPageData> {
  return graph<{ Page: NewlyAiredPageData }>(`query ($page:Int, $from:Int, $to:Int) {
    Page(page:$page, perPage:50) {
      pageInfo { hasNextPage }
      airingSchedules(airingAt_greater:$from, airingAt_lesser:$to, sort:TIME_DESC) {
        airingAt episode media { ${fields} popularity isAdult type }
      }
    }
  }`, { page, from, to }).then(result => result.Page)
}

async function fetchFirstAiringPage(): Promise<NewlyAiredFirstPage> {
  const to = Math.floor(Date.now() / 1000)
  const from = to - 7 * 24 * 60 * 60
  return { ...await fetchNewlyAiredPage(1, from, to), from, to }
}

// Next includes the callback's source in its cache key. Binding gives the
// separately bundled routes the same callback representation and explicit key.
const loadFirstAiringPage = unstable_cache(fetchFirstAiringPage.bind(null),
  ["newly-aired-first-page-v1"], { revalidate: 300 })

export function getNewlyAiredEpisodes(pageLimit: 1 | 4 = 4): Promise<NewlyAiredResult> {
  // Coalesce local reads without retaining a stale background-revalidation result for another five minutes.
  return cached("newly-aired-page:1", 15, loadFirstAiringPage).then<NewlyAiredResult>(async firstPage => {
    const schedules = [...firstPage.airingSchedules]
    if (pageLimit > 1 && firstPage.pageInfo.hasNextPage === true) {
      for (let page = 2; page <= pageLimit; page++) {
        const next = await cached<NewlyAiredPageData>(`newly-aired-page:${firstPage.to}:${page}`, 300,
          () => fetchNewlyAiredPage(page, firstPage.from, firstPage.to))
        schedules.push(...next.airingSchedules)
        if (next.pageInfo.hasNextPage !== true) break
      }
    }
    const { from, to } = firstPage
    const items = schedules.filter(({ airingAt, episode, media }) => Number.isSafeInteger(airingAt)
      && airingAt >= from && airingAt <= to
      && Number.isSafeInteger(episode) && episode >= 1 && episode <= 10_000
      && media && !media.isAdult && media.type === "ANIME")
      .sort((a, b) => b.airingAt - a.airingAt)
      .map(({ media, episode, airingAt }) => ({ anime: normalize(media), episode, airingAt, popularity: media.popularity }))
    return { status: "available", items }
  }).catch(() => ({ status: "unavailable", items: [] }))
}

const genres: Record<string, number[]> = {
  Action: [1], Adventure: [2], Comedy: [4], Drama: [8], Fantasy: [10], Horror: [14],
  Mecha: [18], Music: [19], Mystery: [7], Psychological: [40], Romance: [22], "Sci-Fi": [24],
  "Slice of Life": [36], Sports: [30], Supernatural: [37], Thriller: [41], Ecchi: [9],
  "Mahou Shoujo": [66],
}
const sortGraph = { popularity: "POPULARITY_DESC", rating: "SCORE_DESC", release: "START_DATE_DESC" }
const sortMal = { popularity: "members", rating: "score", release: "start_date" }
const statusFilter: Record<string, string> = { FINISHED: "complete", RELEASING: "airing", NOT_YET_RELEASED: "upcoming" }
const formatFilter: Record<string, string> = { TV: "tv", MOVIE: "movie", OVA: "ova", ONA: "ona", SPECIAL: "special", MUSIC: "music", TV_SHORT: "tv" }

export async function searchCatalog(filters: SearchFilters = {}): Promise<CatalogSearchResult> {
  const { q, genre, year, season, format, status, sort: requestedSort = "popularity", page = 1 } = filters
  const sort = requestedSort === "airing" ? "popularity" : requestedSort
  return cached(`search:${JSON.stringify([q, genre, year, season, format, status, sort, page])}`, 120, async () => {
    try {
      const result = await graph<{ Page: AniPage }>(`query ($page:Int $q:String $genre:String $year:Int $season:MediaSeason $format:MediaFormat $status:MediaStatus $sort:[MediaSort]) {
        Page(page:$page perPage:24) {pageInfo {hasNextPage} media(type:ANIME isAdult:false search:$q genre:$genre seasonYear:$year season:$season format:$format status:$status sort:$sort) {${fields}}}
      }`, { page, q, genre, year, season, format, status, sort: [sortGraph[sort]] })
      const items = result.Page.media.map(normalize)
      const reported = result.Page.pageInfo?.hasNextPage
      const hasNext = page < SEARCH_PAGE_CAP && (reported === true || (typeof reported !== "boolean" && items.length === SEARCH_PAGE_SIZE))
      return { items, page, hasNext, lastPage: hasNext ? null : terminalLastPage(page, items.length) }
    } catch {
      if (status && !statusFilter[status] || format && !formatFilter[format] || genre && !genres[genre]) return { items: [], page, hasNext: false, lastPage: terminalLastPage(page, 0) }
      const query = new URLSearchParams({ page: String(page), limit: "24", sfw: "true", order_by: sortMal[sort], sort: "desc" })
      if (q) query.set("q", q)
      if (genre) query.set("genres", genres[genre].join(","))
      if (status) query.set("status", statusFilter[status])
      if (format) query.set("type", formatFilter[format])
      if (year) {
        const range: Record<string, [string, string]> = { WINTER: ["01-01", "03-31"], SPRING: ["04-01", "06-30"], SUMMER: ["07-01", "09-30"], FALL: ["10-01", "12-31"] }
        const [start, end] = range[season ?? ""] ?? ["01-01", "12-31"]
        query.set("start_date", `${year}-${start}`)
        query.set("end_date", `${year}-${end}`)
      }
      const result = await jikan<MalPage>(`/anime?${query}`)
      const items = result.data.map(media => fromMal(media)).filter(item => !season || item.season === season)
      const pagination = result.pagination
      const rawLastPage = pagination?.last_visible_page
      const lastPage = typeof rawLastPage === "number" && Number.isSafeInteger(rawLastPage) && rawLastPage >= 1
        ? Math.min(rawLastPage, SEARCH_PAGE_CAP)
        : null
      const reported = pagination?.has_next_page
      const inferredHasNext = reported === true || (reported !== false && (lastPage !== null
        ? page < lastPage
        : result.data.length === SEARCH_PAGE_SIZE))
      const hasNext = page < SEARCH_PAGE_CAP && inferredHasNext && (lastPage === null || page < lastPage)
      return { items, page, hasNext, lastPage: lastPage ?? (hasNext ? null : terminalLastPage(page, result.data.length)) }
    }
  })
}

type AniDetail = AniMedia & {
  characters: { edges: { role: string; node: { id: number; name: { full: string }; image?: { large: string } } }[] }
  relations: { nodes: AniMedia[] }
  recommendations: { nodes: { mediaRecommendation?: AniMedia }[] }
  externalLinks?: { url?: unknown; type?: string; isDisabled?: boolean }[]
}

function validEpisodeCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}

function airedEpisodeCount(media: Pick<AniMedia, "status" | "episodes" | "nextAiringEpisode">): number | undefined {
  if (media.status === "FINISHED") return validEpisodeCount(media.episodes) ? media.episodes : undefined
  if (media.status !== "RELEASING") return undefined
  const next = media.nextAiringEpisode?.episode
  if (!validEpisodeCount(next) || next < 1) return undefined
  const aired = next - 1
  return validEpisodeCount(media.episodes) ? Math.min(aired, media.episodes) : aired
}

async function malDetail(malId: number, id: number): Promise<AnimeDetail | null> {
  let media: MalMedia
  try {
    media = (await jikan<{ data: MalMedia }>(`/anime/${malId}/full`)).data
  } catch (error) {
    if (notFoundUpstream(error)) return null
    throw error
  }
  const [characters, recommendations] = await Promise.allSettled([
    jikan<{ data: { role: string; character: Ref & { images?: Images } }[] }>(`/anime/${malId}/characters`),
    jikan<{ data: { entry: Ref & { title: string; images?: Images } }[] }>(`/anime/${malId}/recommendations`),
  ])
  return {
    ...fromMal(media, id),
    ...(media.status === "Finished Airing" && validEpisodeCount(media.episodes) ? { airedEpisodeCount: media.episodes } : {}),
    publisherLinks: publisherLinks(media.streaming, id),
    characters: characters.status === "fulfilled" ? characters.value.data.slice(0, 16).map(({ role, character }) => ({
      id: character.mal_id, role, name: character.name, image: malImage(character.images),
    })) : [],
    related: (media.relations ?? []).flatMap(relation => relation.entry).filter(entry => entry.type === "anime").map(entry => ({
      id: MAL_NAMESPACE + entry.mal_id, malId: entry.mal_id, title: entry.name, genres: [],
    })),
    recommendations: recommendations.status === "fulfilled" ? recommendations.value.data.slice(0, 12).map(({ entry }) => ({
      id: MAL_NAMESPACE + entry.mal_id, malId: entry.mal_id, title: entry.title, cover: malImage(entry.images), genres: [],
    })) : [],
  }
}

export function getAnime(id: number): Promise<AnimeDetail | null> {
  if (id === openFilm.id) return Promise.resolve(openFilm)
  const archiveFilm = commonsFilms.find(film => film.id === id)
  if (archiveFilm) return Promise.resolve(archiveFilm)
  if (!Number.isSafeInteger(id) || id < 1) return Promise.resolve(null)
  return cached(`anime:${id}`, 600, async () => {
    if (id >= MAL_NAMESPACE) return malDetail(id - MAL_NAMESPACE, id)
    try {
      const { Media } = await graph<{ Media: AniDetail }>(`query ($id:Int) {
        Media(id:$id type:ANIME isAdult:false) {
          ${fields}
          nextAiringEpisode { episode }
          externalLinks { url type isDisabled }
          characters(page:1 perPage:16 sort:ROLE) { edges { role node { id name { full } image { large } } } }
          relations { nodes {${fields} type isAdult} }
          recommendations(page:1 perPage:12 sort:RATING_DESC) { nodes { mediaRecommendation {${fields} isAdult} } }
        }
      }`, { id })
      const airedCount = airedEpisodeCount(Media)
      return {
        ...normalize(Media),
        ...(airedCount !== undefined ? { airedEpisodeCount: airedCount } : {}),
        publisherLinks: publisherLinks(Media.externalLinks?.filter(link => link?.type === "STREAMING" && !link.isDisabled), id),
        characters: Media.characters.edges.map(({ role, node }) => ({ id: node.id, role, name: node.name.full, image: publicImage(node.image?.large) })),
        related: Media.relations.nodes.filter(node => node.type === "ANIME" && !node.isAdult).map(normalize),
        recommendations: Media.recommendations.nodes.flatMap(({ mediaRecommendation }) => mediaRecommendation && !mediaRecommendation.isAdult ? [normalize(mediaRecommendation)] : []),
      }
    } catch (error) {
      const malId = identities.get(id)?.malId
      if (malId) return malDetail(malId, id)
      if (notFoundUpstream(error)) return null
      throw error
    }
  })
}
